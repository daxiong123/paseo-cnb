import { useEffect, useState, type ReactNode } from "react";
import { Switch, Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { openExternalUrl, useRpc, useSettings, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useOpenCnbDetail } from "./cnb-links";
import { cnbLinkTitle } from "../shared/links";
import { activity, changeShareUrl, connection, preferences, shareUrl } from "../shared/cnb";
import {
  ActionButton, Divider, FieldLabel, Notice, PullError, PullInput, SectionCard, SpinnerText, StatusPill, type Theme,
} from "./pull-ui";

const eventLabels: Record<string, string> = {
  IssueEvent: "ISSUE 变更", IssueCommentEvent: "ISSUE 评论", PullRequestEvent: "PR 变更",
  PullRequestReviewEvent: "PR 评审", PullRequestReviewCommentEvent: "PR 评审评论",
  PullRequestCommentEvent: "PR 评论", PushEvent: "推送",
};

function ToggleRow({ theme, label, hint, value, disabled, onValueChange }: {
  theme: Theme;
  label: string;
  hint: string;
  value: boolean;
  disabled?: boolean;
  onValueChange(value: boolean): void;
}) {
  const colors = theme.colors;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
      <View style={{ flex: 1, minWidth: 170, gap: 2 }}>
        <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>{label}</Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: 11.5, lineHeight: 16 }}>{hint}</Text>
      </View>
      <Switch
        accessibilityLabel={label}
        accessibilityRole="switch"
        accessibilityState={{ checked: value, disabled }}
        disabled={disabled}
        value={value}
        onValueChange={onValueChange}
        trackColor={{ false: colors.surface2, true: colors.accent }}
        thumbColor={colors.surface0}
        ios_backgroundColor={colors.surface2}
      />
    </View>
  );
}

function MetaRow({ theme, label, children }: { theme: Theme; label: string; children: ReactNode }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{label}</Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>{children}</View>
    </View>
  );
}

export function ActivityPanel({ host, workspaceId, theme, navigation, projectId, repository, repositoryId, share, canShare }: {
  host: { id: string };
  workspaceId: string;
  theme: PluginWorkspacePanelProps["theme"];
  navigation?: PluginWorkspacePanelProps["navigation"];
  projectId: string;
  repository: string;
  repositoryId: string;
  share: string | null;
  canShare: boolean;
}) {
  const openLink = useOpenCnbDetail();
  const cache = useQueryClient();
  const settings = useSettings(preferences);
  const run = useRpc(activity);
  const saveLink = useRpc(changeShareUrl);
  const checkAccount = useRpc(connection);
  const account = cache.getQueryData<{ username: string }>(["cnb", host.id, "connection"]);
  const [draft, setDraft] = useState(share ?? "");
  const [linkError, setLinkError] = useState<string>();
  const colors = theme.colors;
  useEffect(() => {
    setDraft(share ?? "");
  }, [share]);
  const config = settings.status === "ready" ? settings.values.automation[projectId] : undefined;
  const enabled = config?.repositoryId === repositoryId;
  const commentsEnabled = Boolean(enabled && config?.commentsSince && config?.commentsUsername);
  const backfillKey = ["cnb", host.id, "activity", projectId, repositoryId, enabled ? config?.since : null, config?.commentsSince];
  const status = useQuery({
    queryKey: backfillKey,
    queryFn: () => run({ workspaceId, repositoryId, action: "status" }),
    enabled: settings.status === "ready",
    refetchInterval: enabled ? 5_000 : false,
    retry: false,
  });
  const activityState = status.isSuccess ? status.data : undefined;
  const recentIds = activityState?.recent.map((entry) => entry.id).join(",");
  useEffect(() => {
    if (recentIds) {
      void cache.invalidateQueries({ queryKey: ["cnb", host.id, workspaceId, "detail"] });
    }
  }, [cache, host.id, workspaceId, recentIds]);

  const toggle = useMutation({
    async mutationFn(input: { setting: "sync" | "comments"; next: boolean }) {
      if (settings.status !== "ready") throw new Error("插件设置尚未就绪");
      const values = { ...settings.values.automation };
      const now = Date.now();
      if (input.setting === "sync") {
        if (input.next) values[projectId] = { repositoryId, since: now };
        else delete values[projectId];
      } else {
        if (!enabled) throw new Error("请先开启仓库动态同步");
        const username = input.next ? (await checkAccount({})).username : undefined;
        if (input.next && username !== account?.username) {
          await cache.invalidateQueries({ queryKey: ["cnb", host.id, "connection"] });
          throw new Error("CNB 账号已变化，请核对当前账号后重新授权");
        }
        values[projectId] = { ...config, commentsSince: input.next ? now : undefined, commentsUsername: username };
      }
      const saved = await settings.save({ ...settings.values, automation: values }, settings.revision);
      if (!saved) throw new Error("未保存同步设置，请刷新后重试");
    },
  });
  const updateLink = useMutation({
    mutationFn: (url: string | null) => saveLink({ workspaceId, repositoryId, url }),
    async onSuccess(result) {
      setDraft(result.url ?? "");
      await cache.invalidateQueries({ queryKey: ["cnb", host.id, workspaceId, "context"] });
    },
  });
  const sync = useMutation({
    mutationFn: (action: "sync" | "retry") => run({ workspaceId, repositoryId, action }),
    onSuccess: (result) => cache.setQueryData(backfillKey, result),
  });
  const current = sync.isPending ? "同步中" : enabled ? "已开启" : "已关闭";
  const actionError = toggle.error?.message ?? updateLink.error?.message ?? sync.error?.message;
  const readError = status.error?.message;
  const parsedLink = shareUrl.safeParse(draft.trim());
  const busy = toggle.isPending || settings.saving;
  const syncDisabled = busy || settings.status !== "ready";
  const uncertain = activityState?.comments.uncertain ?? 0;

  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Icon name="Activity" size={15} color={colors.foregroundMuted} />
          <Text style={{ color: colors.foreground, fontSize: 13.5, fontWeight: "600" }}>仓库动态</Text>
          <StatusPill theme={theme} label={current} tone={enabled ? "success" : "muted"} dot={enabled} />
        </View>
        <ActionButton
          theme={theme}
          small
          icon="RefreshCw"
          label={sync.isPending ? "同步中…" : "立即同步"}
          disabled={!enabled || sync.isPending}
          onPress={() => sync.mutate("sync")}
        />
      </View>

      <SectionCard theme={theme} padding={12}>
        <View style={{ gap: 12 }}>
          <ToggleRow
            theme={theme}
            label="自动同步"
            hint="Paseo 客户端与 daemon 连接期间约每分钟触发一次，重新连接后从上次进度补拉。"
            value={enabled}
            disabled={syncDisabled}
            onValueChange={(next) => toggle.mutate({ setting: "sync", next })}
          />
          <ToggleRow
            theme={theme}
            label="自动评论回链"
            hint={commentsEnabled
              ? config?.commentsUsername === account?.username
                ? `已授权 @${config?.commentsUsername} 发布已确认可访问的工作区链接。`
                : `原授权账号为 @${config?.commentsUsername}。如需改用当前账号，请关闭后重新授权。`
              : enabled && account
                ? `授权 @${account.username} 向此仓库发布已确认可访问的工作区链接。`
                : "请先开启自动同步。"}
            value={commentsEnabled}
            disabled={syncDisabled || !enabled || !account}
            onValueChange={(next) => toggle.mutate({ setting: "comments", next })}
          />

          <Divider theme={theme} />

          {canShare ? (
            <View style={{ gap: 8 }}>
              <FieldLabel
                theme={theme}
                label="工作区回链地址"
                hint="请先让团队成员用自己的账号核对链接可访问；链接中不得包含账号、查询参数或片段。"
              />
              <PullInput
                theme={theme}
                accessibilityLabel="工作区回链地址"
                placeholder="https://..."
                value={draft}
                maxLength={2048}
                autoCapitalize="none"
                autoCorrect={false}
                onChangeText={(value) => {
                  setLinkError(undefined);
                  setDraft(value);
                }}
                editable={!updateLink.isPending}
              />
              {draft.trim() && !parsedLink.success ? (
                <Text style={{ color: colors.statusWarning, fontSize: 11.5, lineHeight: 16 }}>
                  {parsedLink.error.issues[0]?.message ?? "请填写团队可访问的 HTTPS 链接"}
                </Text>
              ) : null}
              <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
                {parsedLink.success ? (
                  <ActionButton
                    theme={theme}
                    small
                    icon="ExternalLink"
                    label="打开链接检查"
                    onPress={() => {
                      setLinkError(undefined);
                      void openExternalUrl(parsedLink.data).catch((failure: unknown) => {
                        setLinkError(failure instanceof Error ? failure.message : String(failure));
                      });
                    }}
                  />
                ) : null}
                <ActionButton
                  theme={theme}
                  small
                  variant="primary"
                  icon="Check"
                  label={updateLink.isPending ? "保存中" : "确认可访问并保存"}
                  disabled={!parsedLink.success || updateLink.isPending || draft.trim() === share}
                  onPress={() => {
                    if (parsedLink.success) updateLink.mutate(parsedLink.data);
                  }}
                />
                {share ? (
                  <ActionButton
                    theme={theme}
                    small
                    variant="danger"
                    label="停用回链地址"
                    disabled={updateLink.isPending}
                    onPress={() => updateLink.mutate(null)}
                  />
                ) : null}
              </View>
              {share && draft.trim() === share ? (
                <Text selectable style={{ color: colors.foregroundMuted, fontSize: 11.5 }} numberOfLines={2}>
                  当前已保存：{share}
                </Text>
              ) : null}
              <PullError theme={theme} error={linkError} />
            </View>
          ) : (
            <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
              先为当前工作区关联一个 ISSUE，才能保存团队可访问的工作区回链地址。
            </Text>
          )}

          <Divider theme={theme} />

          {activityState ? (
            <View style={{ gap: 8 }}>
              <MetaRow theme={theme} label="上次同步">
                <Text style={{ color: colors.foreground, fontSize: 12 }}>
                  {activityState.lastSync ? new Date(activityState.lastSync).toLocaleString() : "尚未同步"}
                </Text>
              </MetaRow>
              <MetaRow theme={theme} label="回链状态">
                <StatusPill theme={theme} label={`待发送 ${activityState.comments.pending}`} tone="muted" />
                <StatusPill
                  theme={theme}
                  label={`待确认 ${activityState.comments.uncertain}`}
                  tone={activityState.comments.uncertain > 0 ? "warning" : "muted"}
                />
                <StatusPill theme={theme} label={`已发送 ${activityState.comments.sent}`} tone="success" />
              </MetaRow>
              {activityState.nextHour !== null ? (
                <MetaRow theme={theme} label="同步游标">
                  <Text style={{ color: colors.foregroundMuted, fontSize: 11.5, fontFamily: "monospace" }}>
                    {new Date(activityState.nextHour).toISOString()}
                  </Text>
                </MetaRow>
              ) : null}
            </View>
          ) : status.isFetching ? (
            <SpinnerText theme={theme} text="正在读取仓库动态…" />
          ) : null}
        </View>
      </SectionCard>

      {actionError ? <PullError theme={theme} error={actionError} /> : null}
      {readError ? <PullError theme={theme} error={readError} retry={() => { void status.refetch(); }} /> : null}
      {activityState?.error ? (
        <Notice
          theme={theme}
          tone="danger"
          title="最近一次同步失败"
          message={activityState.error}
          action={enabled ? (
            <ActionButton
              theme={theme}
              small
              icon="RefreshCw"
              label={sync.isPending ? "同步中" : "重试同步"}
              disabled={sync.isPending}
              onPress={() => sync.mutate("sync")}
            />
          ) : undefined}
        />
      ) : null}
      {uncertain > 0 ? (
        <Notice
          theme={theme}
          tone="warning"
          title={`有 ${uncertain} 条回链结果待确认`}
          message="插件会先按原发布账号和操作标记核对已有评论。只有原发布授权仍有效、距上次发送尝试至少一分钟且未查到评论时才重发；旧授权下的记录只做核对。"
          action={enabled ? (
            <ActionButton
              theme={theme}
              small
              icon="RefreshCw"
              label={sync.isPending ? "核对中" : "核对并重试"}
              disabled={sync.isPending}
              onPress={() => sync.mutate("retry")}
            />
          ) : undefined}
        />
      ) : null}

      <View style={{ gap: 6 }}>
        <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>最近动态</Text>
        {activityState && activityState.recent.length === 0 ? (
          <View style={{
            paddingHorizontal: 14,
            paddingVertical: 12,
            borderRadius: 9,
            borderWidth: 1,
            borderStyle: "dashed",
            borderColor: colors.border,
          }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>尚无收到的 ISSUE、PR 或提交动态。</Text>
          </View>
        ) : null}
        {activityState?.recent.map((item) => (
          <SectionCard key={item.id} theme={theme} padding={10}>
            <View style={{ gap: 5 }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Icon name="Activity" size={13} color={colors.foregroundMuted} />
                  <Text style={{ color: colors.foreground, fontSize: 12.5, fontWeight: "500" }}>
                    {eventLabels[item.type] ?? item.type}
                  </Text>
                </View>
                <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>{new Date(item.date).toLocaleString()}</Text>
              </View>
              {item.target ? (
                <ActionButton theme={theme} small icon={item.target.resource === "issues" ? "CircleDot" : "GitPullRequest"}
                  label={`打开 ${cnbLinkTitle({ repository, ...item.target })}`}
                  onPress={() => openLink({ repository, ...item.target! })} />
              ) : null}
              {item.workspaces.length === 0 ? (
                <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>未匹配工作区</Text>
              ) : (
                <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
                  {item.workspaces.map((workspace) => (
                    <ActionButton
                      key={workspace.id}
                      theme={theme}
                      small
                      icon="FolderGit2"
                      label={workspace.title}
                      trailingIcon={navigation ? "ChevronRight" : undefined}
                      disabled={!navigation}
                      onPress={() => navigation?.openWorkspace({ workspaceId: workspace.id })}
                    />
                  ))}
                </View>
              )}
            </View>
          </SectionCard>
        ))}
      </View>
    </View>
  );
}
