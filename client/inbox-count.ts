import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { inboxCount } from "../shared/pulls.ts";

export const countInterval = 5 * 60_000;

export function inboxCountOptions(
  hostId: string, username: string | undefined,
  projects: Record<string, { id: string; path: string }> | undefined,
  read: (input: RpcInput<typeof inboxCount>) => Promise<RpcOutput<typeof inboxCount>>,
  scope: "all" | "relevant" = "relevant",
) {
  return {
    // The inbox refresh and PR mutations invalidate this prefix. Filters and
    // pagination only change the list query, never the host-wide total.
    queryKey: ["cnb", hostId, "inbox", "count", username, projects, scope] as const,
    enabled: Boolean(username && projects),
    queryFn: () => {
      if (!username || !projects) throw new Error("请先确认 CNB 账号与仓库设置");
      return read({ username, scope });
    },
    staleTime: countInterval,
    refetchInterval: countInterval,
    refetchIntervalInBackground: true,
    gcTime: 0,
    retry: false,
  };
}

type Count = RpcOutput<typeof inboxCount>;

export function inboxBadge(data: Count | undefined, failure?: Count["failures"][number]) {
  // React Query retains data after a failed refresh. Never expose a stale total or
  // repository names from that earlier response in the row or the open popover.
  const current = failure ? { total: 0, failures: [failure] } : data;
  if (!current || (!current.total && !current.failures.length)) return null;
  const { total, failures } = current;
  const label = total === 0 ? null : failures.length ? `≥${total}` : String(total);
  return { total, failures, label };
}
