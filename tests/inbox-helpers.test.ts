import assert from "node:assert/strict";
import { test } from "node:test";
import {
  classifyFailure,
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
  assert.equal(matchesInboxFilter(item, " 预览  林清 "), true);
  assert.equal(matchesInboxFilter(item, "预览 #42 feature"), true);
  assert.equal(matchesInboxFilter(item, "atlas-docs 导出", "demo-team/atlas-docs"), true);
  assert.equal(matchesInboxFilter(item, "demo-team/atlas-docs 预览", "demo-team/atlas-docs"), true);
  assert.equal(matchesInboxFilter(item, "demo-team/atlas-docs"), false);
  assert.equal(matchesInboxFilter(item, "预览 #43"), false);
  assert.equal(matchesInboxFilter({ ...item, resource: "pulls" }, "pr"), true);
});

test("classifyFailure separates permissions, auth, network, contract and changed relations", () => {
  assert.equal(classifyFailure("令牌或 CNB 账号权限不足（HTTP 403）").kind, "permission");
  assert.equal(classifyFailure("CNB 登录已失效或当前接口拒绝访问（HTTP 401）").kind, "auth");
  assert.equal(classifyFailure("连接 CNB 失败，请检查 daemon 的网络后重试").kind, "network");
  assert.equal(classifyFailure("CNB 请求超时，请重试").kind, "network");
  assert.equal(classifyFailure("CNB 响应字段不符合接口契约：sha").kind, "contract");
  assert.equal(classifyFailure("这个 ISSUE 关联了多个工作区，请先解除重复关联").kind, "conflict");
  assert.equal(classifyFailure("服务器返回未知错误").kind, "other");
});
