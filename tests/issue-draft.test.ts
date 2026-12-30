import assert from "node:assert/strict";
import { test } from "node:test";
import { MutationObserver, QueryClient } from "@tanstack/react-query";
import { conversationWriter, missingIssues, reconcileIssues, removeIssue, type Insertion } from "../client/issue-prompt.ts";
import { workspaceDraft } from "../client/new-workspace-draft.ts";
import { workspaceWebDraft } from "../client/workspace-editor.ts";
import { bindChatSubmit, visibleChatPrompt } from "../client/web.ts";
import { draftStatus } from "../shared/cnb.ts";
import { issuePrompt, referenceKey } from "../shared/issue-prompt.ts";

const reference = {
  number: "42", title: "支持切换分支", body: "保留未提交的修改", truncated: false,
  repository: { id: "110", path: "team/repo" }, url: "https://cnb.cool/team/repo/-/issues/42",
};
const key = referenceKey(reference.repository.id, reference.number);
const text = issuePrompt(reference);

function deferredRead() {
  let complete!: (issue: typeof reference) => void;
  const response = new Promise<typeof reference>((resolve) => { complete = resolve; });
  return { read: () => response, complete: () => complete(reference) };
}

test("closing the conversation picker detaches the observer, not the write to the latest prompt", async () => {
  const inserted = new Map<string, Insertion>();
  let draft = { prompt: "原输入", setPrompt(value: string) { this.prompt = value; } };
  const writer = conversationWriter(inserted, () => draft);
  const delayed = deferredRead();
  const picker = new MutationObserver(new QueryClient(), {
    mutationFn: () => writer.add("alice", delayed.read), gcTime: 0, retry: false,
  });
  const dismiss = picker.subscribe(() => {});
  let closed = false;
  const load = picker.mutate(undefined, { onSuccess: () => { closed = true; } });
  await Promise.resolve();
  dismiss();
  draft = { ...draft, prompt: "原输入，补充新要求" };
  await assert.rejects(writer.add("alice", delayed.read), /正在带入/);
  delayed.complete();
  await load;
  assert.equal(closed, false);
  assert.equal(draft.prompt, "原输入，补充新要求\n\n" + text + "\n\n");
  removeIssue(draft, inserted.get(key)!);
  assert.equal(draft.prompt, "原输入，补充新要求");
});

test("a delayed conversation result cannot cross a session or account change, and a failed load unlocks retry", async () => {
  let username = "alice";
  const draft = { prompt: "新消息", setPrompt(value: string) { this.prompt = value; } };
  const writer = conversationWriter(new Map(), (name) => username === name ? draft : undefined);
  const delayed = deferredRead();
  const oldSession = writer.add("alice", delayed.read);
  writer.cancel();
  const oldAccount = writer.add("alice", delayed.read);
  username = "bob";
  delayed.complete();
  await assert.rejects(oldSession, /原对话/);
  await assert.rejects(oldAccount, /账号/);
  await assert.rejects(writer.add("bob", async () => { throw new Error("403"); }), /403/);
  assert.equal(draft.prompt, "新消息");
  await writer.add("bob", delayed.read);
  assert.equal(draft.prompt, "新消息\n\n" + text + "\n\n");
});

test("the creation guard stays pending until Paseo publishes the edited SDK snapshot", () => {
  const sync = workspaceDraft();
  const writes: string[] = [];
  const draft = { prompt: "请排查", setPrompt(value: string) { writes.push(value); } };
  assert.equal(sync.sync(draft, key, reference), "pending");
  assert.equal(sync.sync(null, key, reference), "pending");
  assert.equal(sync.sync({ ...draft, prompt: writes[0] }, key, reference), "ready");
  assert.deepEqual(writes, ["请排查\n\n" + text + "\n\n"]);
});

test("an early send is paused and a replacement requires a fresh read or explicit dismissal", async () => {
  const draft = { prompt: "原问题", setPrompt(value: string) { this.prompt = value; } };
  const receipts = new Map<string, Insertion>();
  const writer = conversationWriter(receipts, () => draft);
  const events: string[] = [];
  const delayed = deferredRead();
  const saving = writer.add("alice", delayed.read, stage => events.push(stage));
  assert.equal(writer.checkSend(draft.prompt), "loading");
  assert.throws(() => writer.dismissMissing(draft.prompt), /正在带入/);
  delayed.complete();
  await saving;
  assert.equal(writer.checkSend(draft.prompt), "ready");
  const replaced = "Slash Commands 新参数\n\n检查变更";
  draft.prompt = replaced;
  assert.equal(writer.checkSend(replaced), "missing", "guard reads the live text even before reconciliation");
  reconcileIssues(receipts, replaced);
  reconcileIssues(receipts, replaced + "！");
  assert.deepEqual(events, ["blocked-loading", "confirmed", "blocked-missing", "changed"]);
  assert.equal(missingIssues(receipts, replaced)[0].key, key);
  await assert.rejects(writer.add("alice", async () => { throw new Error("403"); }), /403/);
  assert.equal(draft.prompt, replaced);
  assert.equal(writer.checkSend(draft.prompt), "missing");
  await writer.add("alice", async () => ({ ...reference, body: "核对后的新正文" }));
  assert.ok(draft.prompt.startsWith(replaced));
  assert.ok(draft.prompt.includes("核对后的新正文") && !draft.prompt.includes(reference.body));
  assert.equal(writer.checkSend(draft.prompt), "ready");
  reconcileIssues(receipts, "");
  assert.equal(receipts.size, 0);
  assert.equal(writer.checkSend("下一条消息"), "ready");
});

test("dismissal leaves the user draft and other same-number repository selections intact", async () => {
  const draft = { prompt: "问题", setPrompt(value: string) { this.prompt = value; } };
  const receipts = new Map<string, Insertion>();
  const writer = conversationWriter(receipts, () => draft);
  const remote = { ...reference, repository: { id: "220", path: "org/other" }, url: "https://cnb.cool/org/other/-/issues/42" };
  await writer.add("alice", async () => reference);
  const keep = draft.prompt.replace(reference.body, "经过修改的摘要");
  await writer.add("alice", async () => remote, undefined, true);
  draft.prompt = keep;
  reconcileIssues(receipts, draft.prompt);
  assert.equal(writer.checkSend(draft.prompt), "missing");
  const [removed] = missingIssues(receipts, draft.prompt);
  assert.equal(removed.cross, true);
  assert.equal(removed.repository.id, "220");
  assert.equal(removed.username, "alice");
  writer.dismissMissing(draft.prompt);
  assert.equal(draft.prompt, keep);
  assert.deepEqual([...receipts.keys()], [key]);
  assert.equal(writer.checkSend(draft.prompt), "ready");
});

test("the Web send guard only handles submission in its own chat and cleans up both handlers", () => {
  const handlers = new Map<string, (event: object) => void>();
  const autocomplete = { open: false };
  const deck = {
    querySelector: (selector: string) => selector.includes("composer-autocomplete-popover") && autocomplete.open ? {} : null,
  };
  const pane = {
    closest: (selector: string) => selector.includes("workspace-deck-entry") ? deck : null,
    addEventListener(name: string, handler: (event: object) => void, capture: boolean) {
      assert.equal(capture, true);
      handlers.set(name, handler);
    },
    removeEventListener(name: string, handler: (event: object) => void, capture: boolean) {
      assert.equal(capture, true);
      assert.equal(handlers.get(name), handler);
      handlers.delete(name);
    },
  };
  const anchor = { closest: () => pane };
  const input = { value: "正在输入", closest: () => root };
  const root = { closest: () => pane, querySelector: () => input };
  const button = (send: boolean) => ({
    closest: (selector: string): unknown => selector.includes("message-input-root") ? root
      : selector.includes("role") ? { closest: () => null, querySelector: () => send ? {} : null } : null,
  });
  const notices: string[] = [];
  const check = (prompt: string) => prompt === "带入完成" ? "ready" as const : "loading" as const;
  assert.equal(bindChatSubmit("android", anchor, check, () => assert.fail()), undefined);
  const stop = bindChatSubmit("web", anchor, check, reason => notices.push(reason));
  function fire(type: string, target: object, overrides = {}) {
    let stopped = 0;
    handlers.get(type)?.({ type, target, key: "Enter", button: 0, isTrusted: true,
      preventDefault() { stopped++; }, stopPropagation() { stopped++; }, ...overrides });
    return stopped;
  }
  assert.equal(fire("keydown", input), 2);
  assert.equal(fire("click", button(true)), 2);
  for (const overrides of [{ key: " " }, { shiftKey: true }, { isComposing: true },
    { keyCode: 229 }, { isTrusted: false }, { defaultPrevented: true }]) {
    assert.equal(fire("keydown", input, overrides), 0);
  }
  // Enter may be accepting a slash-command or file-mention completion, not sending.
  autocomplete.open = true;
  assert.equal(fire("keydown", input), 0);
  autocomplete.open = false;
  assert.equal(fire("click", button(false)), 0);
  assert.equal(fire("click", button(true), { button: 2 }), 0);
  assert.equal(fire("keydown", { closest: () => ({ closest: () => ({}) }) }), 0);
  // An attachment can enable the send button even with an empty editor.
  input.value = "";
  assert.equal(fire("click", button(true)), 2);
  input.value = "带入完成";
  assert.equal(fire("keydown", input), 0);
  assert.equal(fire("click", button(true)), 0);
  assert.deepEqual(notices, ["loading", "loading", "loading"]);
  stop?.();
  assert.equal(handlers.size, 0);
});

test("a conversation waits for typing and then for the SDK to publish the complete visible reference", async () => {
  let visible = "最新输入";
  const writes: string[] = [];
  const events: string[] = [];
  const draft = { prompt: "旧输入", setPrompt(value: string) { writes.push(value); visible = value; } };
  const receipts = new Map<string, Insertion>();
  const writer = conversationWriter(receipts, () => draft, () => visible);
  const saving = writer.add("alice", async () => reference, (stage, editor) => events.push([stage, editor].join("/")));
  await Promise.resolve();
  assert.deepEqual(writes, []);
  draft.prompt = visible;
  writer.published();
  await Promise.resolve();
  assert.deepEqual(writes, ["最新输入\n\n" + text + "\n\n"]);
  assert.equal(receipts.size, 0);
  assert.deepEqual(events, []);
  draft.prompt = visible;
  writer.published();
  await saving;
  assert.ok(receipts.has(key));
  assert.deepEqual(events, ["confirmed/matched"]);
});

test("a missing or superseded ISSUE write fails visibly and never restores a stale draft", async () => {
  for (const failure of ["unpublished", "different-editor", "cancelled", "truncated"]) {
    let visible = "原输入";
    let writes = 0;
    const draft = { prompt: visible, setPrompt(value: string) {
      writes++;
      if (failure === "different-editor") this.prompt = value;
      if (failure === "truncated") visible = this.prompt = value.slice(0, value.indexOf("> "));
    } };
    const receipts = new Map<string, Insertion>();
    const writer = conversationWriter(receipts, () => draft, () => visible);
    const events: string[] = [];
    const saving = writer.add("alice", async () => reference, (stage) => events.push(stage));
    await Promise.resolve();
    if (failure === "cancelled") writer.cancel();
    else writer.published();
    await assert.rejects(saving, /原对话|确认完整引用/);
    assert.equal(writes, 1);
    assert.equal(receipts.size, 0);
    assert.deepEqual(events, ["unconfirmed"]);
  }
});

test("chat readback is scoped to a single visible editor and draft diagnostics reject extra content", () => {
  const inputs = [{ value: "当前输入", getClientRects: () => [{}] }];
  const anchor = { closest: () => ({ querySelectorAll: () => inputs }) };
  assert.equal(visibleChatPrompt("ios", anchor), undefined);
  assert.equal(visibleChatPrompt("web", null), undefined);
  assert.equal(visibleChatPrompt("web", anchor), "当前输入");
  inputs.push({ value: "其他输入", getClientRects: () => [{}] });
  assert.equal(visibleChatPrompt("web", anchor), undefined);
  inputs.pop();
  inputs[0].getClientRects = () => [];
  assert.equal(visibleChatPrompt("web", anchor), undefined);
  const status = { stage: "confirmed", editor: "matched", requestId: "operation-0000001",
    agentId: "test-agent", workspaceId: "wks_123", number: "42", repositoryId: "110" };
  assert.ok(draftStatus.input.safeParse(status).success);
  assert.equal(draftStatus.input.safeParse({ ...status, prompt: text }).success, false);
  assert.equal(draftStatus.input.safeParse({ ...status, agentId: reference.url }).success, false);
});

test("Slash Commands can surround the ISSUE draft with instructions that survive deselection", async () => {
  for (const [prefix, suffix] of [["检查变更\n\n", ""], ["", "\n\n检查变更"], ["先分析\n\n", "\n\n给出结论"]]) {
    const draft = { prompt: "保留原有输入", setPrompt(value: string) { this.prompt = value; } };
    const receipts = new Map<string, Insertion>();
    const writer = conversationWriter(receipts, () => draft);
    await writer.add("alice", async () => reference);
    // The command picker trims the draft when substituting it into the template.
    draft.prompt = prefix + draft.prompt.trim() + suffix;
    removeIssue(draft, receipts.get(key)!);
    assert.equal(draft.prompt, prefix + "保留原有输入" + suffix);
  }
});

function form() {
  const events: string[] = [];
  class Input {
    private prompt = "原文";
    get value() { return this.prompt; }
    set value(text: string) { this.prompt = text; }
    disabled = false;
    readOnly = false;
    getClientRects() { return [{}]; }
    ownerDocument = { defaultView: { HTMLTextAreaElement: Input, Event } };
    dispatchEvent(event: Event) {
      assert.ok(event.bubbles);
      events.push(event.type);
    }
  }
  const input = new Input();
  const inputs = [input];
  const buttons = [{}];
  const root = {
    parentElement: null, matches: () => false,
    querySelectorAll: (selector: string) => {
      if (selector === '[data-testid="new-workspace-ref-picker-row"]') return [row];
      if (selector === '[data-testid="workspace-create-submit"]') return buttons;
      if (selector === '[data-testid="message-input-root"] textarea[data-composer-input]') return inputs;
      throw new Error("Unexpected selector " + selector);
    },
  };
  const row = { parentElement: root };
  const anchor = { closest: (selector: string) => selector === '[data-testid="new-workspace-ref-picker-row"]' ? row : null };
  return { anchor, buttons, input, inputs, events };
}

test("compact Web setup inserts without the model menu and clears only its own reference", () => {
  const { anchor, input, events } = form();
  const draft = workspaceWebDraft("web", anchor)!;
  const sync = workspaceDraft();
  input.value += "和后续输入";
  assert.equal(sync.sync(draft, key, reference), "ready");
  assert.equal(sync.sync(draft, key, reference), "ready");
  assert.equal(input.value, "原文和后续输入\n\n" + text + "\n\n");
  sync.sync(draft, null, null);
  assert.equal(input.value, "原文和后续输入");
  assert.deepEqual(events, ["input", "input"]);
});

test("the Web adapter never edits another form, a chat, a locked editor or native UI", () => {
  const { anchor, input, inputs, buttons, events } = form();
  assert.equal(workspaceWebDraft("ios", anchor), null);
  assert.equal(workspaceWebDraft("web", { closest: () => null }), null);
  input.readOnly = true;
  assert.equal(workspaceWebDraft("web", anchor), null);
  input.readOnly = false;
  inputs.push(input);
  assert.equal(workspaceWebDraft("web", anchor), null);
  inputs.pop();
  buttons.pop();
  assert.equal(workspaceWebDraft("web", anchor), null);
  assert.deepEqual(events, []);
});
