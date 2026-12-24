import { test } from "node:test";
import assert from "node:assert/strict";
import { registerChatLinkItem, type ComposerControls } from "../client/composer-controls.ts";
import { cnb, parseIssueUrl } from "../server/cnb.ts";
import { inboxRepositories, matchCnbLink } from "../server/inbox-repositories.ts";
import type { Paseo } from "../server/workspaces.ts";
import { preferences } from "../shared/cnb.ts";
import { cnbLink, cnbLinkTitle, cnbLinkUrl, findCnbLinks, messageLinks, parseCnbLink, resolveCnbLink } from "../shared/links.ts";

const repo = { path: "team/sub/proj.one", id: "repo", webUrl: "https://cnb.cool/team/sub/proj.one" };
const issue = { repository: repo.path, resource: "issues" as const, number: "12345678901234567890" };
const pr = { ...issue, resource: "pulls" as const };
const first = `${repo.webUrl}/-/issues/${issue.number}`;
const second = `${repo.webUrl}/-/pulls/${pr.number}`;

test("chat links register once above the composer, outside the timeline metadata", () => {
  const slots: string[] = [];
  const host: ComposerControls = {
    addComposerPillItem({ id }) { slots.push(`pill:${id}`); return () => {}; },
    addChatFooterItem({ id }) { slots.push(`footer:${id}`); return () => {}; },
  };
  const pill = () => null;
  const links = () => null;
  registerChatLinkItem(host, pill, links);
  assert.deepEqual(slots.splice(0), ["pill:cnb-links"]);

  registerChatLinkItem(host, undefined, links);
  assert.deepEqual(slots.splice(0), ["footer:cnb-links"]);
  registerChatLinkItem({ addChatFooterItem: host.addChatFooterItem }, pill, links);
  assert.deepEqual(slots.splice(0), ["footer:cnb-links"]);
  registerChatLinkItem({}, undefined, links);
  assert.deepEqual(slots, []);
});

test("CNB links preserve nested repository, kind and exact number while dropping URL parameters", () => {
  assert.deepEqual(parseCnbLink(` ${first}/?view=1#comment-7 `), issue);
  assert.deepEqual(parseCnbLink(second), pr);
  assert.equal(cnbLinkTitle(issue), "ISSUE #12345678901234567890");
  assert.equal(cnbLinkTitle(pr), "PR #12345678901234567890");
  assert.equal(cnbLinkUrl(issue), first);
  assert.equal(cnbLinkUrl(pr), second);
  assert.deepEqual(parseIssueUrl(first), { path: repo.path, number: issue.number });
  assert.equal(parseIssueUrl(second), null);
  assert.deepEqual(cnbLink.parse({ ...issue, fragment: "ignored" }), issue);
  assert.equal(resolveCnbLink.input.safeParse({ repository: repo.path, username: "me", url: first }).success, false);
  assert.equal(resolveCnbLink.input.safeParse({ repository: "../wrong", username: "me" }).success, false);
});

test("foreign origins, lookalikes, traversal, non-detail URLs and malformed numbers are never shortcuts", () => {
  const invalid = [
    ...["https://cnb.cool.bad", "https://x@cnb.cool", "http://cnb.cool", "https://cnb.cool@evil.test",
      "https://git.cnb.cool", "https://cnb.cool:444", "https://cnb.cool/..", "https://cnb.cool/%2e%2e",
      "https://cnb.cool/a/../team", "xhttps://cnb.cool", "https://other.test/?next=https://cnb.cool"]
      .map((origin) => origin + "/a/b/-/issues/1"),
    ...["0", "01", "-1", "1x", "1/preview", "1%2fxx", "111111111111111111111"].map((n) => `${repo.webUrl}/-/pulls/${n}`),
    repo.webUrl, repo.webUrl + "/-/branches/5",
  ];
  for (const url of invalid) {
    assert.equal(parseCnbLink(url), null, url);
    assert.deepEqual(findCnbLinks(url), [], url);
  }
});

test("Markdown and chat links are deduplicated by repository, resource and number, latest visible messages first", () => {
  assert.deepEqual(findCnbLinks(`请看 [讨论](${first}#comment-1)，原文：${first}?from=a。\n<${second}>.`), [issue, pr]);
  for (const delimiter of ["**", "`", "|"]) {
    assert.deepEqual(findCnbLinks(delimiter + first + delimiter), [issue]);
  }
  const entries = [
    { item: { type: "user_message", text: first } },
    { item: { type: "assistant_message", text: `合并（${second}），${first}。 ${repo.webUrl}/-/issues/8` } },
    ...["tool_call", "reasoning", "plugin", "error"].map((type) => ({ item: { type, text: `${repo.webUrl}/-/issues/9` } })),
  ];
  assert.deepEqual(messageLinks(entries, 2), [pr, issue]);
  assert.deepEqual(messageLinks(entries), [pr, issue, { ...issue, number: "8" }]);
});

test("link resolution prefers a matching live workspace across pages but never trusts the workspace hint alone", async () => {
  const other = { path: "elsewhere/proj.one", id: "other", webUrl: "https://cnb.cool/elsewhere/proj.one" };
  const projects = { first: repo, second: repo, third: other };
  const paseo = {
    projects: { list: async () => ({ projects: Object.keys(projects).map((projectId) => ({ projectId })) }) },
    workspaces: { list: async ({ page }: { page: {cursor?: string} }) => page.cursor ? {
      entries: [{ projectId: "second", id: "preferred" }, { projectId: "third", id: "unrelated" }], pageInfo: {},
    } : {
      entries: [{ projectId: "first", id: "live" }, { projectId: "second", id: "archived", archivingAt: "today" }],
      pageInfo: { nextCursor: "page2" },
    } },
  } as unknown as Paseo;
  const client = { ...cnb("fixture"), repo: async (path: string) => path === repo.path ? repo : other };
  const catalog = await inboxRepositories(paseo, projects, client, "preferred");
  assert.deepEqual(matchCnbLink(repo.path, catalog).match, { projectId: "second", repositoryId: "repo", workspaceId: "preferred" });
  assert.equal(matchCnbLink("unknown/proj.one", catalog).match, null);
  assert.equal(matchCnbLink(other.path, catalog).match?.workspaceId, "unrelated");
  for (const hint of ["unrelated", "archived", "forged"]) {
    const result = await inboxRepositories(paseo, projects, client, hint);
    assert.equal(matchCnbLink(repo.path, result).match?.workspaceId, "live");
  }
  const reassigned = await inboxRepositories(paseo, { first: { ...repo, id: "old" } }, client);
  assert.deepEqual(matchCnbLink(repo.path, reassigned), { match: null, discoveryFailures: 1 });
  assert.throws(() => matchCnbLink(repo.path, {
    ...catalog, candidates: [catalog.candidates[0], { ...catalog.candidates[0], repo: { ...repo, id: "different" } }],
  }), /多个仓库/);
});

test("old settings preserve pairing, automation and shortcut preferences without taking over chat links", () => {
  const existing = { projects: { project: repo }, automation: { project: { repositoryId: repo.id, since: 123 } } };
  const initial = preferences.schema.parse(existing);
  assert.deepEqual(initial, {
    ...existing, chatLinks: true, preferPluginLinks: true, directChatLinks: false, relevantBadge: true, startBases: {},
  });
  const disabled = { ...initial, preferPluginLinks: false, chatLinks: false };
  assert.deepEqual(preferences.schema.parse(disabled), { ...disabled, directChatLinks: false });
  for (const values of [initial, disabled, { ...initial, chatLinks: false }, { ...initial, preferPluginLinks: false }]) {
    const enabled = preferences.schema.parse({ ...values, directChatLinks: true });
    assert.deepEqual(enabled, { ...values, directChatLinks: true });
    assert.deepEqual(preferences.schema.parse({ ...enabled, directChatLinks: false }), { ...values, directChatLinks: false });
  }
  for (const value of ["true", 1, null]) {
    assert.equal(preferences.schema.safeParse({ ...existing, directChatLinks: value }).success, false);
  }
});
