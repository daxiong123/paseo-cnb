import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { inboxBadge, inboxCountOptions } from "../client/inbox-count.ts";
import { cnb, type Repository } from "../server/cnb.ts";
import { countInbox } from "../server/inbox-count.ts";
import type { Paseo } from "../server/workspaces.ts";
import { inboxCount } from "../shared/pulls.ts";

const paseo = {
  workspaces: { list: async () => ({ entries: [], pageInfo: {} }) },
  projects: { list: async () => ({ projects: [] }) },
} as unknown as Paseo;

const a = { id: "99", path: "team/a", webUrl: "https://cnb.cool/team/a" };
const b = { id: "98", path: "team/b", webUrl: "https://cnb.cool/team/b" };
function repo(r: Repository, issues?: number, pulls?: number) {
  return Response.json({ id: r.id, path: r.path, web_url: r.webUrl, open_issue_count: issues, open_pull_request_count: pulls });
}
const row = (n: number) => ({ number: String(n), title: "Open item", state: "open" });
const fullPage = Array.from({ length: 20 }, (_, i) => row(i + 1));

function fixture(respond: (url: URL) => Response) {
  const calls: URL[] = [];
  const client = cnb("test-only-token", async (input, init) => {
    assert.equal(init?.method, "GET");
    const url = new URL(String(input));
    calls.push(url);
    return url.pathname === "/user" ? Response.json({ username: "alice" }) : respond(url);
  });
  async function count(projects: Record<string, Repository>, username = "alice", scope: "all" | "relevant" = "all") {
    return inboxCount.output.parse(await countInbox(paseo, projects, client, username, scope));
  }
  return { count, calls, client };
}

test("the sidebar sums both counters across verified IDs, including large counts, zero and aliases", async () => {
  const { count, calls } = fixture(({ pathname }) => {
    if (pathname === "/team/a") return repo(a, 121, 32);
    if (pathname === "/team/old-a") return repo(a, 80, 1);
    if (pathname === "/team/b") return repo(b, 0, 2);
    throw new Error("no list or detail requests expected");
  });
  assert.deepEqual(await count({ a, again: a, b }), { total: 155, failures: [] });
  assert.deepEqual(calls.map((call) => call.pathname), ["/user", "/team/a", "/team/b"]);
  assert.deepEqual(await count({ alias: { ...a, path: "team/old-a" }, a }), { total: 153, failures: [] });
  assert.deepEqual(await count({}), { total: 0, failures: [] });
  const zero = fixture(() => repo(a, 0, 0));
  assert.deepEqual(await zero.count({ a }), { total: 0, failures: [] });
  assert.equal(zero.calls.length, 2);
});

test("missing counters scan open pages by type, deduplicate overlapping rows and read the empty tail", async () => {
  const { count, calls } = fixture(({ pathname, searchParams }) => {
    if (pathname === "/team/a") return repo(a);
    if (pathname === "/team/b") return repo(b, 4);
    if (pathname === "/team/b/-/pulls") return Response.json([row(1)]);
    if (searchParams.get("page") === "1") return Response.json(fullPage);
    return Response.json(pathname.endsWith("/issues")
      ? [row(20), row(21), { ...row(22), state: "closed" }, { ...row(23), is_merged: true }] : []);
  });
  assert.deepEqual(await count({ a, b }), { total: 21 + 20 + 4 + 1, failures: [] });
  const pages = calls.filter((url) => url.pathname.includes("/-/"));
  assert.deepEqual(pages.map((url) => url.pathname + ":" + url.searchParams.get("page")).sort(), [
    "/team/a/-/issues:1", "/team/a/-/issues:2", "/team/a/-/pulls:1", "/team/a/-/pulls:2", "/team/b/-/pulls:1",
  ]);
  for (const url of pages) {
    assert.equal(url.searchParams.get("state"), "open");
    assert.equal(url.searchParams.get("page_size"), "20");
    for (const key of ["authors", "assignees", "reviewers"]) assert.equal(url.searchParams.has(key), false);
  }
});

test("a later 403 or a repeated page excludes the whole repository and retry starts clean", async () => {
  let mode = "denied";
  const { count } = fixture(({ pathname, searchParams }) => {
    if (pathname === "/team/a") return repo(a, 3, 4);
    if (pathname === "/team/b") return repo(b, 50);
    if (searchParams.get("page") === "1" || mode === "repeat") return Response.json(fullPage);
    return mode === "denied" ? Response.json({ message: "forbidden" }, { status: 403 }) : Response.json([row(21)]);
  });
  for (const [scenario, pattern] of [["denied", /HTTP 403/], ["repeat", /分页未返回新的开放事项/]] as const) {
    mode = scenario;
    const result = await count({ a, b });
    assert.equal(result.total, 7);
    assert.deepEqual(result.failures.map((item) => item.title), [b.path]);
    assert.match(result.failures[0].error, pattern);
  }
  mode = "recovered";
  assert.deepEqual(await count({ a, b }), { total: 78, failures: [] });
});

test("denied, mismatched, malformed and changed repositories cannot contribute to an exact zero", async () => {
  let reads = 0;
  const { count, client } = fixture(({ pathname }) => {
    if (pathname === "/team/a") return repo(a, -1, 0);
    if (pathname === "/team/b") return ++reads === 1 ? repo(b, 0) : repo({ ...b, id: "new-id" }, 0, 0);
    if (pathname === "/team/b/-/pulls") return Response.json([]);
    return Response.json({}, { status: 403 });
  });
  const result = await count({ a, b, denied: { ...a, path: "team/private" } });
  assert.equal(result.total, 0);
  assert.equal(result.failures.length, 3);
  const byRepo = Object.fromEntries(result.failures.map(({ title, error }) => [title, error]));
  assert.match(byRepo[a.path], /open_issue_count/);
  assert.match(byRepo[b.path], /仓库已变化/);
  assert.match(byRepo["team/private"], /HTTP 403/);
  assert.deepEqual(await client.repo(a.path), a, "unrelated repository lookups do not parse counters");
  const stale = fixture(() => repo(a, 2, 3));
  const mismatch = await stale.count({ a, stale: { ...a, id: "former-id" } });
  assert.equal(mismatch.total, 5);
  assert.match(mismatch.failures[0].error, /手动选择的路径/);
});

test("counting requires the verified account and does not accept arbitrary projects or filters", async () => {
  for (const input of [{}, { username: "" }, { username: "alice", projects: {} }, { username: "alice", kind: "review" }]) {
    assert.equal(inboxCount.input.safeParse(input).success, false);
  }
  assert.equal(inboxCount.input.safeParse({ username: "alice", scope: "relevant" }).success, true);
  assert.equal(inboxCount.input.safeParse({ username: "alice", scope: "other" }).success, false);
  const { count, calls } = fixture(() => repo(a, 100, 200));
  await assert.rejects(count({ a }, "other"), /账号已变化/);
  assert.deepEqual(calls.map((url) => url.pathname), ["/user"]);
});

test("relevant scope counts assigned issues and PRs awaiting review, including pages with no matching rows", async () => {
  const prRow = (n: number) => ({ number: String(n), title: "PR", state: "open" });
  const fullPrs = Array.from({ length: 20 }, (_, i) => prRow(100 + i));
  const { count, calls } = fixture(({ pathname, searchParams }) => {
    if (pathname === "/team/a") return repo(a, 50, 60);
    if (pathname === "/team/a/-/issues") {
      assert.equal(searchParams.get("assignees"), "alice");
      assert.equal(searchParams.get("state"), "open");
      return Response.json(searchParams.get("page") === "1" ? [row(1), row(2)] : []);
    }
    if (pathname === "/team/a/-/pulls") {
      assert.equal(searchParams.get("reviewers"), "alice");
      return Response.json(searchParams.get("page") === "1" ? fullPrs : [prRow(120)]);
    }
    const detail = /^\/team\/a\/-\/pulls\/(\d+)$/.exec(pathname);
    if (detail) {
      const number = Number(detail[1]);
      return Response.json({
        number: String(number), title: "PR", state: "open", is_wip: false,
        head: { ref: "feature", sha: "a".repeat(40), repo: { path: a.path } },
        base: { ref: "main", sha: "b".repeat(40), repo: { path: a.path } },
        reviewers: [{ user: { username: "alice" }, review_state: number === 120 ? "pending" : "approved" }],
      });
    }
    throw new Error(`unexpected ${pathname}`);
  });
  assert.deepEqual(await count({ a }, "alice", "relevant"), { total: 3, failures: [] });
  assert.ok(calls.some((url) => url.pathname === "/team/a/-/pulls" && url.searchParams.get("page") === "2"));
});

test("the badge hides verified zero, marks partial counts and never exposes stale data on error", () => {
  const failed = { title: "team/private", error: "HTTP 403" };
  const prior = { total: 13, failures: [failed] };
  assert.equal(inboxBadge(undefined), null);
  assert.equal(inboxBadge({ total: 0, failures: [] }), null);
  assert.equal(inboxBadge({ total: 125, failures: [] })?.label, "125");
  assert.equal(inboxBadge(prior)?.label, "≥13");
  assert.deepEqual(inboxBadge({ ...prior, total: 0 }), { total: 0, label: null, failures: [failed] });
  const error = { title: "待办统计失败", error: "账号已变化" };
  assert.deepEqual(inboxBadge(prior, error), { total: 0, label: null, failures: [error] });
});

test("the sidebar shares manual inbox refresh but stays independent of list filters, pages, hosts and accounts", async () => {
  const cache = new QueryClient();
  let reads = 0;
  const read = async ({ username }: { username: string }) => {
    assert.equal(username, "alice");
    return { total: ++reads, failures: [] };
  };
  const options = inboxCountOptions("host", "alice", { a }, read);
  assert.equal(options.refetchInterval, 300_000);
  assert.equal(options.refetchIntervalInBackground, true);
  assert.equal(inboxCountOptions("host", undefined, { a }, read).enabled, false);
  assert.equal(inboxCountOptions("host", "alice", undefined, read).enabled, false);
  await cache.fetchQuery(options);
  const observer = new QueryObserver(cache, options);
  const unsubscribe = observer.subscribe(() => {});
  try {
    for (const other of [inboxCountOptions("other", "alice", { a }, read), inboxCountOptions("host", "bob", { a }, read),
      inboxCountOptions("host", "alice", { b }, read)]) assert.equal(cache.getQueryData(other.queryKey), undefined);
    await cache.invalidateQueries({ queryKey: ["cnb", "host", "inbox", "assigned"] });
    await cache.invalidateQueries({ queryKey: ["cnb", "other", "inbox"] });
    assert.equal(reads, 1);
    await cache.invalidateQueries({ queryKey: ["cnb", "host", "inbox"] });
    assert.equal(observer.getCurrentResult().data?.total, 2);
  } finally {
    unsubscribe();
    cache.clear();
  }
});
