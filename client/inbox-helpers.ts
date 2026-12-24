import type { z } from "zod";
import type { inboxItem } from "../shared/pulls.ts";

type InboxItem = z.infer<typeof inboxItem>;

export function tintColor(color: string | undefined, alpha: number): string | undefined {
  if (!color) return undefined;
  const trimmed = color.trim();
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed);
  if (hex) {
    const raw = hex[1].length === 3
      ? hex[1].split("").map((ch) => ch + ch).join("")
      : hex[1];
    const value = Number.parseInt(raw, 16);
    const r = (value >> 16) & 255;
    const g = (value >> 8) & 255;
    const b = value & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/i.exec(trimmed);
  if (rgb) {
    return `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${alpha})`;
  }
  return undefined;
}

export function formatRelativeTime(iso: string | undefined, now = Date.now()): string | null {
  if (!iso) return null;
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp)) return null;
  const diffMs = now - timestamp;
  if (diffMs < 60_000) return "刚刚";
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "昨天";
  if (days < 7) return `${days} 天前`;
  const date = new Date(timestamp);
  const current = new Date(now);
  const month = date.getMonth() + 1;
  const day = date.getDate();
  return date.getFullYear() === current.getFullYear()
    ? `${month} 月 ${day} 日`
    : `${date.getFullYear()} 年 ${month} 月 ${day} 日`;
}

export function localizeState(state: string): string {
  const normalized = state.toLowerCase();
  if (normalized === "open") return "开放";
  if (normalized === "merged") return "已合并";
  if (normalized === "closed") return "已关闭";
  return state;
}

export function splitRepoPath(path: string): { org: string; name: string } {
  const index = path.lastIndexOf("/");
  if (index === -1) return { org: "", name: path };
  return { org: path.slice(0, index + 1), name: path.slice(index + 1) };
}

export function matchesInboxFilter(item: InboxItem, rawQuery: string, repositoryPath = ""): boolean {
  const tokens = rawQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const kind = item.resource === "pulls" ? "pr pull 合并请求" : "ISSUE 议题";
  const haystack = [
    item.title,
    `#${item.number}`,
    item.number,
    item.author ?? "",
    item.state,
    kind,
    repositoryPath,
    ...(item.labels?.map((label) => label.name) ?? []),
  ].join("\n").toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

export type FailureKind = "permission" | "auth" | "network" | "contract" | "conflict" | "other";

export function classifyFailure(message: string): { kind: FailureKind; title: string } {
  if (/HTTP 401|登录已失效|登录不可用|未登录/.test(message)) {
    return { kind: "auth", title: "CNB 登录已失效" };
  }
  if (/HTTP 403|权限不足|没有读取权限|拒绝访问/.test(message)) {
    return { kind: "permission", title: "当前账号无权访问此仓库" };
  }
  if (/超时|连接 CNB 失败|网络|fetch failed|ECONN|ENOTFOUND|EAI_AGAIN/i.test(message)) {
    return { kind: "network", title: "网络或 daemon 连接失败" };
  }
  if (/接口契约|无效的 JSON|响应结构|无法确认两个路径/.test(message)) {
    return { kind: "contract", title: "CNB 响应或仓库身份异常" };
  }
  if (/多个工作区|已变化|不一致|重复关联|冲突/.test(message)) {
    return { kind: "conflict", title: "关联状态已变化，请刷新后重试" };
  }
  return { kind: "other", title: "读取失败" };
}

export type InboxOrder = "recent" | "old" | "comments";

// A failed append may leave the earlier pages visible only while the original scope is still valid.
export function canRetainPages(error: Error): boolean {
  const { message } = error;
  const { kind } = classifyFailure(message);
  return kind !== "auth" && kind !== "permission" && kind !== "conflict"
    && !/HTTP 404|不可访问|cnb[ -]cli|凭据|已有新提交|已指向其他|未发现 CNB 远端|配对配置无效|发现多个 CNB 仓库|无法确认两个路径|工作区不存在|无法读取项目的 Git/i.test(message);
}

export function sortInboxItems(items: InboxItem[], order: InboxOrder) {
  return [...items].sort((left, right) => {
    if (order === "comments") {
      const difference = (right.commentCount ?? 0) - (left.commentCount ?? 0);
      if (difference) return difference;
    }
    const a = Date.parse(left.updatedAt ?? "");
    const b = Date.parse(right.updatedAt ?? "");
    if (!Number.isFinite(a) || !Number.isFinite(b)) return Number.isFinite(b) ? 1 : Number.isFinite(a) ? -1 : 0;
    return order === "old" ? a - b : b - a;
  });
}
