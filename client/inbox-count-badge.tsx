import { useEffect } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRpc, useSettings, type PluginPopoverProps, type PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { preferences } from "../shared/cnb";
import { inboxCount } from "../shared/pulls";
import { countInterval, inboxBadge, inboxCountOptions } from "./inbox-count";
import { classifyFailure } from "./inbox-helpers";
import { useConnection } from "./settings";
import { ActionButton, CountBadge, type Theme } from "./pull-ui";

// Paseo mounts popovers separately from the sidebar. Observe the same cache there
// without starting a second poll or capturing a snapshot of a previous account.
export function useInboxCount(hostId: string, observeOnly = false) {
  const account = useConnection(hostId, { recoveryInterval: countInterval, enabled: !observeOnly });
  const settings = useSettings(preferences);
  const read = useRpc(inboxCount);
  const username = account.isSuccess && (observeOnly || account.isFetchedAfterMount) ? account.data.username : undefined;
  const projects = settings.status === "ready" ? settings.values.projects : undefined;
  const scope = settings.status === "ready" && !settings.values.relevantBadge ? "all" : "relevant";
  const options = inboxCountOptions(hostId, username, projects, read, scope);
  const count = useQuery({ ...options, enabled: options.enabled && !observeOnly });
  const { refetch: checkAccount } = account;
  useEffect(() => {
    const message = count.error?.message;
    if (!observeOnly && username && message && (classifyFailure(message).kind === "auth" || /账号已变化|cnb[ -]cli/i.test(message))) {
      void checkAccount({ cancelRefetch: false });
    }
  }, [observeOnly, username, count.error, checkAccount]);

  if (account.isError) {
    return { badge: inboxBadge(undefined, { title: "CNB 连接失败", error: account.error.message }), retry: checkAccount };
  }
  if (settings.status === "error" || settings.status === "invalid") {
    return { badge: inboxBadge(undefined, { title: "仓库设置读取失败", error: settings.error }), retry: settings.reload };
  }
  const error = count.isError ? { title: "待办统计失败", error: count.error.message } : undefined;
  return { badge: options.enabled ? inboxBadge(count.data, error) : null, retry: count.refetch };
}

function FailureDetails({ theme, layout, host, close }: PluginPopoverProps) {
  const { badge, retry } = useInboxCount(host.id, true);
  const visible = Boolean(badge?.failures.length);
  useEffect(() => {
    if (!visible) close();
  }, [visible, close]);
  if (!badge || !visible) return null;
  const { colors } = theme;
  return (
    <View style={{ width: layout.compact ? "100%" : 340, maxWidth: "100%", gap: 8, padding: 10 }}>
      <Text accessibilityRole="header" style={{ color: colors.foreground, fontSize: 14, fontWeight: "600" }}>
        待办统计不完整
      </Text>
      {badge.total > 0 ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: 12.5, lineHeight: 18 }}>
          已确认 {badge.total} 项待办，其余条目未能核对。
        </Text>
      ) : null}
      <ScrollView style={{ maxHeight: 260 }} contentContainerStyle={{ gap: 10 }}>
        {badge.failures.map((failure, index) => (
          <View key={`${failure.title}:${index}`} style={{ gap: 2 }}>
            <Text style={{ color: colors.foreground, fontSize: 12.5, fontWeight: "600" }}>{failure.title}</Text>
            <Text selectable style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
              {failure.error}
            </Text>
          </View>
        ))}
      </ScrollView>
      <ActionButton theme={theme} label="重新统计" icon="RefreshCw" fullWidth
        onPress={() => { close(); void retry(); }} />
    </View>
  );
}

export function InboxCountBadge({ theme, badge, openInbox, openPopover }: {
  theme: Theme;
  badge: NonNullable<ReturnType<typeof inboxBadge>>;
  openInbox(): void;
  openPopover: PluginSidebarItemProps["openPopover"];
}) {
  const { colors } = theme;
  const incomplete = badge.failures.length > 0;
  const label = !incomplete ? `待办 ${badge.total} 项，打开待办`
    : badge.total > 0 ? `待办统计不完整，已确认 ${badge.total} 项，查看详情` : "待办统计不完整，查看详情";
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label}
      onPress={incomplete ? () => openPopover(FailureDetails) : openInbox}
      style={({ pressed }) => ({
        flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 4, paddingVertical: 2,
        borderRadius: 6, backgroundColor: pressed ? colors.surface2 : "transparent",
      })}>
      {incomplete ? <Icon name="AlertTriangle" size={14} color={colors.statusWarning} /> : null}
      {badge.label ? <CountBadge theme={theme} label={badge.label} /> : null}
    </Pressable>
  );
}
