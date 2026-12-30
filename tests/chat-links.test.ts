import assert from "node:assert/strict";
import { test } from "node:test";
import { bindChatLinks } from "../client/web.ts";
import type { CnbLink } from "../shared/links.ts";

const root = "https://cnb.cool/org/team/project/-/";
const issue = root + "issues/12345678901234567890?view=comments#comment-7";
const pr = root + "pulls/495";

// A small parent chain models the two Markdown renderers. Each node supplies
// the selector it actually matches, including the pane and message boundaries.
class ElementStub {
  parent?: ElementStub;
  selector: string;
  attrs: Record<string, string>;
  handlers = new Set<(event: object) => void>();
  constructor(selector: string, parent?: ElementStub, attrs: Record<string, string> = {}) {
    this.selector = selector;
    this.parent = parent;
    this.attrs = attrs;
  }
  getAttribute(key: string) { return this.attrs[key] ?? null; }
  closest(selectors: string): ElementStub | null {
    return selectors.split(", ").includes(this.selector) ? this : this.parent?.closest(selectors) ?? null;
  }
  addEventListener(type: string, handler: (event: object) => void, capture: boolean) {
    assert.equal(type, "click");
    assert.equal(capture, true);
    this.handlers.add(handler);
  }
  removeEventListener(type: string, handler: (event: object) => void, capture: boolean) {
    assert.equal(type, "click");
    assert.equal(capture, true);
    this.handlers.delete(handler);
  }
  click(target: ElementStub | null, options: Record<string, unknown> = {}) {
    const actions: string[] = [];
    const event = {
      target, button: 0, isTrusted: true, defaultPrevented: false, ...options,
      preventDefault() { actions.push("prevent"); this.defaultPrevented = true; },
      stopPropagation() { actions.push("stop"); },
    };
    for (const handler of this.handlers) handler(event);
    return actions;
  }
}

function chat() {
  const pane = new ElementStub('[data-testid^="workspace-pane-"]');
  const anchor = new ElementStub("composer", pane);
  const scroll = new ElementStub('[data-testid="agent-chat-scroll"]', pane);
  const message = new ElementStub('[data-testid="assistant-message"]', scroll);
  const better = new ElementStub("[data-bctlkind]", scroll, { "data-bctlkind": "assistant_message", "data-bctlagent": "one" });
  const opened: CnbLink[] = [];
  const listen = () => bindChatLinks("web", anchor, "one", link => opened.push(link));
  return { pane, anchor, scroll, message, better, opened, listen };
}
const hyperlink = (parent: ElementStub, href: string) => new ElementStub("a[href]", parent, { href });
const label = (parent: ElementStub, href: string) =>
  new ElementStub("span", new ElementStub("[data-bclinkhref]", parent, { "data-bclinkhref": href }));

test("direct click routes both kinds from Better Paseo and native messages, even after a new row is mounted", () => {
  const { pane, scroll, message, better, opened, listen } = chat();
  const stop = listen();
  const accepted = ["prevent", "stop"];
  assert.deepEqual(pane.click(label(better, pr)), accepted);
  assert.deepEqual(pane.click(hyperlink(message, issue)), accepted);
  const next = new ElementStub('[data-testid="assistant-message"]', scroll);
  assert.deepEqual(pane.click(hyperlink(next, pr)), accepted);
  better.attrs["data-bctlkind"] = "user_message";
  assert.deepEqual(pane.click(label(better, issue)), accepted);
  const expectedPr = { repository: "org/team/project", resource: "pulls", number: "495" };
  const expectedIssue = { repository: "org/team/project", resource: "issues", number: "12345678901234567890" };
  assert.deepEqual(opened, [expectedPr, expectedIssue, expectedPr, expectedIssue]);
  stop?.();
});

test("a URL displayed as plain text in a user message is not a clickable link", () => {
  const { pane, scroll, opened, listen } = chat();
  const stop = listen();
  const own = new ElementStub('[data-testid="user-message"]', scroll);
  const text = Object.assign(new ElementStub('[data-message-text="true"]', own), { textContent: issue });
  assert.deepEqual(pane.click(text), []);
  assert.deepEqual(opened, []);
  stop?.();
});

test("GenUI card links with a visible CNB URL open in the owning pane only", () => {
  const { pane, scroll, message, opened, listen } = chat();
  const stop = listen();
  const card = (owner: ElementStub, id: string) => new ElementStub('[data-plugin-row="true"]', owner, {
    "data-history-row-id": id, "data-message-id": "answer",
  });
  const link = (row: ElementStub, textContent: string) =>
    Object.assign(new ElementStub('[role="link"]', row), { textContent });
  const id = JSON.stringify(["genui", "answer", "card"]);
  const row = card(scroll, id);
  const target = link(row, pr);
  assert.deepEqual(pane.click(new ElementStub("span", target)), ["prevent", "stop"]);
  assert.deepEqual(pane.click(link(row, issue)), ["prevent", "stop"]);
  assert.deepEqual(opened, [
    { repository: "org/team/project", resource: "pulls", number: "495" },
    { repository: "org/team/project", resource: "issues", number: "12345678901234567890" },
  ]);
  const external = link(row, pr);
  external.attrs.href = "https://example.org";
  for (const invalid of [external, link(message, issue), link(row, "PR #495"), link(row, pr + "/diff"),
    link(row, "https://example.org"), link(card(chat().scroll, id), pr), link(card(pane, id), pr),
    Object.assign(new ElementStub("span", row), { textContent: pr })]) {
    assert.deepEqual(pane.click(invalid), []);
  }
  for (const bad of ["{", "null", '["other","answer"]', '["genui","elsewhere"]']) {
    assert.deepEqual(pane.click(link(card(scroll, bad), pr)), []);
  }
  assert.deepEqual(pane.click(target, { metaKey: true }), []);
  assert.deepEqual(pane.click(target, { isTrusted: false }), []);
  stop?.();
  assert.deepEqual(pane.click(target), []);
  assert.equal(opened.length, 2);
});

test("Option/Alt+click opens CNB links in the plugin while other modifiers keep the host behavior", () => {
  const { pane, scroll, message, better, opened, listen } = chat();
  const stop = listen();
  const accepted = ["prevent", "stop"];
  assert.deepEqual(pane.click(label(better, issue), { altKey: true }), accepted);
  assert.deepEqual(pane.click(hyperlink(message, pr), { altKey: true }), accepted);
  const row = new ElementStub('[data-plugin-row="true"]', scroll, {
    "data-history-row-id": JSON.stringify(["genui", "answer", "card"]), "data-message-id": "answer",
  });
  const card = Object.assign(new ElementStub('[role="link"]', row), { textContent: pr });
  assert.deepEqual(pane.click(card, { altKey: true }), accepted);
  assert.deepEqual(opened, [
    { repository: "org/team/project", resource: "issues", number: "12345678901234567890" },
    { repository: "org/team/project", resource: "pulls", number: "495" },
    { repository: "org/team/project", resource: "pulls", number: "495" },
  ]);
  for (const options of [{ altKey: true, metaKey: true }, { altKey: true, ctrlKey: true }, { altKey: true, shiftKey: true }]) {
    assert.deepEqual(pane.click(label(better, issue), options), []);
  }
  stop?.();
});

test("preserves external, modified, untrusted, non-message and unsupported clicks", () => {
  const { pane, scroll, message, better, opened, listen } = chat();
  listen();
  for (const options of [{ metaKey: true }, { shiftKey: true }, { ctrlKey: true },
    { button: 1 }, { button: 2 }, { defaultPrevented: true }, { isTrusted: false }]) {
    assert.deepEqual(pane.click(label(better, issue), options), []);
  }
  for (const url of [root + "tree/main", pr + "/diff", "https://example.org", issue.replace("cnb.cool", "cnb.cool.invalid")]) {
    assert.deepEqual(pane.click(hyperlink(message, url)), []);
    assert.deepEqual(pane.click(label(better, url)), []);
  }
  const download = hyperlink(message, pr);
  download.attrs.download = "";
  for (const target of [null, download, message, hyperlink(scroll, issue), hyperlink(pane, pr),
    label(new ElementStub("hover-card", pane), pr), hyperlink(new ElementStub('[data-testid="user-message"]', pane), pr)]) {
    assert.deepEqual(pane.click(target), []);
  }
  better.attrs["data-bctlkind"] = "tool_call";
  assert.deepEqual(pane.click(label(better, pr)), []);
  assert.deepEqual(opened, []);
});

test("only the owning chat handles a click and cleanup restores the host interaction", () => {
  const { pane, anchor, message, better, opened, listen } = chat();
  const other = chat();
  const target = hyperlink(message, issue);
  assert.equal(bindChatLinks("ios", anchor, "one", () => assert.fail("native click")), undefined);
  assert.equal(bindChatLinks("android", anchor, "one", () => assert.fail("native click")), undefined);
  assert.deepEqual(pane.click(target), []);
  const stop = listen();
  better.attrs["data-bctlagent"] = "other";
  assert.deepEqual(pane.click(label(better, pr)), []);
  assert.deepEqual(pane.click(hyperlink(other.message, pr)), []);
  assert.deepEqual(opened, []);
  stop?.();
  assert.equal(pane.handlers.size, 0);
  assert.deepEqual(pane.click(target), []);
  const again = listen();
  assert.deepEqual(pane.click(target), ["prevent", "stop"]);
  assert.equal(opened.length, 1);
  again?.();
});
