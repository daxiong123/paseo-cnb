import { createContext, useContext, type ReactNode } from "react";
import { IssueDrafts } from "./issue-drafts";
import { useRpc, useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsRow, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Platform, Text, View } from "react-native";
import { connection, preferences } from "../shared/cnb";
import { classifyFailure } from "./inbox-helpers";
import { checkConnection } from "./connection-cache";
import { ActionButton, Notice, SpinnerText } from "./pull-ui";

export function useConnection(hostId: string, options?: { recoveryInterval?: number; enabled?: boolean }) {
  const request = useRpc(connection);
  const cache = useQueryClient();
  return useQuery({
    queryKey: ["cnb", hostId, "connection"],
    queryFn: () => checkConnection(cache, hostId, () => request({})),
    enabled: options?.enabled,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: (query) => query.state.status === "error" ? options?.recoveryInterval ?? false : false,
    retry: false,
  });
}

const AccountScope = createContext<{ hostId: string; username: string } | null>(null);

export function usePageRequest() {
  const account = useContext(AccountScope);
  const cache = useQueryClient();
  if (!account) throw new Error("分页读取需要已确认的 CNB 账号");
  const { hostId, username } = account;
  async function request<T>(read: (username: string) => Promise<T>) {
    try {
      return await read(username);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      if (classifyFailure(message).kind === "auth" || /账号已变化|cnb[ -]cli/i.test(message)) {
        void cache.invalidateQueries({ queryKey: ["cnb", hostId, "connection"], exact: true }, { cancelRefetch: false });
      }
      throw cause;
    }
  }
  return { username, request };
}

export function CnbAccount({ hostId, theme, children }: {
  hostId: string; theme: PluginSurfaceProps["theme"]; children: ReactNode;
}) {
  const status = useConnection(hostId);
  if (status.isError) {
    return (
      <View style={{ padding: 12 }}>
        <Notice
          theme={theme}
          tone="danger"
          title="CNB 连接检查失败"
          message={status.error.message}
          action={(
            <ActionButton
              theme={theme}
              small
              icon="RefreshCw"
              label={status.isFetching ? "检查中" : "重新检查 CNB 登录"}
              disabled={status.isFetching}
              onPress={() => { void status.refetch(); }}
            />
          )}
        />
      </View>
    );
  }
  if (!status.isSuccess || !status.isFetchedAfterMount) {
    return (
      <View style={{ padding: 16 }}>
        <SpinnerText theme={theme} text="正在检查 CNB 登录…" />
      </View>
    );
  }
  const username = status.data.username;
  return (
    <AccountScope.Provider value={{ hostId, username }}>
      <IssueDrafts key={JSON.stringify([hostId, username])} username={username}>{children}</IssueDrafts>
    </AccountScope.Provider>
  );
}

export function ConnectionSettings({ theme, host }: PluginSurfaceProps) {
  const status = useConnection(host.id);
  const links = useSettings(preferences);
  const colors = theme.colors;
  const description = status.isFetching ? "正在检查 cnb-cli 和 CNB 登录"
    : status.error ? "连接检查失败"
    : status.data ? `@${status.data.username}` : "尚未检查";
  const tone = status.isError ? colors.statusDanger : status.data ? colors.statusSuccess : colors.foregroundMuted;
  return (
    <SettingsSection title="CNB 连接">
      <SettingsCard>
        <SettingsRow label="连接状态" error={status.error?.message}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: tone }} />
            <Text style={{ color: colors.foreground, fontSize: 13 }}>{description}</Text>
          </View>
        </SettingsRow>
        {status.isSuccess && status.data ? (
          <SettingsRow label="CLI 版本" hint="由运行 Paseo daemon 的系统用户提供，登录凭据由 cnb-cli 管理">
            <Text style={{ color: colors.foreground, fontSize: 13 }}>cnb-cli {status.data.cliVersion}</Text>
          </SettingsRow>
        ) : null}
        <SettingsRow
          label="登录方式"
          hint="在运行 daemon 的机器上以同一系统用户执行 cnb login --host cnb.cool；找不到命令时可用 CNB_CLI_PATH 指定绝对路径。仓库权限与本地 Git 认证分别检查。"
        />
        <SettingsAction
          label="CLI 登录"
          actionLabel={status.isFetching ? "检查中" : "检查连接"}
          disabled={status.isFetching}
          onPress={() => { void status.refetch(); }}
        />
      </SettingsCard>
      <SettingsCard>
        {links.status === "ready" ? (
          <>
            <SettingsSwitch label="快捷入口优先打开 CNB 插件" hint="适用于输入框上方和插件正文下方的快捷入口。旁边的图标可切换打开方式。"
              value={links.values.preferPluginLinks} disabled={links.saving}
              onValueChange={(preferPluginLinks) => void links.save({ ...links.values, preferPluginLinks }, links.revision)} />
            <SettingsSwitch label="显示近期 CNB 链接" hint="读取近期消息，在输入框上方显示 ISSUE 和 PR 快捷入口。"
              value={links.values.chatLinks} disabled={links.saving}
              onValueChange={(chatLinks) => void links.save({ ...links.values, chatLinks }, links.revision)} />
            <SettingsSwitch label="侧栏待办角标只统计与我相关" hint="分配给我的开放 ISSUE 和待我评审的 PR；关闭后统计全部开放 ISSUE 和 PR。"
              value={links.values.relevantBadge} disabled={links.saving}
              onValueChange={(relevantBadge) => void links.save({ ...links.values, relevantBadge }, links.revision)} />
            {Platform.OS === "web" ? (
              <SettingsSwitch label="单击聊天链接打开 CNB 插件" hint="在聊天正文中单击 CNB PR 或 ISSUE 链接查看详情。GenUI 卡片支持显示完整网址的链接。点悬浮卡片上的 ↗ 仍可打开网页。"
                value={links.values.directChatLinks} disabled={links.saving}
                onValueChange={(directChatLinks) => void links.save({ ...links.values, directChatLinks }, links.revision)} />
            ) : null}
            {links.saveError ? <SettingsRow label="链接设置保存失败" error={links.saveError} /> : null}
          </>
        ) : links.status === "loading" ? <SettingsRow label="正在读取链接设置…" /> : (
          <SettingsAction label="读取链接设置失败" error={links.error} actionLabel="重试" onPress={() => void links.reload()} />
        )}
      </SettingsCard>
      <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 18 }}>
        切换 CNB 账号后，客户端会清理当前 host 已缓存的内容并隐藏此前加载的私有数据。
      </Text>
    </SettingsSection>
  );
}
