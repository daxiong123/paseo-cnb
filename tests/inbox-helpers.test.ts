import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatRelativeTime,
  localizeState,
  matchesInboxFilter,
  splitRepoPath,
  tintColor,
} from "../client/inbox-helpers.ts";

test("tintColor parses 3-hex, 6-hex, and rgb colors and ignores invalid values", () => {
  assert.equal(tintColor("#2563eb", 0.12), "rgba(37, 99, 235, 0.12)");
  assert.equal(tintColor("f90", 0.2), "rgba(255, 153, 0, 0.2)");
  assert.equal(tintColor("rgb(16, 185, 129)", 0.15), "rgba(16, 185, 129, 0.15)");
  assert.equal(tintColor("rgba(16, 185, 129, 0.8)", 0.1), "rgba(16, 185, 129, 0.1)");
  assert.equal(tintColor("not-a-color", 0.2), undefined);
  assert.equal(tintColor(undefined, 0.2), undefined);
});

test("formatRelativeTime formats recent and historical timestamps in Chinese", () => {
  const now = Date.parse("2026-12-23T12:00:00Z");
  assert.equal(formatRelativeTime("2026-12-23T11:59:30Z", now), "刚刚");
  assert.equal(formatRelativeTime("2026-12-23T11:48:00Z", now), "12 分钟前");
  assert.equal(formatRelativeTime("2026-12-23T09:00:00Z", now), "3 小时前");
  assert.equal(formatRelativeTime("2026-12-22T09:00:00Z", now), "昨天");
  assert.equal(formatRelativeTime("2026-12-20T09:00:00Z", now), "3 天前");
  assert.equal(formatRelativeTime("2026-11-05T09:00:00Z", now), "11 月 5 日");
  assert.equal(formatRelativeTime("2025-11-05T09:00:00Z", now), "2025 年 11 月 5 日");
  assert.equal(formatRelativeTime("invalid", now), null);
  assert.equal(formatRelativeTime(undefined, now), null);
});

test("splitRepoPath, localizeState, and matchesInboxFilter cover title, number, author, and labels", () => {
  assert.deepEqual(splitRepoPath("demo-team/sub/atlas-docs"), { org: "demo-team/sub/", name: "atlas-docs" });
  assert.deepEqual(splitRepoPath("atlas-docs"), { org: "", name: "atlas-docs" });
  assert.equal(localizeState("open"), "开放");
  assert.equal(localizeState("merged"), "已合并");
  assert.equal(localizeState("closed"), "已关闭");

  const item = {
    number: "42",
    title: "为文档导出添加预览",
    state: "open",
    url: "https://cnb.cool/demo-team/atlas-docs/-/issues/42",
    resource: "issues" as const,
    author: "林清",
    labels: [{ name: "feature", color: "#2563eb" }, { name: "导出" }],
  };
  assert.equal(matchesInboxFilter(item, ""), true);
  assert.equal(matchesInboxFilter(item, "预览"), true);
  assert.equal(matchesInboxFilter(item, "#42"), true);
  assert.equal(matchesInboxFilter(item, "42"), true);
  assert.equal(matchesInboxFilter(item, "林清"), true);
  assert.equal(matchesInboxFilter(item, "FEATURE"), true);
  assert.equal(matchesInboxFilter(item, "bug"), false);
});
