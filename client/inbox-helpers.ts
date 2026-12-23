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

export function matchesInboxFilter(item: InboxItem, rawQuery: string): boolean {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return true;
  if (item.title.toLowerCase().includes(query)) return true;
  if (item.number.includes(query) || `#${item.number}`.includes(query)) return true;
  if (item.author && item.author.toLowerCase().includes(query)) return true;
  if (item.labels?.some((label) => label.name.toLowerCase().includes(query))) return true;
  return false;
}
