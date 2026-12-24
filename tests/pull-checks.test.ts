import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { cnb } from "../server/cnb.ts";
import { registerPulls } from "../server/pulls.ts";
import type { Workspace } from "../server/workspaces.ts";
import { pullBuilds, pullChecks, pullDraft } from "../shared/pulls.ts";

const repo = { id: "99", path: "team/repo", webUrl: "https://cnb.cool/team/repo" };
const head = "a".repeat(40);
const base = "b".repeat(40);
const merge = "c".repeat(40);
const older = "d".repeat(40);
const snapshot = { workspaceId: "ws", repository: repo.path, number: "76", head, base };
const success = { context: "Unit tests", state: "success" };
const failure = { context: "Unit tests", state: "failure", description: "Merge failed" };

function fixture(options: {
  sourcePath?: string;
  report?: unknown;
  source?: unknown;
  commit?: unknown;
  change?: "head" | "base";
  denied?: "source" | "report" | "builds" | "commit";
} = {}) {
  const calls: string[] = [];
  const sourcePath = options.sourcePath ?? repo.path;
  let reads = 0;
  const client = cnb("fixture", async (url, init) => {
    const { pathname, searchParams } = new URL(String(url));
    assert.equal(init?.method, "GET");
    calls.push(pathname);
    const denied = () => Response.json({ message: "denied" }, { status: 403 });
    if (pathname === "/user") return Response.json({ username: "me" });
    if (pathname === "/team/repo/-/pulls/76") {
      reads++;
      return Response.json({
        number: "76", title: "CI", state: "open", is_wip: false,
        head: { ref: "feature", sha: reads > 1 && options.change === "head" ? older : head, repo: { path: sourcePath } },
        base: { ref: "main", sha: reads > 1 && options.change === "base" ? older : base, repo: { path: repo.path } },
      });
    }
    if (pathname === "/team/repo/-/pulls/76/commit-statuses") {
      if (options.denied === "report") return denied();
      return Response.json(options.report ?? { sha: merge, state: "success", statuses: [] });
    }
    if (pathname === "/team/repo/-/git/commits/" + merge) {
      if (options.denied === "commit") return denied();
      return Response.json(options.commit ?? { sha: merge, parents: [{ sha: older }, { sha: head }] });
    }
    if (pathname === "/" + sourcePath + "/-/git/commit-statuses/" + head) {
      if (options.denied === "source") return denied();
      return Response.json(options.source ?? [success]);
    }
    if (pathname === "/team/repo/-/build/logs") {
      assert.equal(searchParams.get("sha"), head);
      if (options.denied === "builds") return denied();
      return Response.json({ hasMore: false, data: [
        { sn: "run-1", sha: head, slug: repo.path, status: "error", event: "pull_request" },
      ] });
    }
    throw new Error("Unexpected route " + pathname);
  });
  const handlers = new Map<string, (input: unknown, ctx: PluginHandlerContext) => Promise<unknown>>();
  registerPulls({ handle(contract: { name: string }, handler: (input: unknown, ctx: PluginHandlerContext) => Promise<unknown>) {
    handlers.set(contract.name, handler);
  } } as unknown as PluginServerContext, {
    api: async () => client,
    target: async () => ({ workspace: {} as Workspace, repo, getClient: async () => client }),
    projectTarget: async () => ({ project: { projectId: "project" }, repo, client }),
    readPreferences: async () => ({ projects: {} }),
    related: async () => [],
    serial: (_key, action) => action(),
  });
  const ctx = {} as PluginHandlerContext;
  return {
    calls,
    buildPage: (username = "me") => handlers.get(pullBuilds.name)!(pullBuilds.input.parse({ ...snapshot, page: 2, username }), ctx),
    checks: async () => pullChecks.output.parse(await handlers.get(pullChecks.name)!(pullChecks.input.parse(snapshot), ctx)),
    draft: (checkSha: string) => handlers.get(pullDraft.name)!(pullDraft.input.parse({
      ...snapshot, kind: "check", index: 0, name: success.context, checkSha,
    }), ctx),
  };
}

test("a PR merge summary with no detail does not hide the actual head check or failed builds", async () => {
  const { checks, calls } = fixture();
  const result = await checks();
  assert.equal(result.checkError, null);
  assert.equal(result.mergeError, null);
  assert.equal(result.state, "success");
  assert.deepEqual(result.checks, [{ name: success.context, state: "success", description: "" }]);
  assert.equal(result.builds[0].id, "run-1");
  assert.ok(calls.includes("/team/repo/-/git/commit-statuses/" + head));
  assert.equal(result.merge?.currentBase, false);
});

test("an exact PR status is reused without another Git lookup", async () => {
  const { checks, calls } = fixture({ report: { sha: head, state: "failure", statuses: [failure] } });
  const result = await checks();
  assert.equal(result.checks[0].description, failure.description);
  assert.equal(result.merge, null);
  assert.ok(!calls.some((path) => path.includes("/-/git/")));
});

test("a merge failure and a fork head success keep their own revision and state", async () => {
  const { checks, calls } = fixture({
    sourcePath: "fork/repo", report: { sha: merge, state: "failure", statuses: [failure] },
    commit: { sha: merge, parents: [{ sha: base }, { sha: head }] },
  });
  const result = await checks();
  assert.equal(result.state, "success");
  assert.equal(result.checks[0].state, "success");
  assert.equal(result.merge?.state, "failure");
  assert.equal(result.merge?.checks[0].description, failure.description);
  assert.equal(result.merge?.sha, merge);
  assert.equal(result.merge?.currentBase, true);
  assert.ok(calls.includes("/fork/repo/-/git/commit-statuses/" + head));
});

test("a PR summary is never counted as the head result, including empty or pending Git checks", async () => {
  for (const [source, expected] of [
    [[], ""], [[success, { context: "Lint", state: "pending" }], "pending"],
    [[success, { context: "Lint", state: "error" }], "failure"],
    [[{ context: "Lint", state: "skipped" }], "skipped"],
  ] as const) {
    const result = await fixture({ source }).checks();
    assert.equal(result.state, expected);
    assert.equal(result.checks.length, source.length);
  }
});

test("unrelated, single-parent and inconsistent merge commits never supply current checks", async () => {
  for (const commit of [
    { sha: merge, parents: [{ sha: base }, { sha: older }] },
    { sha: merge, parents: [{ sha: head }] },
    { sha: older, parents: [{ sha: base }, { sha: head }] },
  ]) {
    const result = await fixture({ commit, report: { sha: merge, state: "failure", statuses: [failure] } }).checks();
    assert.equal(result.merge, null);
    assert.ok(result.mergeError);
    assert.equal(result.checks[0].state, "success");
    assert.equal(result.builds[0].id, "run-1");
  }
});

test("partial errors remain visible and independent on the Checks tab", async () => {
  for (const denied of ["builds", "source", "commit", "report"] as const) {
    const result = await fixture({ denied }).checks();
    if (denied === "builds") assert.match(result.buildError ?? "", /403/);
    else assert.equal(result.builds[0].id, "run-1");
    if (denied === "source") {
      assert.match(result.checkError ?? "", /403/);
      assert.equal(result.state, "");
      assert.equal(result.checks.length, 0);
      assert.equal(result.merge?.sha, merge);
    } else assert.equal(result.checks[0].state, "success");
    if (denied === "report" || denied === "commit") assert.match(result.mergeError ?? "", /403/);
  }
  const malformed = await fixture({ report: { sha: "", statuses: [failure] } }).checks();
  assert.match(malformed.mergeError ?? "", /sha/);
  assert.equal(malformed.builds.length, 1);
});

test("a real head or base update during status lookup invalidates all results", async () => {
  await assert.rejects(fixture({ change: "head" }).checks(), /PR 已有新提交/);
  await assert.rejects(fixture({ change: "base" }).checks(), /目标分支已有新提交/);
});

test("an obsolete merge or unrelated SHA cannot borrow a same-named failed head check for a draft", async () => {
  const { draft } = fixture({ report: { sha: merge, state: "failure", statuses: [failure] }, source: [failure] });
  await assert.rejects(draft(merge), /检查结果已变化/);
  await assert.rejects(draft(older), /检查结果已变化/);
});

test("later build pages recheck both PR revisions and never refetch unrelated commit checks", async () => {
  for (const change of ["head", "base"] as const) {
    const { calls, buildPage } = fixture({ change });
    await assert.rejects(buildPage(), change === "head" ? /PR 已有新提交/ : /目标分支已有新提交/);
    assert.deepEqual(calls, ["/user", "/team/repo/-/pulls/76", "/team/repo/-/build/logs", "/team/repo/-/pulls/76"]);
  }
  await assert.rejects(fixture({ denied: "builds" }).buildPage(), /HTTP 403/);
  const otherAccount = fixture();
  await assert.rejects(otherAccount.buildPage("other"), /账号已变化/);
  assert.deepEqual(otherAccount.calls, ["/user"]);
});
