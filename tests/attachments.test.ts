import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { sortInboxItems } from "../client/inbox-helpers.ts";
import { findAttachments, loadAttachment, readAttachmentPage, verifyAttachmentScope } from "../server/attachments.ts";
import { cnb } from "../server/cnb.ts";
import { cnbRemotes } from "../server/workspaces.ts";
import { attachmentItem, attachmentPage, searchIssues } from "../shared/cnb.ts";

function discover(...names: string[]) {
  return async () => ({
    candidates: names.map((name) => ({
      repo: { id: "id-" + name, path: "team/" + name, webUrl: "https://cnb.cool/team/" + name },
      projectId: name, workspaceId: null,
    })),
    discoveryIssues: [],
  });
}

test("attachment lookup keeps full Issue links scoped and never searches unrelated URLs", async () => {
  const noDiscovery = async (): Promise<never> => { throw new Error("unexpected repository search"); };
  const requests: string[] = [];
  const client = cnb("fixture", async (value) => {
    const url = new URL(String(value));
    requests.push(url.pathname + url.search);
    if (url.pathname === "/team/repo") {
      return Response.json({ id: "1", path: "team/repo", web_url: "https://cnb.cool/team/repo" });
    }
    return Response.json({ number: "2", state: "closed", title: "目标", body: "文😀".repeat(3001) });
  });
  for (const query of ["#0", "#abc", "https://other.invalid/?q=private", "https://cnb.cool/team/repo/-/pulls/2"]) {
    assert.deepEqual(await findAttachments(client, query, noDiscovery), { items: [] });
  }
  const result = await findAttachments(client, "https://cnb.cool/team/repo/-/issues/2?ref=private", noDiscovery);
  const [item] = searchIssues.output.parse(result).items;
  assert.deepEqual(requests, ["/team/repo", "/team/repo/-/issues/2"]);
  assert.deepEqual(item.repository, { id: "1", path: "team/repo" });
  assert.equal(item.number, "2");
  assert.equal(item.title, "目标");
  assert.equal(item.body, "文😀".repeat(3000));
  assert.equal(item.truncated, true);
});

test("attachment number lookup isolates equal large IDs across repositories and surfaces access failures", async () => {
  const number = "12345678901234567890";
  const client = cnb("fixture", async (value) => {
    const url = new URL(String(value));
    if (!url.pathname.endsWith("/-/issues/" + number)) return new Response(null, { status: 400 });
    if (url.pathname.startsWith("/team/missing/")) return new Response(null, { status: 404 });
    if (url.pathname.startsWith("/team/private/")) return new Response(null, { status: 403 });
    return Response.json({ number, state: "open", title: "同号" });
  });
  const { items } = await findAttachments(client, "#" + number, discover("missing", "a", "private", "b"));
  assert.deepEqual(items.map((item) => item.repository), [
    { id: "id-a", path: "team/a" },
    { id: "id-b", path: "team/b" },
  ]);
  assert.deepEqual(items.map((item) => item.number), [number, number]);
  assert.deepEqual(items.map((item) => item.title), ["同号", "同号"]);
  assert.deepEqual(await findAttachments(client, number, discover("missing")), { items: [] });
  await assert.rejects(findAttachments(client, number, discover("private")), /HTTP 403/);
});

test("same-number issues keep repository identity and unaltered titles across nested repositories", async () => {
  const title = "同名仓库的长标题".repeat(30);
  const client = cnb("fixture", async () => Response.json({ number: "484", state: "open", title }));
  const { items } = await findAttachments(client, "#484", discover("team-a/api", "team-b/api", "web"));
  assert.deepEqual(items.map((item) => item.repository), [
    { id: "id-team-a/api", path: "team/team-a/api" },
    { id: "id-team-b/api", path: "team/team-b/api" },
    { id: "id-web", path: "team/web" },
  ]);
  for (const item of items) {
    assert.equal(item.number, "484");
    assert.equal(item.title, title);
  }
  const single = await findAttachments(client, "#484", discover("team-a/api"));
  assert.equal(single.items[0].title, title);
});

test("attachment title search filters out body-only matches, replaces failed details and caps results", async () => {
  const seen: string[] = [];
  const client = cnb("fixture", async (value) => {
    const url = new URL(String(value));
    if (url.pathname.endsWith("/-/issues")) {
      seen.push(url.searchParams.get("keyword") ?? "");
      return Response.json(Array.from({ length: 10 }, (_, i) => ({
        number: String(i + 1), title: i ? "界面 CNB" : "仅正文匹配", state: "open",
      })));
    }
    const number = url.pathname.split("/").at(-1)!;
    seen.push(number);
    if (number === "2") return new Response(null, { status: 403 });
    return Response.json({ number, title: "界面 CNB", body: "内容", state: "open" });
  });
  const result = await findAttachments(client, "cnb 界面", discover("repo"));
  assert.equal(result.items.length, 6);
  assert.deepEqual(seen, ["cnb 界面", "2", "3", "4", "5", "6", "7", "8"]);
  assert.equal(result.items.at(-1)?.number, "8");
  assert.deepEqual(result.items.at(-1)?.repository, { id: "id-repo", path: "team/repo" });
});

test("issue reference keeps long paths and titles intact and reports truncation", async () => {
  const repositoryId = "repo-large-12345678901234567890";
  const path = "team/" + "nested-".repeat(40) + "repository";
  const title = "超长标题".repeat(200);
  const number = "12345678901234567890";
  const client = cnb("fixture", async (value) => {
    const url = new URL(String(value));
    if (url.pathname === "/" + path) return Response.json({ id: repositoryId, path, web_url: "https://cnb.cool/" + path });
    if (url.pathname === `/${path}/-/issues/${number}`) {
      return Response.json({ number, state: "open", title, body: "正文😀" });
    }
    throw new Error("unexpected request " + url.pathname);
  });
  const repo = { id: repositoryId, path, webUrl: "https://cnb.cool/" + path };
  const result = await findAttachments(client, `https://cnb.cool/${path}/-/issues/${number}`, discover());
  const [item] = searchIssues.output.parse(result).items;
  assert.deepEqual(item.repository, { id: repositoryId, path });
  assert.equal(item.number, number);
  assert.equal(item.title, title);
  assert.equal(item.url, `https://cnb.cool/${path}/-/issues/${number}`);
  assert.equal(item.body, "正文😀");
  assert.equal(item.truncated, false);
  assert.deepEqual(await loadAttachment(client, repo, number), item);
});

test("empty search only suggests recent open issues when discovery identifies one repository", async () => {
  const paths: string[] = [];
  const client = cnb("fixture", async (value) => {
    const url = new URL(String(value));
    paths.push(url.pathname);
    if (url.pathname === "/team/a/-/issues") {
      assert.deepEqual(Object.fromEntries(url.searchParams), { page: "1", page_size: "20", state: "open", order_by: "-updated_at" });
      return Response.json(Array.from({ length: 7 }, (_, i) => ({ number: String(i + 1), title: "新需求", state: "open" })));
    }
    return Response.json({ number: url.pathname.split("/").at(-1), title: "新需求", state: "open", body: "详细信息" });
  });
  for (const repositories of [discover(), discover("a", "b")]) {
    assert.deepEqual(await findAttachments(client, "", repositories), { items: [] });
  }
  await assert.rejects(findAttachments(client, "", async () => ({
    ...await discover("a")(), discoveryIssues: [{ projectId: "b", workspaceId: null, title: "B", error: "HTTP 403" }],
  })), /HTTP 403/);
  assert.equal(paths.length, 0);
  const result = searchIssues.output.parse(await findAttachments(client, "", discover("a")));
  assert.deepEqual(result.items.map((item) => `${item.repository.id}:${item.number}`),
    ["id-a:1", "id-a:2", "id-a:3", "id-a:4", "id-a:5", "id-a:6"]);
  assert.equal(paths.length, 7);
  assert.ok(paths.every((path) => path.startsWith("/team/a/-/issues")));
  assert.equal(result.items[0].body, "详细信息");
  assert.equal(result.items[0].truncated, false);
});

test("workspace picker pages are scoped, ordered, and read the full snapshot only on selection", async () => {
  const { candidates: [{ repo }] } = await discover("one", "two")();
  const seen: URL[] = [];
  const client = cnb("fixture", async (input) => {
    const url = new URL(String(input));
    seen.push(url);
    if (url.pathname === "/team/one/-/issues/42") {
      return Response.json({ number: "42", state: "open", title: "切换工作区", body: "正文" });
    }
    if (url.pathname !== "/team/one/-/issues") throw new Error("unexpected scope");
    if (url.searchParams.get("page") === "2") return Response.json([]);
    return Response.json(Array.from({ length: 20 }, (_, i) => ({
      number: String(42 - i), title: "工作区", state: "open", body: "不应出现在候选项",
    })));
  });
  const first = await readAttachmentPage(client, repo, "", 1);
  const page = attachmentPage.output.parse({ ...first, repository: repo, linkedNumber: "42" });
  assert.equal(page.items.length, 20);
  assert.equal(page.more, true);
  assert.equal("body" in page.items[0], false);
  assert.deepEqual(Object.fromEntries(seen[0].searchParams), { state: "open", order_by: "-updated_at", page: "1", page_size: "20" });
  assert.deepEqual(await readAttachmentPage(client, repo, "", 2), { items: [], more: false });
  assert.equal(seen[1].searchParams.get("page"), "2");
  await readAttachmentPage(client, repo, "自动 切换", 1);
  assert.equal(seen[2].searchParams.get("keyword"), "自动 切换");
  assert.equal(seen.length, 3);
  const snapshot = attachmentItem.output.parse(await loadAttachment(client, repo, "42"));
  assert.deepEqual(snapshot, {
    repository: { id: "id-one", path: "team/one" },
    number: "42",
    title: "切换工作区",
    url: "https://cnb.cool/team/one/-/issues/42",
    body: "正文",
    truncated: false,
  });
  assert.equal(seen.length, 4);
});

test("current-repository attachment search preserves large numbers and never follows foreign links", async () => {
  const { candidates: [{ repo }] } = await discover("one")();
  const id = "12345678901234567890";
  let reads = 0;
  const client = cnb("fixture", async (input) => {
    reads++;
    const url = new URL(String(input));
    assert.equal(url.pathname, "/team/one/-/issues/" + id);
    assert.equal(url.search, "");
    return Response.json({ number: id, state: "closed", title: "已关闭", body: "正文" });
  });
  for (const query of [id, "#" + id, repo.webUrl + "/-/issues/" + id + "?private=1"]) {
    const page = await readAttachmentPage(client, repo, query, 1);
    assert.equal(page.items[0].number, id);
    assert.equal("body" in page.items[0], false);
    assert.equal(page.more, false);
  }
  for (const query of ["#0", "#abc", "https://unrelated.invalid/?private", repo.webUrl + "/-/pulls/2",
    "https://cnb.cool/team/other/-/issues/2?private", "a".repeat(256)]) {
    await assert.rejects(readAttachmentPage(client, repo, query, 1), /其他仓库|有效的/);
  }
  assert.equal(reads, 3);
  for (const status of [403, 404, 500]) {
    const failed = cnb("fixture", async () => new Response(null, { status }));
    await assert.rejects(readAttachmentPage(failed, repo, "", 1), new RegExp("HTTP " + status));
    await assert.rejects(loadAttachment(failed, repo, id), new RegExp("HTTP " + status));
  }
});

test("workspace attachment and cross-repository search require the verified account, repository ID and canonical path", async () => {
  const { candidates: [{ repo }] } = await discover("one")();
  const scope = { workspaceId: "w", username: "me" };
  const next = { ...scope, page: 2, query: "" };
  const select = { ...scope, number: "1" };
  assert.equal(searchIssues.input.safeParse({ query: "" }).success, false);
  assert.equal(searchIssues.input.safeParse({ query: "", username: "" }).success, false);
  assert.equal(searchIssues.input.safeParse({ query: "", username: "me" }).success, true);
  assert.equal(attachmentPage.input.safeParse({ ...next, page: 1 }).success, true);
  assert.equal(attachmentPage.input.safeParse(next).success, false);
  assert.equal(attachmentItem.input.safeParse(select).success, false);
  assert.equal(attachmentItem.input.safeParse({ ...select, username: "", expected: repo }).success, false);
  const client = { account: async () => ({ username: "me" }) };
  for (const input of [attachmentPage.input.parse({ ...next, expected: repo }), attachmentItem.input.parse({ ...select, expected: repo })]) {
    await verifyAttachmentScope(client, repo, input);
    await assert.rejects(verifyAttachmentScope(client, { ...repo, id: "changed" }, input), /仓库已变化/);
    await assert.rejects(verifyAttachmentScope(client, { ...repo, path: "team/changed" }, input), /仓库已变化/);
    await assert.rejects(verifyAttachmentScope(client, repo, { ...input, username: "different" }), /账号已变化/);
  }
});

test("mixed inbox pages retain an Issue and PR with the same number and sort without modifying cached data", async () => {
  const requests: URL[] = [];
  const client = cnb("fixture", async (value) => {
    const url = new URL(String(value));
    requests.push(url);
    const isPull = url.pathname.endsWith("/pulls");
    return Response.json(Array.from({ length: isPull ? 1 : 20 }, (_, i) => ({
      number: String(i + 1), title: "标题", state: "open", comment_count: isPull ? 1 : 2,
      updated_at: i ? null : isPull ? "2026-12-23T10:00:00Z" : "2026-12-22T10:00:00Z",
    })));
  });
  const { candidates: [{ repo }] } = await discover("repo")();
  const { items, more } = await client.inbox(repo, "all", "me", 2);
  assert.equal(more, true);
  assert.equal(items.length, 21);
  assert.deepEqual(requests.map((url) => url.pathname), ["/team/repo/-/issues", "/team/repo/-/pulls"]);
  for (const url of requests) {
    assert.deepEqual(Object.fromEntries(url.searchParams), { state: "open", order_by: "-updated_at", page: "2", page_size: "20" });
  }
  assert.equal(sortInboxItems(items, "recent")[0].resource, "pulls");
  assert.equal(sortInboxItems(items, "old")[1].resource, "pulls");
  assert.equal(sortInboxItems(items, "comments").at(-1)?.resource, "pulls");
  assert.deepEqual(items.filter((item) => item.number === "1").map((item) => item.resource), ["issues", "pulls"]);
});

test("local CNB remote check recognizes only Git projects whose remotes resolve to CNB", async () => {
  const root = mkdtempSync(join(tmpdir(), "better-paseo-cnb-remote-"));
  const plain = join(root, "plain");
  const repository = join(root, "repo");
  try {
    mkdirSync(plain);
    mkdirSync(repository);
    assert.deepEqual(await cnbRemotes({ projectKind: "non_git", projectRootPath: plain }), []);
    assert.deepEqual(await cnbRemotes({ projectKind: "directory", projectRootPath: plain }), []);
    await assert.rejects(cnbRemotes({ projectKind: "git", projectRootPath: plain }), /无法读取项目的 Git 信息/);

    const project = { projectKind: "git", projectRootPath: repository } as const;
    const git = (...args: string[]) => execFileSync("git", ["-C", repository, ...args], { stdio: "ignore" });
    git("init", "-b", "main");
    assert.deepEqual(await cnbRemotes(project), []);
    git("remote", "add", "origin", "https://example.invalid/team/project.git");
    assert.deepEqual(await cnbRemotes(project), []);
    git("remote", "add", "cnb", "cnb:team/sub/project.git");
    git("config", "url.https://cnb.cool/.insteadOf", "cnb:");
    assert.deepEqual(await cnbRemotes(project), ["team/sub/project"]);
    git("remote", "remove", "cnb");
    assert.deepEqual(await cnbRemotes(project), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
