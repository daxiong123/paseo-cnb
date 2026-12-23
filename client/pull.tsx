import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { openExternalUrl, useComposers, useRpc, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { copyText, Icon, Markdown, SettingsSelect } from "@getpaseo/plugin/client/ui";
import { failed, openPullWorktree, pullChecks, pullDraft, pullFeedback, pullOverview, pullStages, requestNpc } from "../shared/pulls";
import { localizeState, tintColor } from "./inbox-helpers";
import { ActionButton, monoFont, PullError, PullInput, SectionCard, SegmentedTabs, StatusPill, type Theme } from "./pull-ui";
import { PullReview } from "./pull-review";

type Target = RpcInput<typeof pullOverview>;
type Snapshot = RpcInput<typeof pullChecks>;
type Pull = RpcOutput<typeof pullOverview>;
type Draft = RpcOutput<typeof pullDraft>;
type DraftInput = RpcInput<typeof pullDraft>;
type PageProps = { theme: Theme; snapshot: Snapshot; queryKey: readonly unknown[]; prepare(input: DraftInput): void };

const tabs = [
  { value: "checks", label: "检查" },
  { value: "feedback", label: "反馈" },
  { value: "files", label: "文件与评审" },
  { value: "actions", label: "操作" },
] as const;

const blockers: Record<string, string> = {
  no_merge_base: "找不到共同基准",
  internal_error: "CNB 检查发生内部错误",
  code_conflict: "存在代码冲突",
  status_check: "等待通过状态检查",
  waiting_review: "等待所需的评审",
};

const mergeableLabels: Record<string, string> = {
  mergeable: "可合并",
  checking: "检查合并性中",
  merging: "合并中",
  merged: "已合并",
  conflict: "存在冲突",
  "no-merge-base": "无共同基准",
};

const reviewStateLabels: Record<string, { label: string; tone: "success" | "danger" | "muted" }> = {
  approved: { label: "已批准", tone: "success" },
  approve: { label: "已批准", tone: "success" },
  changes_requested: { label: "请求修改", tone: "danger" },
  request_changes: { label: "请求修改", tone: "danger" },
  commented: { label: "评论", tone: "muted" },
  comment: { label: "评论", tone: "muted" },
};

function checkStateTone(state: string): "success" | "danger" | "warning" | "muted" {
  const s = state.toLowerCase();
  if (s === "success" || s === "passed") return "success";
  if (failed(s)) return "danger";
  if (s === "pending" || s === "running") return "warning";
  return "muted";
}

function localizeCheckState(state: string): string {
  const s = state.toLowerCase();
  if (!s) return "暂无";
  if (s === "success" || s === "passed") return "通过";
  if (s === "pending" || s === "running") return "进行中";
  if (s === "failure" || s === "failed" || s === "error") return "失败";
  if (s === "skipped") return "已跳过";
  if (s === "timed_out") return "超时";
  return state;
}

export function PullDetail({ target, host, theme, navigation }: PluginSurfaceProps & { target: Target }) {
  const [tab, setTab] = useState<Tab>("checks");
  const get = useRpc(pullOverview);
  const cache = useQueryClient();
  const key = ["cnb", host.id, target.workspaceId, "pull", target.repository, target.number] as const;
  const query = useQuery({
    queryKey: key,
    queryFn: () => get(target),
    retry: false,
    refetchInterval: (query) => query.state.data?.state === "open" ? 30_000 : false,
  });
  const pr = query.data;
  async function refresh() {
    await cache.invalidateQueries({ queryKey: key });
    await cache.invalidateQueries({ queryKey: ["cnb", host.id, target.workspaceId, "current-pull"] });
  }
  return (
    <View style={{ gap: 12 }}>
      {!pr && (
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
            {query.isFetching ? `正在读取 PR #${target.number}…` : `CNB PR #${target.number}`}
          </Text>
          <ActionButton
            theme={theme}
            icon="RefreshCw"
            label={query.isFetching ? "读取中" : "刷新"}
            disabled={query.isFetching}
            onPress={() => { void cache.invalidateQueries({ queryKey: key }); }}
          />
        </View>
      )}
      <PullError theme={theme} error={query.error?.message} retry={() => { void query.refetch(); }} />
      {pr && (
        <>
          {query.isSuccess && (
            <PullRevision
              key={`${pr.head.sha}:${pr.base.sha}`}
              pr={pr}
              target={target}
              theme={theme}
              navigation={navigation}
              queryKey={key}
              refresh={refresh}
              fetching={query.isFetching}
              onRefresh={() => { void cache.invalidateQueries({ queryKey: key }); }}
              tab={tab}
              setTab={setTab}
            />
          )}
          <PullReview
            key={JSON.stringify(key)}
            snapshot={{ ...target, head: pr.head.sha, base: pr.base.sha }}
            queryKey={[...key, pr.head.sha, pr.base.sha]}
            theme={theme}
            isOpen={pr.state === "open"}
            visible={tab === "files" && query.isSuccess}
            refresh={refresh}
          />
        </>
      )}
    </View>
  );
}

type Tab = (typeof tabs)[number]["value"];

function PullRevision({ pr, target, theme, navigation, queryKey, refresh, fetching, onRefresh, tab, setTab }: {
  pr: Pull;
  target: Target;
  theme: Theme;
  navigation: PluginSurfaceProps["navigation"];
  queryKey: readonly unknown[];
  refresh(): Promise<void>;
  fetching: boolean;
  onRefresh(): void;
  tab: Tab;
  setTab(tab: Tab): void;
}) {
  const [externalError, setExternalError] = useState("");
  const getDraft = useRpc(pullDraft);
  const draft = useMutation({ mutationFn: getDraft });
  const snapshot = { ...target, head: pr.head.sha, base: pr.base.sha };
  const props = { snapshot, theme, queryKey: [...queryKey, pr.head.sha, pr.base.sha], prepare: draft.mutate };
  const colors = theme.colors;
  const blocked = pr.blockedOn && (blockers[pr.blockedOn] ?? pr.blockedOn);
  const stateTone = pr.state === "open" ? "success" : pr.state === "merged" ? "accent" : "muted";
  const branchLabel = pr.head.path === pr.base.path
    ? `${pr.head.branch} → ${pr.base.branch}`
    : `${pr.head.path}:${pr.head.branch} → ${pr.base.branch}`;
  const linkedWorkspaces = pr.workspaces.filter((workspace) => workspace.id !== target.workspaceId);

  return (
    <View style={{ gap: 12 }}>
      {/* PR Overview Header Card */}
      <SectionCard theme={theme} padding={14}>
        <View style={{ gap: 10 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <Icon
                name="GitPullRequest"
                size={15}
                color={pr.draft ? colors.foregroundMuted : pr.state === "open" ? colors.statusSuccess : colors.accent}
              />
              <Text style={{ color: colors.foregroundMuted, fontSize: 12.5, fontFamily: monoFont }}>
                #{pr.number}
              </Text>
              <StatusPill theme={theme} label={localizeState(pr.state)} tone={stateTone} dot />
              {pr.draft && <StatusPill theme={theme} label="草稿" tone="muted" />}
              {pr.state === "open" && !blocked && pr.mergeableState ? (
                <StatusPill
                  theme={theme}
                  label={mergeableLabels[pr.mergeableState] ?? pr.mergeableState}
                  tone={pr.mergeableState === "mergeable" ? "success" : pr.mergeableState === "conflict" ? "danger" : "muted"}
                />
              ) : null}
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <ActionButton
                theme={theme}
                label="CNB"
                trailingIcon="ExternalLink"
                onPress={() => {
                  setExternalError("");
                  void openExternalUrl(pr.url).catch((error: unknown) => setExternalError(
                    error instanceof Error ? error.message : String(error),
                  ));
                }}
              />
              <ActionButton
                theme={theme}
                icon="RefreshCw"
                label={fetching ? "读取中" : "刷新"}
                disabled={fetching}
                onPress={onRefresh}
              />
            </View>
          </View>

          <Text accessibilityRole="header" style={{ color: colors.foreground, fontWeight: "600", fontSize: 16.5, lineHeight: 23 }}>
            {pr.title}
          </Text>

          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
            <View style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 5,
              paddingHorizontal: 8,
              paddingVertical: 3,
              borderRadius: 6,
              backgroundColor: colors.surface1,
              borderWidth: 1,
              borderColor: colors.border,
              maxWidth: "100%",
            }}>
              <Icon name="GitBranch" size={12} color={colors.foregroundMuted} />
              <Text selectable numberOfLines={1} style={{ color: colors.foreground, fontSize: 12, fontFamily: monoFont, flexShrink: 1 }}>
                {branchLabel}
              </Text>
            </View>
            <View style={{
              paddingHorizontal: 7,
              paddingVertical: 3,
              borderRadius: 6,
              backgroundColor: colors.surface1,
              borderWidth: 1,
              borderColor: colors.border,
            }}>
              <Text selectable style={{ color: colors.foregroundMuted, fontSize: 11.5, fontFamily: monoFont }}>
                {pr.head.sha.slice(0, 8)}
              </Text>
            </View>
          </View>

          {pr.state === "open" && blocked ? (
            <View style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 7,
              paddingHorizontal: 10,
              paddingVertical: 8,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: tintColor(colors.statusWarning, 0.3) ?? colors.statusWarning,
              backgroundColor: tintColor(colors.statusWarning, 0.09) ?? colors.surface1,
            }}>
              <Icon name="AlertTriangle" size={14} color={colors.statusWarning} />
              <Text style={{ color: colors.foreground, fontSize: 12.5, flex: 1 }}>
                合并受阻 · {blocked}
              </Text>
            </View>
          ) : null}

          {pr.body.trim() ? (
            <View style={{
              paddingHorizontal: 12,
              paddingVertical: 10,
              borderRadius: 8,
              backgroundColor: colors.surface1,
              borderWidth: 1,
              borderColor: colors.border,
            }}>
              <Markdown>{pr.body}</Markdown>
            </View>
          ) : null}

          {linkedWorkspaces.length > 0 && (
            <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
              {linkedWorkspaces.map(({ id, title }) => (
                <Pressable
                  key={id}
                  accessibilityRole="button"
                  accessibilityLabel={`打开关联工作区 ${title}`}
                  disabled={!navigation}
                  onPress={() => navigation?.openWorkspace({ workspaceId: id })}
                  style={({ pressed }) => ({
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 5,
                    paddingHorizontal: 9,
                    paddingVertical: 5,
                    borderRadius: 7,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: pressed ? colors.surface2 : colors.surface1,
                    opacity: !navigation ? 0.5 : 1,
                  })}
                >
                  <Icon name="FolderGit2" size={13} color={colors.foregroundMuted} />
                  <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 12, maxWidth: 220 }}>{title}</Text>
                  <Icon name="ChevronRight" size={12} color={colors.foregroundMuted} />
                </Pressable>
              ))}
            </View>
          )}
        </View>
      </SectionCard>

      <PullError theme={theme} error={externalError} />

      {/* Segmented PR Section Tabs */}
      <SegmentedTabs
        theme={theme}
        value={tab}
        options={tabs}
        onChange={(next) => { setTab(next); draft.reset(); }}
      />

      {tab === "checks" && <Checks {...props} />}
      {tab === "feedback" && <Feedback {...props} />}
      {tab === "actions" && (
        <PullActions
          snapshot={snapshot}
          pr={pr}
          theme={theme}
          navigation={navigation}
          refresh={refresh}
          showFeedback={() => setTab("feedback")}
        />
      )}

      {draft.isPending && (
        <View style={{
          paddingHorizontal: 12,
          paddingVertical: 10,
          borderRadius: 8,
          backgroundColor: colors.surface1,
          borderWidth: 1,
          borderColor: colors.border,
        }}>
          <Text accessibilityLiveRegion="polite" style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>
            正在准备 Agent 草稿…
          </Text>
        </View>
      )}
      <PullError theme={theme} error={draft.error?.message} />
      {draft.data && <DraftPreview key={draft.submittedAt} theme={theme} draft={draft.data} onDone={draft.reset} />}
    </View>
  );
}

function Checks({ theme, snapshot, queryKey, prepare }: PageProps) {
  const read = useRpc(pullChecks);
  const getStages = useRpc(pullStages);
  const [build, setBuild] = useState("");
  const query = useQuery({
    queryKey: [...queryKey, "checks"],
    queryFn: () => read(snapshot),
    retry: false,
    refetchInterval: 35_000,
  });
  const stages = useQuery({
    queryKey: [...queryKey, "stages", build],
    queryFn: () => getStages({ ...snapshot, build }),
    enabled: Boolean(build),
    retry: false,
  });
  const colors = theme.colors;
  return (
    <View style={{ gap: 10 }}>
      {query.isFetching && !query.data && (
        <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>正在读取提交检查…</Text>
      )}
      <PullError theme={theme} error={query.error?.message} retry={() => { void query.refetch(); }} />
      {query.isSuccess && (
        <>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>提交检查</Text>
              <StatusPill
                theme={theme}
                label={localizeCheckState(query.data.state)}
                tone={checkStateTone(query.data.state)}
                dot
              />
            </View>
            <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>
              {query.data.checks.length} 项
            </Text>
          </View>

          {!query.data.checks.length ? (
            <View style={{
              paddingHorizontal: 14,
              paddingVertical: 12,
              borderRadius: 9,
              borderWidth: 1,
              borderStyle: "dashed",
              borderColor: colors.border,
            }}>
              <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>CNB 尚未上报检查。</Text>
            </View>
          ) : (
            <SectionCard theme={theme}>
              {query.data.checks.map((check, index) => {
                const isFailed = failed(check.state);
                const tone = checkStateTone(check.state);
                const iconName = tone === "success" ? "CheckCircle2" : tone === "danger" ? "XCircle" : "Clock";
                const iconColor = tone === "success"
                  ? colors.statusSuccess
                  : tone === "danger"
                    ? colors.statusDanger
                    : tone === "warning"
                      ? colors.statusWarning
                      : colors.foregroundMuted;
                return (
                  <View
                    key={index}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      paddingHorizontal: 13,
                      paddingVertical: 10,
                      borderTopWidth: index === 0 ? 0 : 1,
                      borderTopColor: colors.border,
                    }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8, flex: 1, minWidth: 0 }}>
                      <View style={{ marginTop: 2 }}>
                        <Icon name={iconName} size={14} color={iconColor} />
                      </View>
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "500" }}>
                          {check.name}
                        </Text>
                        <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                          {localizeCheckState(check.state)}{check.description ? ` · ${check.description}` : ""}
                        </Text>
                      </View>
                    </View>
                    {isFailed && (
                      <ActionButton
                        theme={theme}
                        label="准备修复草稿"
                        icon="Sparkles"
                        onPress={() => prepare({ ...snapshot, kind: "check", index, name: check.name })}
                      />
                    )}
                  </View>
                );
              })}
            </SectionCard>
          )}

          <PullError theme={theme} error={query.data.buildError} retry={() => { void query.refetch(); }} />

          {query.data.builds.length > 0 && (
            <SectionCard theme={theme}>
              <SettingsSelect
                label="失败构建"
                value={build}
                onValueChange={setBuild}
                options={[
                  { label: "选择失败构建查看阶段", value: "" },
                  ...query.data.builds.map((item) => ({
                    value: item.id,
                    label: `${item.title} · ${item.event} · ${item.id}`,
                  })),
                ]}
              />
            </SectionCard>
          )}
          {query.data.moreBuilds && (
            <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
              此处显示最近 20 个失败构建，完整历史可在 CNB 查看。
            </Text>
          )}
        </>
      )}

      {build && stages.isFetching && (
        <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>正在读取失败阶段…</Text>
      )}
      <PullError theme={theme} error={stages.error?.message} retry={() => { void stages.refetch(); }} />
      {stages.isSuccess && stages.data.length === 0 && (
        <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>CNB 未返回可查看的失败阶段。</Text>
      )}
      {stages.isSuccess && stages.data.length > 0 && (
        <SectionCard theme={theme}>
          {stages.data.map((stage, index) => (
            <View
              key={`${stage.pipeline}:${stage.id}`}
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                paddingHorizontal: 13,
                paddingVertical: 10,
                borderTopWidth: index === 0 ? 0 : 1,
                borderTopColor: colors.border,
              }}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "500" }}>{stage.name}</Text>
                <Text style={{ color: colors.statusDanger, fontSize: 12 }}>{localizeCheckState(stage.state)}</Text>
              </View>
              <ActionButton
                theme={theme}
                label="带上日志准备草稿"
                icon="FileText"
                onPress={() => prepare({ ...snapshot, kind: "stage", build, pipeline: stage.pipeline, stage: stage.id })}
              />
            </View>
          ))}
        </SectionCard>
      )}
    </View>
  );
}

function Feedback({ theme, snapshot, queryKey, prepare }: PageProps) {
  const read = useRpc(pullFeedback);
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: [...queryKey, "feedback", page],
    queryFn: () => read({ ...snapshot, page }),
    retry: false,
  });
  const colors = theme.colors;
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>
          评审与评论 · 第 {page} 页
        </Text>
        <ActionButton
          theme={theme}
          icon="RefreshCw"
          label={query.isFetching ? "读取中" : "刷新"}
          disabled={query.isFetching}
          onPress={() => { void query.refetch(); }}
        />
      </View>

      <PullError theme={theme} error={query.error?.message} retry={() => { void query.refetch(); }} />
      {query.isFetching && !query.data && (
        <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>正在读取评审和评论…</Text>
      )}
      {query.isSuccess && query.data.items.length === 0 && (
        <View style={{
          paddingHorizontal: 14,
          paddingVertical: 12,
          borderRadius: 9,
          borderWidth: 1,
          borderStyle: "dashed",
          borderColor: colors.border,
        }}>
          <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>此页暂无评审或评论。</Text>
        </View>
      )}
      {query.isSuccess && query.data.items.map((item) => {
        const initial = Array.from(item.author)[0]?.toUpperCase() ?? "?";
        const stateInfo = item.state ? reviewStateLabels[item.state.toLowerCase()] : undefined;
        return (
          <SectionCard key={item.id} theme={theme} padding={12}>
            <View style={{ gap: 8 }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <View style={{
                    width: 20,
                    height: 20,
                    borderRadius: 10,
                    backgroundColor: colors.surface2,
                    borderWidth: 1,
                    borderColor: colors.border,
                    alignItems: "center",
                    justifyContent: "center",
                  }}>
                    <Text style={{ color: colors.foregroundMuted, fontSize: 10, fontWeight: "600" }}>{initial}</Text>
                  </View>
                  <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>{item.author}</Text>
                  {item.state && (
                    <StatusPill
                      theme={theme}
                      label={stateInfo?.label ?? item.state}
                      tone={stateInfo?.tone ?? "muted"}
                    />
                  )}
                </View>
                {item.body.trim() ? (
                  <ActionButton
                    theme={theme}
                    label="准备 Agent 草稿"
                    icon="Sparkles"
                    onPress={() => prepare({ ...snapshot, kind: "feedback", page, id: item.id })}
                  />
                ) : null}
              </View>

              {item.path && (
                <View style={{
                  alignSelf: "flex-start",
                  paddingHorizontal: 7,
                  paddingVertical: 2,
                  borderRadius: 5,
                  backgroundColor: colors.surface1,
                  borderWidth: 1,
                  borderColor: colors.border,
                }}>
                  <Text selectable style={{ color: colors.foregroundMuted, fontSize: 11.5, fontFamily: monoFont }}>
                    {item.path}{item.line ? `:${item.line}` : ""}{item.commit ? ` · ${item.commit.slice(0, 8)}` : ""}
                  </Text>
                </View>
              )}

              {item.body.trim() ? (
                <View style={{
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  borderRadius: 8,
                  backgroundColor: colors.surface1,
                  borderWidth: 1,
                  borderColor: colors.border,
                }}>
                  <Markdown>{item.body}</Markdown>
                </View>
              ) : null}

              {item.npc.length > 0 && (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  {item.npc.map(({ name, state }, index) => (
                    <StatusPill
                      key={index}
                      theme={theme}
                      label={`${name} · ${localizeCheckState(state)}`}
                      tone={checkStateTone(state)}
                      dot
                    />
                  ))}
                </View>
              )}
            </View>
          </SectionCard>
        );
      })}

      {(page > 1 || query.data?.more) && (
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 6 }}>
          <ActionButton
            theme={theme}
            icon="ChevronLeft"
            label="上一页"
            disabled={page <= 1}
            onPress={() => setPage((value) => Math.max(1, value - 1))}
          />
          <ActionButton
            theme={theme}
            label="下一页"
            trailingIcon="ChevronRight"
            disabled={!query.data?.more}
            onPress={() => setPage((value) => value + 1)}
          />
        </View>
      )}
    </View>
  );
}

function DraftPreview({ draft, theme, onDone }: { draft: Draft; theme: Theme; onDone(): void }) {
  const [text, setText] = useState(draft.text);
  const [agentId, setAgentId] = useState(
    draft.agents.find((agent) => agent.preferred)?.id ?? (draft.agents.length === 1 ? draft.agents[0].id : ""),
  );
  const [composer] = useComposers({ agentId });
  const insert = useMutation({
    async mutationFn() {
      if (!composer) throw new Error("所选 Agent 输入框不可用，请打开 Agent 后重试");
      await composer.focus();
      composer.setPrompt(composer.prompt ? `${composer.prompt}\n\n${text}` : text);
    },
    onSuccess: onDone,
  });
  const copy = useMutation({ mutationFn: () => copyText(text) });
  const colors = theme.colors;

  return (
    <SectionCard theme={theme} padding={14}>
      <View style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Icon name="Sparkles" size={14} color={colors.accent} />
            <Text accessibilityRole="header" style={{ color: colors.foreground, fontWeight: "600", fontSize: 13.5 }}>
              Agent 草稿预览
            </Text>
          </View>
          <ActionButton theme={theme} icon="X" label="关闭" onPress={onDone} />
        </View>
        <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
          核对日志与外部资料后，可将草稿追加到选定 Agent 的输入框（发送由你决定）。
        </Text>
        <PullInput
          theme={theme}
          accessibilityLabel="Agent 草稿"
          multiline
          value={text}
          onChangeText={setText}
          style={{ minHeight: 140, maxHeight: 280, fontFamily: monoFont, fontSize: 12 }}
        />
        {draft.agents.length > 0 ? (
          <View style={{ borderRadius: 8, borderWidth: 1, borderColor: colors.border, overflow: "hidden" }}>
            <SettingsSelect
              label="目标 Agent"
              value={agentId}
              onValueChange={setAgentId}
              options={[
                { label: "选择 Agent", value: "" },
                ...draft.agents.map((agent) => ({
                  value: agent.id,
                  label: agent.preferred ? `${agent.title} · 原 ISSUE Agent` : agent.title,
                })),
              ]}
            />
          </View>
        ) : (
          <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
            此 PR 暂无可用的关联 Agent，可以直接复制草稿。
          </Text>
        )}
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          {draft.agents.length > 0 && (
            <ActionButton
              theme={theme}
              variant="primary"
              icon="Send"
              label={insert.isPending ? "写入中" : "追加到 Agent 输入框"}
              disabled={!agentId || !text.trim() || insert.isPending}
              onPress={() => insert.mutate()}
            />
          )}
          <ActionButton
            theme={theme}
            icon="Copy"
            label={copy.isSuccess ? "已复制" : "复制草稿"}
            disabled={!text.trim() || copy.isPending}
            onPress={() => copy.mutate()}
          />
        </View>
        <PullError theme={theme} error={insert.error?.message ?? copy.error?.message} />
      </View>
    </SectionCard>
  );
}

function PullActions({ snapshot, pr, theme, navigation, refresh, showFeedback }: {
  snapshot: Snapshot;
  pr: Pull;
  theme: Theme;
  navigation: PluginSurfaceProps["navigation"];
  refresh(): Promise<void>;
  showFeedback(): void;
}) {
  const createWorktree = useRpc(openPullWorktree);
  const askNpc = useRpc(requestNpc);
  const [confirmNpc, setConfirmNpc] = useState(false);
  const worktree = useMutation({ mutationFn: () => createWorktree(snapshot) });
  const npc = useMutation({
    mutationFn: () => askNpc(snapshot),
    onSuccess: () => { setConfirmNpc(false); return refresh(); },
  });
  const sameRepo = pr.head.path === pr.base.path;
  const open = pr.state === "open";
  const colors = theme.colors;
  const busy = worktree.isPending || npc.isPending;

  return (
    <View style={{ gap: 10 }}>
      <SectionCard theme={theme} padding={13}>
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
            <View style={{ flex: 1, minWidth: 160, gap: 2 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Icon name="GitFork" size={14} color={colors.foregroundMuted} />
                <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>独立评审工作区</Text>
              </View>
              <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                {sameRepo
                  ? `检出固定提交 ${pr.head.sha.slice(0, 12)} 并设置比较基准`
                  : "Fork PR 可在「文件与评审」页直接评审；独立 worktree 当前仅支持同仓库 PR。"}
              </Text>
            </View>
            {sameRepo && (
              <ActionButton
                theme={theme}
                variant="primary"
                icon="FolderPlus"
                label={worktree.isPending ? "创建中" : "创建或复用"}
                disabled={busy}
                onPress={() => worktree.mutate()}
              />
            )}
          </View>
          {worktree.data && (
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, paddingTop: 4 }}>
              <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 12, flex: 1 }}>
                {worktree.data.title}
              </Text>
              <ActionButton
                theme={theme}
                label="打开评审工作区"
                trailingIcon="ChevronRight"
                disabled={!navigation}
                onPress={() => { if (worktree.data) navigation?.openWorkspace({ workspaceId: worktree.data.id }); }}
              />
            </View>
          )}
        </View>
      </SectionCard>
      <PullError theme={theme} error={worktree.error?.message} />

      {open && (
        <SectionCard theme={theme} padding={13}>
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
              <View style={{ flex: 1, minWidth: 160, gap: 2 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Icon name="Bot" size={14} color={colors.foregroundMuted} />
                  <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>CodeBuddy NPC 评审</Text>
                </View>
                <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                  在此 PR 发布 @CodeBuddy 评论请求针对当前提交的代码审查
                </Text>
              </View>
              <ActionButton
                theme={theme}
                label={confirmNpc ? "取消" : "请求 NPC 评审"}
                disabled={busy}
                onPress={() => setConfirmNpc(!confirmNpc)}
              />
            </View>
            {confirmNpc && (
              <View style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                padding: 10,
                borderRadius: 8,
                backgroundColor: colors.surface1,
                borderWidth: 1,
                borderColor: colors.border,
                flexWrap: "wrap",
              }}>
                <Text style={{ color: colors.foreground, fontSize: 12.5, flex: 1 }}>
                  确认以当前 CNB 账号发布 @CodeBuddy 评论？
                </Text>
                <ActionButton
                  theme={theme}
                  variant="primary"
                  label={npc.isPending ? "提交中" : "确认请求"}
                  disabled={busy}
                  onPress={() => npc.mutate()}
                />
              </View>
            )}
            {npc.data && (
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <StatusPill theme={theme} label="已提交 NPC 评审请求" tone="success" dot />
                <ActionButton theme={theme} label="查看反馈" trailingIcon="ChevronRight" onPress={showFeedback} />
              </View>
            )}
          </View>
        </SectionCard>
      )}
      <PullError theme={theme} error={npc.error?.message} />
    </View>
  );
}
