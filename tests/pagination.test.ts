import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { appendInboxPage, failInboxPage, firstInboxPage, inboxView, replaceInboxGroup } from "../client/inbox-pagination.ts";
import { canRetainPages } from "../client/inbox-helpers.ts";
import { cnb } from "../server/cnb.ts";
import { pullInboxPage } from "../shared/pulls.ts";

const repo = { id: "99", path: "team/repo", webUrl: "https://cnb.cool/team/repo" };
const target = { id: repo.id, path: repo.path, projectId: "p", workspaceId: "w", error: null };

function row(n: number, resource: "issues" | "pulls" = "issues") {
  return {
    resource, title: "item " + n, number: String(n), state: "open", author: "A",
    url: repo.webUrl + "/-/" + resource + "/" + n,
    updatedAt: new Date(Date.UTC(2026, 0, 1) - n * 60_000).toISOString(), commentCount: n,
  };
}

test("a merged repository exposes a stable sorted prefix, even when all earlier rows are issues", () => {
  const issues = Array.from({ length: 20 }, (_, i) => row(i + 1));
  const pull = { ...row(1, "pulls"), updatedAt: row(100).updatedAt };
  const first = firstInboxPage({ ...target, items: [...issues, pull], more: true });
  const before = inboxView(first, "", "recent");
  assert.deepEqual(before.items, issues);
  assert.ok(before.hasMore);
  const page = { items: [row(20), row(21), row(22)], more: false };
  const after = inboxView(appendInboxPage(first, page, true), "", "recent");
  assert.deepEqual(after.items, [...issues, row(21), row(22), pull]);
  assert.equal(after.hasMore, false);
  assert.equal(first.items.length, 21);
  assert.deepEqual(after.items.filter((item) => item.number === "1").map((item) => item.resource), ["issues", "pulls"]);
});

test("a cross-page search scans even when the current page matches, sorts all results and reuses them", () => {
  const initial = firstInboxPage({ ...target, items: [row(1)], more: true });
  assert.equal(inboxView(initial, "", "recent").scan, false);
  for (const order of ["comments", "old"] as const) assert.equal(inboxView(initial, "", order).scan, true);
  for (const term of ["item", "late #21"]) assert.equal(inboxView(initial, term, "recent").scan, true);
  const merged = appendInboxPage(initial, { items: [{ ...row(21), labels: [{ name: "late" }] }], more: false }, false);
  const match = inboxView(merged, "team/repo late #21", "recent");
  assert.deepEqual(match.items.map((item) => item.number), ["21"]);
  assert.equal(match.scan, false);
  for (const order of ["comments", "old"] as const) {
    assert.equal(inboxView(merged, "", order).items[0].number, "21");
  }
  assert.equal(inboxView(merged, "", "recent").items[0].number, "1");
  assert.equal(merged.limit, 20);
});

test("a retry after a transient page failure continues from the same page, revoked data must start over", () => {
  const previous = firstInboxPage({ ...target, items: [row(1)], more: true });
  const failed = failInboxPage(previous, new Error("CNB 请求失败（HTTP 503）"));
  assert.equal(failed.pageKeys.length, 1);
  assert.match(failed.pageError!, /503/);
  assert.equal(failed.items[0].number, "1");
  const retry = appendInboxPage(failed, { items: [row(1), row(2)], more: false }, true);
  assert.equal(retry.pageKeys.length, 2);
  assert.equal(retry.pageError, null);
  assert.equal(retry.items.length, 2);
  for (const message of ["HTTP 401", "HTTP 403", "HTTP 404", "CNB CLI 登录不可用，请在 daemon 所在机器执行 cnb login", "令牌或 CNB 账号权限不足", "项目未发现 CNB 远端",
    "项目的 CNB 仓库已变化", "CNB 账号已变化", "手动选择的路径已指向其他 CNB 仓库",
    "PR 已有新提交", "目标分支已有新提交", "cnb-cli 返回了无效的 Git 凭据"]) {
    const error = new Error(message);
    assert.equal(canRetainPages(error), false, message);
    const hidden = failInboxPage(previous, error);
    assert.equal(hidden.items.length, 0);
    assert.equal(hidden.pageKeys.length, 0);
    assert.equal(hidden.error, message);
  }
});

test("empty pending-review pages advance by raw upstream IDs and repeated pages stop", async () => {
  let rawPage = 1;
  const client = cnb("fixture", async (url) => {
    const { searchParams, pathname } = new URL(String(url));
    if (pathname.endsWith("/pulls")) {
      assert.equal(searchParams.get("reviewers"), "me");
      assert.equal(searchParams.get("order_by"), "-updated_at");
      const start = (rawPage - 1) * 20;
      return Response.json(Array.from({ length: rawPage < 3 ? 20 : 1 }, (_, idx) => ({
        number: String(start + idx + 1), state: "open", title: "Review", author: { username: "A" },
      })));
    }
    const n = Number(pathname.split("/").at(-1));
    const ref = { ref: "main", sha: "a".repeat(40), repo: { path: repo.path } };
    return Response.json({
      ...row(n, "pulls"), head: ref, base: ref, is_wip: false,
      reviewers: [{ user: { username: "me" }, review_state: n === 41 ? "pending" : "approved" }],
    });
  });
  const load = async () => pullInboxPage.output.parse(await client.inbox(repo, "review", "me", rawPage));
  const first = firstInboxPage({ ...target, ...await load() });
  assert.equal(first.items.length, 0);
  assert.equal(inboxView(first, "", "recent").scan, true);
  rawPage = 2;
  const second = appendInboxPage(first, await load(), false);
  assert.equal(second.items.length, 0);
  assert.equal(inboxView(second, "", "recent").scan, true);
  const repeated = await load();
  assert.throws(() => appendInboxPage(second, repeated, false), /重复返回/);
  rawPage = 3;
  const third = appendInboxPage(second, await load(), false);
  assert.deepEqual(third.items.map((item) => item.number), ["41"]);
  assert.equal(inboxView(third, "", "recent").scan, false);
});

test("build pagination accounts for the offset, honors hasMore and rejects an empty nonterminal page", async () => {
  const head = "a".repeat(40);
  const data = [{ sn: "run-21", sha: head, slug: repo.path, status: "error", event: "pull_request" }];
  let payload: unknown = { total: 21, data };
  const client = cnb("fixture", async (url) => {
    const query = new URL(String(url)).searchParams;
    assert.equal(query.get("page"), "2");
    assert.equal(query.get("page_size"), "20");
    assert.equal(query.get("status"), "error");
    return Response.json(payload);
  });
  assert.equal((await client.failureBuilds(repo, head, 2)).moreBuilds, false);
  payload = { total: 21, hasMore: true, data };
  assert.equal((await client.failureBuilds(repo, head, 2)).moreBuilds, true);
  payload = { total: 21, data: [] };
  await assert.rejects(client.failureBuilds(repo, head, 2), /分页未推进/);
  payload = { data: [{ ...data[0], status: "success" }] };
  await assert.rejects(client.failureBuilds(repo, head, 2), /不在当前提交的失败构建/);
  payload = { data: [{ ...data[0], slug: "other/repo" }] };
  await assert.rejects(client.failureBuilds(repo, head, 2), /仓库或提交不一致/);
  payload = { data: [{ ...data[0], sha: "b".repeat(40) }] };
  await assert.rejects(client.failureBuilds(repo, head, 2), /仓库或提交不一致/);
});

test("a sparse review page loads the next remote page rather than expanding an empty local window", () => {
  const first = firstInboxPage({ ...target, items: [], pageKey: "one", more: true });
  const second = appendInboxPage(first, { items: [row(21, "pulls")], pageKey: "two", more: true }, false);
  const view = inboxView(second, "", "recent");
  assert.equal(view.scan, false);
  assert.equal(view.revealLocal, false);
  const third = appendInboxPage(second, { items: [], more: true, pageKey: "three" }, true);
  assert.equal(inboxView(third, "", "recent").scan, true);
  const local = appendInboxPage(second, {
    items: Array.from({ length: 20 }, (_, i) => row(i + 41, "pulls")), more: false,
  }, false);
  assert.equal(inboxView(local, "", "recent").revealLocal, true);
});

test("concurrent groups resolve independently but an append must never override a failed refresh", async () => {
  const cache = new QueryClient({ defaultOptions: { queries: { structuralSharing: false, retry: false } } });
  const queryKey = ["cnb", "host", "inbox", "all"];
  const first = firstInboxPage({ ...target, items: [row(1)], more: true });
  const other = { ...first, id: "100", path: "team/b", projectId: "b" };
  cache.setQueryData(queryKey, { username: "A", discoveryIssues: [], repositories: [first, other] });
  const pending = { ...first, loading: true };
  assert.equal(replaceInboxGroup(cache, queryKey, "B", first, pending), false);
  assert.equal(replaceInboxGroup(cache, queryKey, "A", first, pending), true);
  assert.equal(replaceInboxGroup(cache, queryKey, "A", first, pending), false);
  assert.equal(replaceInboxGroup(cache, queryKey, "A", other, { ...other, loading: true }), true);
  const refresh = cache.fetchQuery({ queryKey, queryFn: async () => { throw new Error("HTTP 403"); } });
  assert.equal(replaceInboxGroup(cache, queryKey, "A", pending, first), false);
  await assert.rejects(refresh, /403/);
  assert.equal(replaceInboxGroup(cache, queryKey, "A", pending, first), false);
  assert.equal(cache.getQueryState(queryKey)?.status, "error");
  cache.clear();
});

test("a newly sorted page keeps an opened item navigable only while it matches", () => {
  const first = firstInboxPage({ ...target, items: [row(1)], more: true });
  const all = appendInboxPage(first, {
    items: Array.from({ length: 20 }, (_, i) => row(i + 11)), more: false,
  }, false);
  const sorted = inboxView(all, "", "comments");
  assert.ok(!sorted.items.some((item) => item.number === "1"));
  assert.equal(sorted.navigable.at(-1)?.number, "1");
  assert.ok(!inboxView(all, "#30", "comments").navigable.some((item) => item.number === "1"));
  assert.deepEqual(inboxView(failInboxPage(all, new Error("HTTP 403")), "", "comments").navigable, []);
});
