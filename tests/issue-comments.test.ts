import assert from "node:assert/strict";
import { test } from "node:test";
import { cnb } from "../server/cnb.ts";
import { issueCommentMarker, normalizeIssueComment, postIssueComment, stripIssueCommentMarker } from "../server/issue-comments.ts";

const repository = { id: "99", path: "team/sub/repo", webUrl: "https://cnb.cool/team/sub/repo" };

test("item detail returns list metadata alongside body", async () => {
  const client = cnb("fixture", async (value) => {
    const url = new URL(String(value));
    if (url.pathname === `/${repository.path}/-/issues/42`) {
      return Response.json({
        number: "42", title: "带元信息的 Issue", state: "open", body: "正文内容",
        author: { username: "linxiao", nickname: "林晓" },
        updated_at: "2026-12-23T01:00:00Z",
        labels: [{ name: "feature", color: "2563EB" }],
        comment_count: 3,
      });
    }
    if (url.pathname === `/${repository.path}/-/issues/42/comments`) {
      return Response.json([{
        id: "1", body: "第一条", author: { username: "linxiao" }, created_at: "2026-12-23T01:00:00Z",
      }]);
    }
    return Response.json({ message: "unexpected" }, { status: 404 });
  });
  const item = await client.item(repository, "issues", "42");
  assert.equal(item.body, "正文内容");
  assert.equal(item.author, "林晓");
  assert.equal(item.updatedAt, "2026-12-23T01:00:00Z");
  assert.deepEqual(item.labels, [{ name: "feature", color: "#2563eb" }]);
  assert.equal(item.commentCount, 3);
  const comments = await client.comments(repository, "issues", "42", 1);
  assert.deepEqual(comments.map(normalizeIssueComment), [{
    id: "1", author: "linxiao", body: "第一条", createdAt: "2026-12-23T01:00:00Z",
  }]);
});

test("issue updates send verified assignees, state and labels and read them back", async () => {
  const detail = {
    number: "42", title: "修复", state: "open", body: "",
    assignees: [{ username: "mel", nickname: "Mel" }],
  };
  const calls: { method?: string; pathname: string; body: unknown }[] = [];
  const client = cnb("fixture", async (value, init) => {
    const url = new URL(String(value));
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method: init?.method, pathname: url.pathname, body });
    if (url.pathname === "/team/sub/repo/-/issues/42" && init?.method === "PATCH") {
      return Response.json({ ...detail, state: body.state });
    }
    if (url.pathname === "/team/sub/repo/-/issues/42/assignees") return Response.json(detail);
    if (url.pathname === "/team/sub/repo/-/issues/42/labels") return Response.json({});
    throw new Error(`Unexpected route ${url.pathname}`);
  });
  assert.equal((await client.setIssueState(repository, "42", "closed")).state, "closed");
  assert.deepEqual((await client.addIssueAssignees(repository, "42", ["mel"])).assignees, detail.assignees);
  await client.removeIssueAssignees(repository, "42", ["mel"]);
  await client.setIssueLabels(repository, "42", ["bug", "P1"]);
  assert.deepEqual(calls, [
    { method: "PATCH", pathname: "/team/sub/repo/-/issues/42", body: { state: "closed", state_reason: "completed" } },
    { method: "POST", pathname: "/team/sub/repo/-/issues/42/assignees", body: { assignees: ["mel"] } },
    { method: "DELETE", pathname: "/team/sub/repo/-/issues/42/assignees", body: { assignees: ["mel"] } },
    { method: "PUT", pathname: "/team/sub/repo/-/issues/42/labels", body: { labels: ["bug", "P1"] } },
  ]);
});

test("invalid comment metadata reports the failing response fields", async () => {
  const client = cnb("fixture", async () => Response.json([{
    id: "", body: "第一条", author: { username: "linxiao" }, created_at: 123,
  }]));
  await assert.rejects(client.comments(repository, "issues", "42", 1), /0\.id.*0\.created_at/);
});

test("posting an Issue comment is idempotent per requestId, author, and marker", async () => {
  const requestId = "comment-first-intent";
  const marker = issueCommentMarker(requestId);
  const remote: { id: string; body: string; author: { username: string; nickname?: string } }[] = [];
  let posts = 0;
  const client = cnb("fixture", async (value, options) => {
    const url = new URL(String(value));
    if (url.pathname === "/user") return Response.json({ username: "mel" });
    if (url.pathname === `/${repository.path}`) return Response.json({ ...repository, web_url: repository.webUrl });
    if (url.pathname === `/${repository.path}/-/issues/42/comments`) {
      if (options?.method === "POST") {
        posts++;
        const { body } = JSON.parse(String(options.body));
        const created = { id: String(100 + posts), body, author: { username: "mel", nickname: "Mel" } };
        remote.unshift(created);
        return Response.json(created);
      }
      return Response.json(remote);
    }
    if (options?.method === "GET" && url.pathname === `/${repository.path}/-/issues/42`) {
      return Response.json({ number: "42", title: "Issue", state: "open", body: "" });
    }
    return Response.json({ message: "unexpected" }, { status: 404 });
  });

  // Another author's comment carrying the same marker must not satisfy this author's retry.
  remote.push({ id: "9", body: `别人的评论\n\n${marker}`, author: { username: "other" } });
  const first = await postIssueComment(client, repository, "42", "请核对边界情况", requestId, "mel");
  assert.equal(posts, 1);
  assert.equal(first.comment.author, "Mel");
  assert.equal(first.comment.body, "请核对边界情况");
  assert.ok(remote[0].body.includes(marker));

  const retry = await postIssueComment(client, repository, "42", "请核对边界情况", requestId, "mel");
  assert.equal(posts, 1);
  assert.equal(retry.comment.id, first.comment.id);
  assert.equal(retry.comment.body, "请核对边界情况");

  await assert.rejects(postIssueComment(client, repository, "42", "另一条", requestId, "mel"), /其他评论内容/);
  await assert.rejects(postIssueComment(client, repository, "42", "请核对边界情况", requestId, "other"), /账号已变化/);
  await postIssueComment(client, repository, "42", "请核对边界情况", "comment-second-intent", "mel");
  assert.equal(posts, 2);

  assert.equal(stripIssueCommentMarker(`正文\n\n${marker}`), "正文");
});

test("a lost comment response can be reconciled on a later page without another POST", async () => {
  let posts = 0;
  let saved: { id: string; author: { username: string }; body: string } | undefined;
  const client = cnb("fixture", async (value, options) => {
    const url = new URL(String(value));
    if (url.pathname === "/user") return Response.json({ username: "mel" });
    if (url.pathname === `/${repository.path}`) return Response.json({ ...repository, web_url: repository.webUrl });
    if (!url.pathname.endsWith("/comments")) return Response.json({ number: "42", title: "Issue", state: "open" });
    if (options?.method === "POST") {
      posts++;
      saved = { id: "101", author: { username: "mel" }, body: JSON.parse(String(options.body)).body };
      throw new Error("lost response");
    }
    if (url.searchParams.get("page") === "1") {
      return Response.json(Array.from({ length: 100 }, (_, i) => ({
        id: String(i + 1), author: { username: "mel" }, body: "历史记录",
      })));
    }
    return Response.json(saved ? [saved] : []);
  });
  const submit = () => postIssueComment(client, repository, "42", "检查", "comment-response-lost", "mel");
  await assert.rejects(submit(), /连接 CNB 失败/);
  assert.deepEqual((await submit()).comment, { id: "101", author: "mel", body: "检查" });
  assert.equal(posts, 1);
});

test("a repository path assigned to a new ID blocks publication after reading comments", async () => {
  const calls: string[] = [];
  const client = cnb("fixture", async (value, options) => {
    const url = new URL(String(value));
    calls.push(options?.method ?? "");
    if (url.pathname === "/user") return Response.json({ username: "mel" });
    if (url.pathname.endsWith("/comments")) return Response.json([]);
    if (url.pathname === `/${repository.path}`) {
      return Response.json({ id: "new", path: repository.path, web_url: repository.webUrl });
    }
    return Response.json({ number: "42", title: "Issue", state: "open" });
  });
  await assert.rejects(postIssueComment(client, repository, "42", "检查", "comment-repo-changed", "mel"), /仓库已变化/);
  assert.deepEqual(calls, ["GET", "GET", "GET", "GET"]);
});
