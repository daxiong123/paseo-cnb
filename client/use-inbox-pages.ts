import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { RpcInput } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { usePageRequest } from "./settings";
import { inboxPageSize, pullInbox, pullInboxPage } from "../shared/pulls";
import type { InboxOrder } from "./inbox-helpers";
import {
  appendInboxPage, failInboxPage, firstInboxPage, inboxView, replaceInboxGroup, type PagedInbox,
} from "./inbox-pagination";

const scanConcurrency = 3;

export function useInboxPages(
  hostId: string, kind: RpcInput<typeof pullInbox>["kind"], repositoryId: string, filter: string, order: InboxOrder,
) {
  const cache = useQueryClient();
  const read = useRpc(pullInbox);
  const readPage = useRpc(pullInboxPage);
  const { username, request } = usePageRequest();
  const queryKey = ["cnb", hostId, "inbox", kind] as const;
  const query = useQuery<PagedInbox>({
    queryKey,
    queryFn: async () => {
      const result = await read({ kind, page: 1 });
      return { ...result, repositories: result.repositories.map(firstInboxPage) };
    },
    // Object identity is the request guard. A new first page must detach any pending append.
    structuralSharing: false,
    retry: false,
  });
  const changedAccount = Boolean(query.data && query.data.username !== username);
  useEffect(() => {
    if (changedAccount || query.error) {
      void cache.invalidateQueries({ queryKey: ["cnb", hostId, "connection"], exact: true }, { cancelRefetch: false });
    }
  }, [cache, hostId, changedAccount, query.error]);

  const inbox = query.isSuccess && !changedAccount ? query.data : undefined;
  const groups = inbox?.repositories ?? [];
  const visible = useMemo(() => groups.filter((group) => !repositoryId || group.id === repositoryId)
    .map((group) => inboxView(group, filter, order)), [groups, repositoryId, filter, order]);

  // Apply only to the exact group that started this request. Other repositories can
  // finish independently; a refresh, account reset or double-click invalidates the old reference.
  async function load(view: ReturnType<typeof inboxView>, expand: boolean) {
    const group = view.source;
    if (!username || group.loading || query.isFetching) return;
    if (expand && view.revealLocal) {
      replaceInboxGroup(cache, queryKey, username, group, { ...group, limit: group.limit + inboxPageSize });
      return;
    }
    const pending = { ...group, loading: true };
    if (!replaceInboxGroup(cache, queryKey, username, group, pending)) return;
    try {
      const page = await request((username) => readPage({
        projectId: group.projectId, repository: group.path, repositoryId: group.id,
        kind, username, page: group.pageKeys.length + 1,
      }));
      replaceInboxGroup(cache, queryKey, username, pending, appendInboxPage(group, page, expand));
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error(String(cause));
      replaceInboxGroup(cache, queryKey, username, pending, failInboxPage(group, error));
    }
  }

  const [settled, setSettled] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSettled(filter), 250);
    return () => clearTimeout(timer);
  }, [filter]);
  useEffect(() => {
    if (query.isFetching || (filter.trim() && filter !== settled)) return;
    let slots = scanConcurrency - groups.filter((group) => group.loading).length;
    for (const repo of visible) {
      if (slots <= 0) break;
      if (repo.scan && !repo.loading && !repo.pageError && !repo.error) {
        void load(repo, false);
        slots--;
      }
    }
  });

  return { query, inbox, username, changedAccount, visible, load };
}
