import type { RpcOutput } from "@getpaseo/plugin";
import type { QueryClient } from "@tanstack/react-query";
import { inboxPageSize, type pullInbox, type pullInboxPage } from "../shared/pulls.ts";
import { canRetainPages, matchesInboxFilter, sortInboxItems, type InboxOrder } from "./inbox-helpers.ts";

type Inbox = RpcOutput<typeof pullInbox>;
type Repository = Inbox["repositories"][number];
type Page = RpcOutput<typeof pullInboxPage>;

export type InboxGroup = Repository & {
  pageKeys: string[];
  limit: number;
  loading: boolean;
  pageError: string | null;
  emptyPage: boolean;
};

export type PagedInbox = Omit<Inbox, "repositories"> & { repositories: InboxGroup[] };

function itemKey(item: Page["items"][number]) {
  return item.resource + ":" + item.number;
}

function pageKey(page: Page) {
  return page.pageKey ?? page.items.map(itemKey).join(",");
}

export function firstInboxPage(repo: Repository): InboxGroup {
  return {
    ...repo, items: repo.error ? [] : [...new Map(repo.items.map((item) => [itemKey(item), item])).values()],
    more: !repo.error && repo.more, emptyPage: !repo.items.length,
    pageKeys: repo.error ? [] : [pageKey(repo)], limit: inboxPageSize, loading: false, pageError: null,
  };
}

export function appendInboxPage(group: InboxGroup, page: Page, expand: boolean): InboxGroup {
  const key = pageKey(page);
  if (page.more && group.pageKeys.includes(key)) {
    throw new Error("CNB 重复返回已加载的待办页，已停止分页，请刷新待办");
  }
  const items = new Map(group.items.map((item) => [itemKey(item), item]));
  // An update can shift page boundaries. Keep the row from the earlier, newer page.
  for (const item of page.items) if (!items.has(itemKey(item))) items.set(itemKey(item), item);
  return {
    ...group, items: [...items.values()], more: page.more, pageKeys: [...group.pageKeys, key],
    emptyPage: items.size === group.items.length,
    limit: group.limit + (expand ? inboxPageSize : 0), error: null, pageError: null, loading: false,
  };
}

export function failInboxPage(group: InboxGroup, error: Error): InboxGroup {
  if (group.pageKeys.length && canRetainPages(error)) {
    return { ...group, loading: false, pageError: error.message };
  }
  return firstInboxPage({ ...group, error: error.message, pageKey: undefined });
}

export function inboxView(group: InboxGroup, filter: string, order: InboxOrder) {
  const matches = group.items.filter((item) => matchesInboxFilter(item, filter, group.path));
  const ordered = sortInboxItems(matches, order);
  // Each upstream list is sorted by -updated_at. After fetching N rows per type, only
  // the first N rows of the merged list are guaranteed to precede the next page.
  const items = ordered.slice(0, group.limit);
  const scan = group.more && Boolean(filter.trim() || order !== "recent" || group.emptyPage);
  const guaranteed = group.pageKeys.length * inboxPageSize;
  const cached = !group.more || group.limit < guaranteed;
  // Sorting can move an open detail outside the rendered window while a scan is
  // in progress. Keep matching entries available for navigation, including that detail.
  const navigable = group.more && order === "recent" && !filter.trim() ? ordered.slice(0, guaranteed) : ordered;
  return {
    ...group, source: group, items, count: ordered.length, scan, navigable,
    revealLocal: !group.pageError && cached && ordered.length > items.length,
    hasMore: group.more || ordered.length > items.length,
  };
}

// A failed first-page refetch keeps the previous data in Query's cache. A late
// setQueryData would turn that error back into success and expose stale rows.
export function replaceInboxGroup(
  cache: QueryClient, queryKey: readonly string[], username: string, previous: InboxGroup, next: InboxGroup,
) {
  const state = cache.getQueryState<PagedInbox>(queryKey);
  if (state?.status !== "success" || state.fetchStatus !== "idle") return false;
  const current = state.data;
  if (!current || current.username !== username || !current.repositories.includes(previous)) return false;
  cache.setQueryData<PagedInbox>(queryKey, {
    ...current, repositories: current.repositories.map((repo) => repo === previous ? next : repo),
  });
  return true;
}
