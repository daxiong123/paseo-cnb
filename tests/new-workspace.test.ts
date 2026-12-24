import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginHookContext, PluginHookRequests, PluginServerContext } from "@getpaseo/plugin/server";
import { workspaceDraft } from "../client/new-workspace-draft.ts";
import { hasIssuePrompt, issuePrompt, referenceKey } from "../shared/issue-prompt.ts";
import { insertIssue, removeIssue, selectionLabel } from "../client/issue-prompt.ts";
import { cnb } from "../server/cnb.ts";
import { registerNewWorkspace } from "../server/new-workspace.ts";
import { hasCnbRemote, issueKey, issueSelectionKey, newWorkspaceAttachment, newWorkspaceIssues } from "../shared/cnb.ts";

const projectId = "project-1";
const repo = { id: "90071992547409939", path: "team/sub/repo", webUrl: "https://cnb.cool/team/sub/repo" };
const number = "12345678901234567890";
const link = { repositoryId: repo.id, path: repo.path, number };
const selection = { projectId, username: "mel", repository: { id: repo.id, path: repo.path }, number };
type CreateRequest = PluginHookRequests["workspace.create.before"];

function fixture() {
  const state = {
    username: selection.username, repo, status: "open", targets: [] as string[], urls: [] as URL[],
    workspaces: [] as { metadata: Record<string, unknown>; archivingAt?: string }[],
  };
  const client = cnb("fixture-token", async (value) => {
    const url = new URL(String(value));
    state.urls.push(url);
    if (url.pathname === "/user") return Response.json({ username: state.username });
    const item = { number, title: "兼容 Git", state: state.status };
    if (url.pathname === `/${repo.path}/-/issues`) return Response.json([
      item, { number: "43", title: "已关闭", state: "closed" }, { number: "44", title: "开放", state: "open" },
    ]);
    if (url.pathname === `/${repo.path}/-/issues/${number}`) return Response.json({ ...item, body: "文😀".repeat(3001) });
    throw new Error("unexpected request");
  });
  const ctx = {
    signal: new AbortController().signal,
    paseo: { workspaces: { async list({ filter }: { filter: { projectId: string } }) {
      assert.equal(filter.projectId, projectId);
      return { entries: state.workspaces, pageInfo: {} };
    } } },
  } as unknown as PluginHookContext;
  type Handler = (input: unknown, context: PluginHookContext) => Promise<unknown>;
  const registered = new Map<string, Handler>();
  registerNewWorkspace({
    handle(contract: { name: string }, handler: Handler) { registered.set(contract.name, handler); },
    addHook(name: string, handler: Handler) { registered.set(name, handler); },
  } as unknown as PluginServerContext, async (project) => {
    state.targets.push(project);
    return { repo: state.repo, client };
  });
  return {
    state,
    async search(query: string) {
      const { name, input, output } = newWorkspaceIssues;
      return output.parse(await registered.get(name)!(input.parse({ projectId, query }), ctx));
    },
    async snapshot() {
      const { name, input, output } = newWorkspaceAttachment;
      return output.parse(await registered.get(name)!(input.parse(selection), ctx));
    },
    async create(request: CreateRequest) {
      return await registered.get("workspace.create.before")!({ request }, ctx) as CreateRequest | undefined;
    },
  };
}

function request(): CreateRequest {
  return {
    source: { kind: "worktree", projectId, cwd: "/workspace/project", refName: "refs/heads/main", branchName: "feature/cnb" },
    idempotencyKey: "create-issue-picker-1",
    metadata: { [issueSelectionKey]: selection, custom: "keep" },
    firstAgentContext: { prompt: "首条输入" },
    agent: {
      config: { provider: "test-provider", cwd: "/workspace/project", model: "test-model" },
      labels: { label: "keep" }, initialPrompt: "首条输入",
      attachments: [{ type: "text", mimeType: "text/plain", title: "已有资料", text: "保留" }],
    },
  };
}

test("native workspace discovery requires one explicit source and skips unrelated creations", async () => {
  assert.deepEqual(hasCnbRemote.input.parse({ projectId }), { projectId });
  assert.deepEqual(hasCnbRemote.input.parse({ workspaceId: "w" }), { workspaceId: "w" });
  for (const input of [{}, { projectId: "" }, { projectId, workspaceId: "w" }]) {
    assert.equal(hasCnbRemote.input.safeParse(input).success, false);
  }
  const f = fixture();
  assert.equal(await f.create({ ...request(), metadata: undefined }), undefined);
  assert.equal(await f.create({ ...request(), metadata: { [issueKey]: link } }), undefined);
  assert.deepEqual(f.state.targets, []);
  assert.deepEqual(f.state.urls, []);
});

test("new workspace searches one project, preserves large numbers, and marks only live associations", async () => {
  const f = fixture();
  f.state.workspaces = [
    { metadata: { [issueKey]: link } },
    { metadata: { [issueKey]: { ...link, number: "44" } }, archivingAt: "2026-12-20" },
    { metadata: { [issueKey]: { ...link, number: "44", repositoryId: "other" } } },
  ];
  assert.deepEqual(await f.search(""), {
    username: selection.username, repository: selection.repository,
    items: [{ number, title: "兼容 Git", linked: true }, { number: "44", title: "开放", linked: false }],
  });
  await f.search("子组 & 测试");
  const urls = f.state.urls.filter((url) => url.pathname.endsWith("/-/issues"));
  assert.deepEqual(Object.fromEntries(urls[0].searchParams), { page: "1", page_size: "20", state: "open", order_by: "-updated_at" });
  assert.equal(urls[1].searchParams.get("keyword"), "子组 & 测试");
  for (const query of [`#${number}`, `${repo.webUrl}/-/issues/${number}`]) {
    assert.deepEqual((await f.search(query)).items.map((item) => item.number), [number]);
  }
  await assert.rejects(f.search("https://cnb.cool/other/repo/-/issues/42"), /其他仓库/);
  assert.ok(f.state.targets.every((id) => id === projectId));
});

test("selection and creation both reject credential, repository, state and association changes", async () => {
  const f = fixture();
  await assert.rejects(f.create({ ...request(), source: { kind: "directory", path: "/other", projectId: "other" } }), /项目或 ISSUE/);
  await assert.rejects(f.create({ ...request(), metadata: { ...request().metadata, [issueKey]: link } }), /项目或 ISSUE/);
  assert.deepEqual(f.state.targets, []);
  for (const [update, message] of [
    [{ repo: { ...repo, id: "other" } }, /仓库已变化/],
    [{ repo: { ...repo, path: "other/path" } }, /仓库已变化/],
    [{ username: "someone" }, /账号已变化/],
    [{ status: "closed" }, /ISSUE 已关闭/],
    [{ workspaces: [{ metadata: { [issueKey]: link } }] }, /已关联工作区/],
  ] as const) {
    const testCase = fixture();
    Object.assign(testCase.state, update);
    await assert.rejects(testCase.snapshot(), message);
    await assert.rejects(testCase.create(request()), message);
  }
});

test("native creation only replaces the selection and leaves the user's original agent request intact", async () => {
  const f = fixture();
  const original = request();
  original.agent!.initialPrompt += "\n\n" + issuePrompt(await f.snapshot());
  for (const agent of [original.agent, undefined]) {
    const input = { ...original, agent };
    const result = await f.create(input);
    assert.deepEqual(result, { ...input, metadata: { custom: "keep", [issueKey]: link } });
    assert.deepEqual(original.metadata?.[issueSelectionKey], selection);
  }
});

test("metadata or naming preview alone cannot silently launch an Agent without the chosen ISSUE", async () => {
  const f = fixture();
  const item = await f.snapshot();
  const text = issuePrompt(item);
  for (const initialPrompt of [undefined, "", "排查选择的 ISSUE", text.replace("/team/sub/repo/", "/team/other/repo/"),
    text.replace("#" + number, "#12"), item.url]) {
    const input = request();
    input.agent!.initialPrompt = initialPrompt;
    input.firstAgentContext = { prompt: text };
    await assert.rejects(f.create(input), /首条消息缺少 ISSUE/);
  }
  const input = request();
  input.agent!.initialPrompt = "排查\r\n" + text.split("\n").slice(0, 2).join("\r\n") + "\r\n> 自行编辑的摘录";
  const result = await f.create(input);
  assert.deepEqual(result?.metadata?.[issueKey], link);
  assert.deepEqual(result?.agent, input.agent);
});

function editor(prompt: string) {
  return { prompt, setPrompt(value: string) { this.prompt = value; } };
}

test("new workspace writes a visible reference once, keeps subsequent edits and clears only the inserted block", async () => {
  const item = await fixture().snapshot();
  const key = referenceKey(repo.id, number);
  const draft = editor("用户输入");
  const sync = workspaceDraft();
  assert.equal(sync.sync(null, key, item), "pending");
  assert.equal(sync.sync(draft, "unrelated", item), "missing");
  assert.equal(draft.prompt, "用户输入");
  assert.equal(sync.sync(draft, key, item), "ready");
  assert.equal(sync.sync(draft, key, item), "ready");
  assert.equal(draft.prompt, "用户输入\n\n" + issuePrompt(item) + "\n\n");
  assert.equal(item.body, "文😀".repeat(3000));
  assert.ok(draft.prompt.includes("正文已截断"));
  assert.equal(sync.sync(null, null, null), "clearing");
  draft.prompt += "\n新增要求";
  assert.equal(sync.sync(draft, null, null), "clearing");
  assert.equal(sync.sync(draft, null, null), "ready");
  assert.equal(sync.removal(), null);
  assert.equal(draft.prompt, "用户输入\n新增要求");
});

test("replacing the workspace draft never reinserts an ISSUE the user deleted", async () => {
  const item = await fixture().snapshot();
  const key = referenceKey(repo.id, number);
  const draft = editor("");
  const sync = workspaceDraft();
  sync.sync(draft, key, item);
  draft.prompt = "我手工覆盖了输入内容";
  assert.equal(sync.sync(draft, key, null), "missing");
  sync.sync(draft, null, null);
  assert.equal(draft.prompt, "我手工覆盖了输入内容");
});

test("same number in different repos, manual edits and duplicate references are handled without losing text", async () => {
  const first = { ...await fixture().snapshot(), title: "标题\n分行", body: "一行\r\n二行", truncated: false };
  const other = { ...first, repository: { id: "2", path: "team/b" }, url: "https://cnb.cool/team/b/-/issues/" + number };
  const draft = editor("排查问题");
  const one = insertIssue(draft, first);
  assert.equal(selectionLabel([one]), "ISSUE #" + number);
  assert.ok(draft.prompt.includes("标题 分行\n" + first.url + "\n> 一行\n> 二行"));
  assert.throws(() => insertIssue(draft, first), /已有/);
  const two = insertIssue(draft, other);
  assert.notEqual(one.key, two.key);
  assert.equal(selectionLabel([one, two]), "CNB ISSUE · 2");
  removeIssue(draft, one, [two]);
  assert.equal(draft.prompt, "排查问题\n\n" + issuePrompt(other) + "\n\n");
  assert.ok(!hasIssuePrompt(draft.prompt, first));
  assert.ok(hasIssuePrompt(draft.prompt, other));
  removeIssue(draft, two);
  assert.equal(draft.prompt, "排查问题");
  draft.prompt = two.text + "\n\n" + two.text;
  assert.throws(() => removeIssue(draft, two), /重复/);
  draft.prompt = draft.prompt.replace("一行", "已编辑");
  const copy = draft.prompt;
  assert.throws(() => removeIssue(draft, two), /重复/);
  assert.equal(draft.prompt, copy);
  draft.prompt = two.text + "补充";
  assert.throws(() => removeIssue(draft, two), /编辑/);
  draft.prompt = two.text.replace("一行", "已编辑");
  assert.throws(() => removeIssue(draft, two), /编辑/);
  assert.ok(draft.prompt.includes("已编辑"));
  assert.equal(selectionLabel([]), "CNB ISSUE");
});

test("choosing before typing puts user input outside the excerpt and preserves it on clear", async () => {
  const item = await fixture().snapshot();
  const draft = editor("");
  const insertion = insertIssue(draft, item);
  const typed = "详细排查选择的 ISSUE\n附上复现步骤";
  draft.prompt += typed;
  assert.equal(draft.prompt, issuePrompt(item) + "\n\n" + typed);
  removeIssue(draft, insertion);
  assert.equal(draft.prompt, typed);
});

test("pending removal prevents sending an old project's edited ISSUE until cleared", async () => {
  const f = fixture();
  const item = await f.snapshot();
  const sync = workspaceDraft();
  const draft = editor("用户输入");
  sync.sync(draft, referenceKey(repo.id, number), item);
  draft.prompt = draft.prompt.replace("文😀", "保留我的修改");
  const previous = sync.removal();
  assert.equal(sync.sync(null, null, null), "clearing");
  assert.throws(() => sync.sync(draft, null, null), /编辑/);
  assert.deepEqual(sync.removal(), previous);
  assert.ok(draft.prompt.includes("保留我的修改"));
  const input = request();
  input.source.projectId = "other";
  input.metadata = { custom: "keep", [issueSelectionKey]: previous };
  input.agent!.initialPrompt = draft.prompt;
  await assert.rejects(f.create(input), /尚未移除/);
  input.agent!.initialPrompt = "用户输入";
  assert.deepEqual(await f.create(input), { ...input, metadata: { custom: "keep" } });
  sync.release();
  assert.equal(sync.removal(), null);
});

test("loading selection blocks creation before project or CNB access with or without an agent", async () => {
  const f = fixture();
  const item = await fixture().snapshot();
  const metadata = { custom: "keep", [issueSelectionKey]: { ...selection, loading: true } };
  const complete = request();
  complete.metadata = metadata;
  complete.agent!.initialPrompt = "首条输入\n\n" + issuePrompt(item);
  for (const input of [complete, { ...complete, agent: undefined }]) {
    await assert.rejects(f.create(input), /正在/);
    assert.deepEqual(input.metadata, metadata);
  }
  assert.deepEqual(f.state.targets, []);
  assert.deepEqual(f.state.urls, []);
});
