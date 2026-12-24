import { CnbMarkdown } from "./cnb-links";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { useComposers, useRpc, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { copyText, Icon, Modal, SettingsSelect } from "@getpaseo/plugin/client/ui";
import { newRequestId } from "../shared/cnb";
import {
  failed, openPullWorktree, pullBuilds, pullChecks, pullComment, pullDraft, pullFeedback, pullOverview, pullStages, requestNpc,
} from "../shared/pulls";
import { canRetainPages, localizeState, tintColor } from "./inbox-helpers";
import {
  ActionButton, Avatar, BranchChip, DetailHeading, FieldLabel, IconButton, LabelTag, monoFont, Notice, PullError, PullInput, SectionCard,
  SegmentedTabs, SpinnerText, StatusPill, type Theme,
} from "./pull-ui";
import { usePageRequest } from "./settings";
import { PullReview, type ReviewDraft } from "./pull-review";

type Target = RpcInput<typeof pullOverview>;
type Snapshot = RpcInput<typeof pullChecks>;
type Pull = RpcOutput<typeof pullOverview>;
type Draft = RpcOutput<typeof pullDraft>;
type DraftInput = RpcInput<typeof pullDraft>;
type PageProps = {
  theme: Theme;
  snapshot: Snapshot;
  queryKey: readonly unknown[];
  prepare(input: DraftInput): void;
  resetDraft(): void;
};

const tabs = [
  { value: "overview", label: "概览", icon: "Info" },
  { value: "files", label: "文件与评审", icon: "FileText" },
  { value: "checks", label: "检查", icon: "CheckCircle2" },
  { value: "feedback", label: "反馈", icon: "MessageSquare" },
  { value: "actions", label: "操作", icon: "Settings" },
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

const reviewStateLabels: Record<string, { label: string; tone: "success" | "danger" | "warning" | "muted" }> = {
  approved: { label: "已批准", tone: "success" },
  approve: { label: "已批准", tone: "success" },
  changes_requested: { label: "请求修改", tone: "danger" },
  request_changes: { label: "请求修改", tone: "danger" },
  commented: { label: "评论", tone: "muted" },
  comment: { label: "评论", tone: "muted" },
  pending: { label: "待评审", tone: "warning" },
  dismissed: { label: "已忽略", tone: "muted" },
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
  if (s === "unknown") return "未知";
  if (s === "success" || s === "passed") return "通过";
  if (s === "pending" || s === "running") return "进行中";
  if (s === "failure" || s === "failed" || s === "error") return "失败";
  if (s === "skipped") return "已跳过";
  if (s === "timed_out") return "超时";
  return state;
}

export function useReviewDrafts() {
  const [drafts, setDrafts] = useState<Record<string, ReviewDraft>>({});
  function onDraftChange(key: string, draft: ReviewDraft | null) {
    setDrafts((current) => {
      const next = { ...current };
      if (draft) next[key] = draft;
      else delete next[key];
      return next;
    });
  }
  return { drafts, onDraftChange };
}

export function PullDetail({ target: destination, host, theme, navigation, layout, drafts, onDraftChange }: PluginSurfaceProps & {
  target: Target & { projectId: string; repositoryId: string };
} & ReturnType<typeof useReviewDrafts>) {
  const { username, request } = usePageRequest();
  const target = { ...destination, username };
  const [tab, setTab] = useState<Tab>("overview");
  const get = useRpc(pullOverview);
  const cache = useQueryClient();
  const key = ["cnb", host.id, "pull", target.projectId, target.repositoryId, target.number, target.workspaceId ?? "", username] as const;
  const draftKey = JSON.stringify(key);
  const query = useQuery({
    queryKey: key,
    queryFn: () => request(() => get(target)),
    retry: false,
    refetchInterval: (query) => query.state.data?.state === "open" ? 30_000 : false,
  });
  const pr = query.isSuccess ? query.data : undefined;
  async function refresh() {
    await cache.invalidateQueries({ queryKey: key });
    if (target.workspaceId) {
      await cache.invalidateQueries({ queryKey: ["cnb", host.id, target.workspaceId, "current-pull"] });
    }
    await cache.invalidateQueries({ queryKey: ["cnb", host.id, "inbox"] });
  }
  const colors = theme.colors;
  return (
    <View style={{ gap: 12 }}>
      {!pr ? (
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <SpinnerText theme={theme} text={query.isFetching ? `正在读取 PR #${target.number}…` : `CNB PR #${target.number}`} />
          <ActionButton
            theme={theme}
            small
            icon="RefreshCw"
            label={query.isFetching ? "读取中" : "刷新"}
            disabled={query.isFetching}
            onPress={() => { void query.refetch(); }}
          />
        </View>
      ) : null}
      <PullError theme={theme} error={query.error?.message} retry={() => { void query.refetch(); }} />
      {pr ? (
        <>
          <PullRevision
            key={JSON.stringify([...key, pr.head.sha, pr.base.sha])}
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
          <PullReview
            key={draftKey}
            snapshot={{ ...target, head: pr.head.sha, base: pr.base.sha }}
            queryKey={[...key, pr.head.sha, pr.base.sha]}
            theme={theme}
            isOpen={pr.state === "open"}
            visible={tab === "files" && query.isSuccess}
            compact={layout.compact}
            refresh={refresh}
            draft={drafts[draftKey]}
            onDraftChange={(draft) => onDraftChange(draftKey, draft)}
          />
        </>
      ) : null}
      {pr && query.isFetching ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Icon name="RefreshCw" size={12} color={colors.foregroundMuted} />
          <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>正在刷新 PR 详情…</Text>
        </View>
      ) : null}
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
  const getDraft = useRpc(pullDraft);
  const draft = useMutation({ mutationFn: getDraft });
  const snapshot = { ...target, head: pr.head.sha, base: pr.base.sha };
  const props = {
    snapshot, theme, queryKey: [...queryKey, pr.head.sha, pr.base.sha],
    prepare: draft.mutate, resetDraft: draft.reset,
  };
  const colors = theme.colors;
  const blocked = pr.blockedOn && (blockers[pr.blockedOn] ?? pr.blockedOn);
  const stateTone = pr.state === "open" ? "success" : pr.state === "merged" ? "accent" : "muted";
  const branchLabel = pr.head.path === pr.base.path
    ? `${pr.head.branch} → ${pr.base.branch}`
    : `${pr.head.path}:${pr.head.branch} → ${pr.base.branch}`;
  const linkedWorkspaces = pr.workspaces.filter((workspace) => workspace.id !== target.workspaceId);
  const [commentDraft, setCommentDraft] = useState<PullCommentDraft>({ body: "" });
  const draftOpen = draft.isPending || draft.isError || draft.isSuccess;
  function retryDraft() {
    const input = draft.variables;
    if (input) draft.mutate(input);
  }

  return (
    <View style={{ gap: 12 }}>
      <SectionCard theme={theme} padding={14}>
        <View style={{ gap: 10 }}>
          <DetailHeading theme={theme} item={pr}>
            <IconButton theme={theme} icon="RefreshCw" label={fetching ? "读取中" : "刷新"}
              disabled={fetching} onPress={onRefresh} />
          </DetailHeading>
          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
            <StatusPill theme={theme} label={localizeState(pr.state)} tone={stateTone} dot />
            {pr.draft ? <StatusPill theme={theme} label="草稿" tone="muted" /> : null}
            <BranchChip theme={theme} label={branchLabel} maxWidth={280} />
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
        </View>
      </SectionCard>

      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <SegmentedTabs theme={theme} value={tab} options={tabs} onChange={(next) => { setTab(next); draft.reset(); }} />
      </View>

      {tab === "overview" ? (
        <Overview
          pr={pr}
          theme={theme}
          navigation={navigation}
          blocked={blocked}
          linkedWorkspaces={linkedWorkspaces}
        />
      ) : null}
      {tab === "checks" ? <Checks {...props} draftInput={draft.variables} /> : null}
      {tab === "feedback" ? (
        <Feedback
          {...props}
          open={pr.state === "open"}
          comment={commentDraft}
          onCommentChange={setCommentDraft}
        />
      ) : null}
      {tab === "actions" ? (
        <PullActions
          snapshot={snapshot}
          pr={pr}
          theme={theme}
          navigation={navigation}
          refresh={refresh}
          showFeedback={() => setTab("feedback")}
        />
      ) : null}

      <Modal
        title="Agent 草稿预览"
        open={draftOpen}
        onOpenChange={(open) => {
          if (!open) draft.reset();
        }}
      >
        <Modal.Content scrollable contentContainerStyle={{ gap: 10 }}>
          {draft.isPending ? (
            <>
              <SpinnerText theme={theme} text="正在准备 Agent 草稿…" />
              <ActionButton theme={theme} small subtle label="返回原页" onPress={draft.reset} />
            </>
          ) : null}
          {draft.isError ? (
            <View style={{ gap: 10 }}>
              <PullError theme={theme} error={draft.error?.message} retry={draft.variables ? retryDraft : undefined} />
              <ActionButton theme={theme} small subtle label="返回原页" onPress={() => draft.reset()} />
            </View>
          ) : null}
          {draft.isSuccess && draft.data ? (
            <DraftPreview key={draft.submittedAt} theme={theme} draft={draft.data} onDone={draft.reset} />
          ) : null}
        </Modal.Content>
      </Modal>
    </View>
  );
}

function Overview({ pr, theme, navigation, blocked, linkedWorkspaces }: {
  pr: Pull;
  theme: Theme;
  navigation: PluginSurfaceProps["navigation"];
  blocked?: string;
  linkedWorkspaces: Pull["workspaces"];
}) {
  const colors = theme.colors;
  const mergeableLabel = mergeableLabels[pr.mergeableState] ?? pr.mergeableState;
  return (
    <View style={{ gap: 12 }}>
      <SectionCard theme={theme} padding={14}>
        <View style={{ gap: 10 }}>
          <Text style={{ color: colors.foreground, fontSize: 13.5, fontWeight: "600" }}>合并条件</Text>
          {pr.state === "open" && blocked ? (
            <Notice theme={theme} tone="warning" message={`合并受阻 · ${blocked}`} />
          ) : null}
          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
            {pr.mergeableState ? (
              <StatusPill
                theme={theme}
                label={mergeableLabel}
                tone={pr.mergeableState === "mergeable" ? "success" : pr.mergeableState === "conflict" ? "danger" : "muted"}
              />
            ) : null}
            <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>
              合并前请在 CNB 核对最新提交与分支保护规则，最终合并在 CNB 原页完成。
            </Text>
          </View>
        </View>
      </SectionCard>

      <SectionCard theme={theme} padding={14}>
        <View style={{ gap: 8 }}>
          <Text style={{ color: colors.foreground, fontSize: 13.5, fontWeight: "600" }}>评审人</Text>
          {pr.reviewers.length > 0 ? pr.reviewers.map((reviewer, index) => {
            const info = reviewStateLabels[reviewer.state.toLowerCase()] ?? { label: reviewer.state || "未知", tone: "muted" as const };
            return (
              <View key={`${reviewer.username}-${index}`} style={{
                flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap",
              }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Avatar theme={theme} name={reviewer.nickname ?? reviewer.username} size={20} />
                  <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 12.5 }}>
                    {reviewer.nickname ?? reviewer.username}
                  </Text>
                </View>
                <StatusPill theme={theme} label={info.label} tone={info.tone} />
              </View>
            );
          }) : (
            <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>暂无评审人</Text>
          )}
        </View>
      </SectionCard>

      {pr.labels.length > 0 ? (
        <SectionCard theme={theme} padding={14}>
          <View style={{ gap: 8 }}>
            <Text style={{ color: colors.foreground, fontSize: 13.5, fontWeight: "600" }}>标签</Text>
            <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
              {pr.labels.map((label, index) => <LabelTag key={`${label.name}-${index}`} theme={theme} label={label} />)}
            </View>
          </View>
        </SectionCard>
      ) : null}

      <SectionCard theme={theme} padding={14}>
        <View style={{ gap: 8 }}>
          <Text style={{ color: colors.foreground, fontSize: 13.5, fontWeight: "600" }}>变更说明</Text>
          {pr.body.trim() ? (
            <View style={{
              paddingHorizontal: 12,
              paddingVertical: 10,
              borderRadius: 8,
              backgroundColor: colors.surface1,
              borderWidth: 1,
              borderColor: colors.border,
            }}>
              <CnbMarkdown theme={theme}>{pr.body}</CnbMarkdown>
            </View>
          ) : (
            <View style={{
              paddingHorizontal: 14,
              paddingVertical: 12,
              borderRadius: 9,
              borderWidth: 1,
              borderStyle: "dashed",
              borderColor: colors.border,
            }}>
              <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>暂无描述</Text>
            </View>
          )}
        </View>
      </SectionCard>

      <SectionCard theme={theme} padding={14}>
        <View style={{ gap: 8 }}>
          <Text style={{ color: colors.foreground, fontSize: 13.5, fontWeight: "600" }}>关联工作区</Text>
          {linkedWorkspaces.length > 0 ? (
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
          ) : (
            <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>暂无其他关联工作区</Text>
          )}
        </View>
      </SectionCard>
    </View>
  );
}

type CheckResults = RpcOutput<typeof pullChecks>;

function CheckGroup({ theme, snapshot, prepare, data, refreshing }: Pick<PageProps, "theme" | "snapshot" | "prepare"> & {
  data: CheckResults | NonNullable<CheckResults["merge"]>;
  refreshing: boolean;
}) {
  const colors = theme.colors;
  const merge = "sha" in data;
  const historical = merge && !data.currentBase;
  const checkSha = merge ? data.sha : snapshot.head;
  const title = historical ? "历史合并检查" : merge ? "PR 合并检查" : "源提交检查";
  return (
    <View style={{ gap: 7 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6, flexWrap: "wrap" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text style={{ color: colors.foreground, fontSize: 13.5, fontWeight: "600" }}>{title}</Text>
          <StatusPill
            theme={theme}
            label={localizeCheckState(data.state)}
            tone={historical ? "muted" : checkStateTone(data.state)}
            dot
          />
        </View>
        <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>
          <Text style={{ fontFamily: monoFont }}>{checkSha.slice(0, 8)}</Text>
          {data.checks.length ? ` · ${data.checks.length} 项` : ""}
          {refreshing ? " · 刷新中" : ""}
        </Text>
      </View>
      {historical ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
          这次合并使用了不同的目标提交，结果仅供参考。
        </Text>
      ) : null}
      {data.checks.length > 0 ? (
        <SectionCard theme={theme}>
          {data.checks.map((check, index) => {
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
                  flexWrap: "wrap",
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8, flex: 1, minWidth: 160 }}>
                  <View style={{ marginTop: 1 }}>
                    <Icon name={iconName} size={15} color={iconColor} />
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "500" }}>
                      {check.name}
                    </Text>
                    <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
                      {localizeCheckState(check.state)}{check.description ? ` · ${check.description}` : ""}
                    </Text>
                  </View>
                </View>
                {isFailed && !historical ? (
                  <ActionButton
                    theme={theme}
                    small
                    label="准备修复草稿"
                    icon="Sparkles"
                    onPress={() => prepare({ ...snapshot, kind: "check", checkSha, index, name: check.name })}
                  />
                ) : null}
              </View>
            );
          })}
        </SectionCard>
      ) : !data.state ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>CNB 尚未上报检查。</Text>
      ) : null}
    </View>
  );
}

function Checks({ theme, snapshot, queryKey, prepare, resetDraft, draftInput }: PageProps & { draftInput?: DraftInput }) {
  const read = useRpc(pullChecks);
  const { username, request } = usePageRequest();
  const [buildRefresh, setBuildRefresh] = useState(0);
  const query = useQuery({
    queryKey: [...queryKey, "checks", username],
    queryFn: () => request((username) => read({ ...snapshot, username })),
    retry: false,
    refetchInterval: 35_000,
  });
  const data = query.isSuccess ? query.data : undefined;
  useEffect(() => {
    if (!draftInput) return;
    if (query.error) return resetDraft();
    if (draftInput.kind === "stage" && data?.buildError) resetDraft();
    if (draftInput.kind === "check" && data) {
      const source = !draftInput.checkSha || draftInput.checkSha === snapshot.head;
      if (source ? data.checkError : data.mergeError) resetDraft();
    }
  }, [draftInput, query.error, data, snapshot.head, resetDraft]);
  const retry = () => { void query.refetch(); };
  async function refreshBuilds() {
    const result = await query.refetch({ cancelRefetch: false });
    if (result.isSuccess && !result.data.buildError) setBuildRefresh((value) => value + 1);
  }
  return (
    <View style={{ gap: 10 }}>
      {query.isFetching && !data ? <SpinnerText theme={theme} text="正在读取提交检查…" /> : null}
      <PullError theme={theme} error={query.error?.message} retry={retry} />
      {data ? (
        <>
          {data.checkError ? (
            <PullError theme={theme} error={`源提交检查读取失败 · ${data.checkError}`} retry={retry} />
          ) : (
            <CheckGroup theme={theme} snapshot={snapshot} data={data} prepare={prepare} refreshing={query.isFetching} />
          )}
          {data.mergeError ? (
            <PullError theme={theme} error={`PR 检查读取失败 · ${data.mergeError}`} retry={retry} />
          ) : null}
          {data.merge ? (
            <CheckGroup theme={theme} snapshot={snapshot} data={data.merge} prepare={prepare} refreshing={query.isFetching} />
          ) : null}
          {data.buildError ? (
            <PullError theme={theme} error={`失败构建读取失败 · ${data.buildError}`} retry={retry} />
          ) : (
            // A change in the first page invalidates every later offset and its in-flight request.
            <FailedBuilds
              key={JSON.stringify([buildRefresh, data.moreBuilds, ...data.builds.map(({ id }) => id)])}
              theme={theme} snapshot={snapshot} queryKey={queryKey} prepare={prepare} resetDraft={resetDraft}
              first={data} refreshing={query.isFetching} refresh={refreshBuilds} draftInput={draftInput}
            />
          )}
        </>
      ) : null}
    </View>
  );
}

type BuildPages = {
  added: CheckResults["builds"];
  nextPage: number | null;
  loading: boolean;
  error?: string;
  hidden?: boolean;
};

function FailedBuilds({ theme, snapshot, queryKey, prepare, resetDraft, first, refreshing, refresh, draftInput }: PageProps & {
  first: Pick<CheckResults, "builds" | "moreBuilds">;
  refreshing: boolean;
  refresh(): Promise<void>;
  draftInput?: DraftInput;
}) {
  const getBuilds = useRpc(pullBuilds);
  const { request } = usePageRequest();
  const getStages = useRpc(pullStages);
  const stageScope = useId();
  const [selectedBuild, setBuild] = useState("");
  const [pages, setPages] = useState<BuildPages>({ added: [], nextPage: first.moreBuilds ? 2 : null, loading: false });
  const currentPages = useRef(pages);
  const colors = theme.colors;
  const builds = pages.hidden ? [] : [...new Map([...first.builds, ...pages.added].map((item) => [item.id, item])).values()];
  const build = builds.some((item) => item.id === selectedBuild) ? selectedBuild : "";
  const stages = useQuery({
    queryKey: [...queryKey, "stages", stageScope, build],
    queryFn: () => request((username) => getStages({ ...snapshot, build, username })),
    enabled: Boolean(build),
    retry: false,
  });
  const stageList = build && stages.isSuccess ? stages.data : undefined;
  useEffect(() => {
    if (draftInput?.kind === "stage" && (draftInput.build !== build || stages.error)) resetDraft();
  }, [draftInput, build, stages.error, resetDraft]);

  function updatePages(next: BuildPages) {
    currentPages.current = next;
    setPages(next);
  }

  async function loadMore() {
    const page = pages.nextPage;
    if (page === null || pages.loading || currentPages.current !== pages) return;
    updatePages({ ...pages, loading: true, error: undefined });
    try {
      const result = await request((username) => getBuilds({ ...snapshot, page, username }));
      const known = new Set(builds.map(({ id }) => id));
      const added = result.builds.filter(({ id }) => {
        if (known.has(id)) return false;
        known.add(id);
        return true;
      });
      if (!added.length && (result.moreBuilds || result.builds.length > 0)) {
        const reason = result.builds.length > 0 ? "重复返回已加载的构建" : "返回空页且仍标记有下一页";
        updatePages({ ...pages, nextPage: null, error: `失败构建第 ${page} 页${reason}，已停止分页。` });
        return;
      }
      updatePages({ added: [...pages.added, ...added], nextPage: result.moreBuilds ? page + 1 : null, loading: false });
    } catch (cause) {
      const failure = cause instanceof Error ? cause : new Error(String(cause));
      const error = `失败构建第 ${page} 页读取失败 · ${failure.message}`;
      updatePages(canRetainPages(failure)
        ? { ...pages, error }
        : { added: [], nextPage: null, loading: false, error, hidden: true });
    }
  }

  const retry = pages.nextPage !== null ? loadMore : refreshing ? undefined : refresh;
  return (
    <>
      {builds.length > 0 ? (
        <>
          <FieldLabel theme={theme} label="失败构建" hint="选择构建查看失败的阶段和日志" />
          <View style={{ borderRadius: 8, borderWidth: 1, borderColor: colors.border, overflow: "hidden" }}>
            <SettingsSelect
              label="失败构建"
              value={build}
              onValueChange={setBuild}
              options={[
                { label: "选择失败构建查看阶段", value: "" },
                ...builds.map((item) => ({ value: item.id, label: `${item.title} · ${item.event} · ${item.id}` })),
              ]}
            />
          </View>
        </>
      ) : null}
      <PullError theme={theme} error={pages.error} retry={retry ? () => { void retry(); } : undefined} />
      {pages.loading ? <SpinnerText theme={theme} text={`正在读取失败构建第 ${pages.nextPage} 页…`} /> : null}
      {pages.nextPage !== null && !pages.error ? (
        <View style={{ alignSelf: "flex-end" }}>
          <ActionButton theme={theme} small icon="Plus" label="加载更多失败构建"
            disabled={pages.loading} onPress={() => { void loadMore(); }} />
        </View>
      ) : null}
      {build && stages.isFetching ? <SpinnerText theme={theme} text="正在读取失败阶段…" /> : null}
      {build ? <PullError theme={theme} error={stages.error?.message} retry={() => { void stages.refetch(); }} /> : null}
      {stageList && stageList.length === 0 ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>CNB 未返回可查看的失败阶段。</Text>
      ) : null}
      {stageList && stageList.length > 0 ? (
        <SectionCard theme={theme}>
          {stageList.map((stage, index) => (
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
                flexWrap: "wrap",
              }}
            >
              <View style={{ flex: 1, minWidth: 140, gap: 2 }}>
                <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "500" }}>{stage.name}</Text>
                <Text style={{ color: colors.statusDanger, fontSize: 12 }}>{localizeCheckState(stage.state)}</Text>
              </View>
              <ActionButton
                theme={theme}
                small
                label="带上日志准备草稿"
                icon="FileText"
                onPress={() => prepare({ ...snapshot, kind: "stage", build, pipeline: stage.pipeline, stage: stage.id })}
              />
            </View>
          ))}
        </SectionCard>
      ) : null}
    </>
  );
}

export type PullCommentDraft = {
  body: string;
  attempt?: { signature: string; id: string; pending: boolean; error?: string };
};

function Feedback({ theme, snapshot, queryKey, prepare, resetDraft, open, comment, onCommentChange }: PageProps & {
  open: boolean;
  comment: PullCommentDraft;
  onCommentChange(draft: PullCommentDraft): void;
}) {
  const read = useRpc(pullFeedback);
  const sendComment = useRpc(pullComment);
  const { username, request } = usePageRequest();
  const colors = theme.colors;
  const query = useInfiniteQuery({
    queryKey: [...queryKey, "feedback"],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => request((name) => read({ ...snapshot, page: pageParam, username: name })),
    getNextPageParam: (last, _pages, lastPage) => last.more ? lastPage + 1 : undefined,
    retry: false,
  });
  useEffect(() => {
    if (query.error && !query.data) resetDraft();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query.error, query.data]);
  const retained = query.isFetchNextPageError && canRetainPages(query.error);
  const pages = query.data && (!query.isFetchNextPageError || retained) ? query.data.pages : [];
  const entries = useMemo(() => {
    const seen = new Set<string>();
    return pages.flatMap((page, index) => page.items
      .filter((item) => { if (seen.has(item.id)) return false; seen.add(item.id); return true; })
      .map((item) => ({ item, page: index + 1 })));
  }, [pages]);
  const failure = query.error?.message;
  const post = useMutation({
    mutationFn: (attempt: { body: string; id: string }) => sendComment({
      ...snapshot, username, body: attempt.body, requestId: attempt.id,
    }),
    onError(cause, attempt) {
      onCommentChange({
        body: comment.body,
        attempt: { signature: attempt.body, id: attempt.id, pending: false, error: cause.message },
      });
    },
    async onSuccess() {
      onCommentChange({ body: "" });
      await query.refetch();
    },
  });
  const busy = Boolean(comment.attempt?.pending) || post.isPending;
  function submitComment() {
    const body = comment.body.trim();
    if (!body || !open || busy) return;
    const id = comment.attempt?.signature === body ? comment.attempt.id : newRequestId();
    onCommentChange({ body: comment.body, attempt: { signature: body, id, pending: true } });
    post.mutate({ body, id });
  }
  const retry = retained
    ? () => { void query.fetchNextPage(); }
    : () => { void query.refetch(); };
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Text style={{ color: colors.foreground, fontSize: 13.5, fontWeight: "600" }}>
          评审与评论{pages.length > 0 ? ` · 已加载 ${entries.length} 条` : ""}
        </Text>
        <ActionButton
          theme={theme}
          small
          icon="RefreshCw"
          label={query.isFetching ? "读取中" : "刷新"}
          disabled={query.isFetching}
          onPress={() => { void query.refetch(); }}
        />
      </View>

      <PullError
        theme={theme}
        error={pages.length === 0 ? failure : retained ? `加载更多反馈失败 · ${failure}` : undefined}
        retry={query.isFetching ? undefined : retry}
      />
      {query.isLoading && !query.data ? <SpinnerText theme={theme} text="正在读取评审和评论…" /> : null}
      {query.data && entries.length === 0 && !query.isFetching ? (
        <View style={{
          paddingHorizontal: 14,
          paddingVertical: 12,
          borderRadius: 9,
          borderWidth: 1,
          borderStyle: "dashed",
          borderColor: colors.border,
        }}>
          <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>暂无评审或评论。</Text>
        </View>
      ) : null}
      {entries.map(({ item, page }) => {
        const stateInfo = item.state ? reviewStateLabels[item.state.toLowerCase()] : undefined;
        return (
          <SectionCard key={item.id} theme={theme} padding={12}>
            <View style={{ gap: 8 }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap", flex: 1, minWidth: 140 }}>
                  <Avatar theme={theme} name={item.author} size={20} />
                  <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>{item.author}</Text>
                  {item.state ? (
                    <StatusPill
                      theme={theme}
                      label={stateInfo?.label ?? item.state}
                      tone={stateInfo?.tone ?? "muted"}
                    />
                  ) : null}
                </View>
                {item.body.trim() ? (
                  <ActionButton
                    theme={theme}
                    small
                    label="准备 Agent 草稿"
                    icon="Sparkles"
                    onPress={() => prepare({ ...snapshot, kind: "feedback", page, id: item.id })}
                  />
                ) : null}
              </View>

              {item.path ? (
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
              ) : null}

              {item.body.trim() ? (
                <View style={{
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  borderRadius: 8,
                  backgroundColor: colors.surface1,
                  borderWidth: 1,
                  borderColor: colors.border,
                }}>
                  <CnbMarkdown theme={theme}>{item.body}</CnbMarkdown>
                </View>
              ) : null}

              {item.npc.length > 0 ? (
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
              ) : null}
            </View>
          </SectionCard>
        );
      })}

      {query.hasNextPage && !query.isFetchingNextPage && !retained ? (
        <View style={{ alignSelf: "flex-end" }}>
          <ActionButton
            theme={theme}
            small
            icon="ChevronDown"
            label="加载更多反馈"
            disabled={query.isFetching}
            onPress={() => { void query.fetchNextPage(); }}
          />
        </View>
      ) : null}
      {query.isFetchingNextPage ? (
        <SpinnerText theme={theme} text={`正在读取反馈第 ${pages.length + 1} 页…`} />
      ) : null}

      {open ? (
        <View style={{ gap: 8, paddingTop: 6, borderTopWidth: 1, borderTopColor: colors.border }}>
          <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>发表评论</Text>
          <PullInput
            theme={theme}
            accessibilityLabel="PR 评论"
            placeholder="写下 PR 评论，支持 Markdown…"
            multiline
            maxLength={20000}
            value={comment.body}
            onChangeText={(value) => { if (!busy) onCommentChange({ body: value }); }}
            editable={!busy}
          />
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: 11.5, flex: 1, minWidth: 140 }}>
              将以 @{username} 的身份评论到 CNB
            </Text>
            <ActionButton
              theme={theme}
              variant="primary"
              icon="Send"
              label={busy ? "发布中" : comment.attempt?.error ? "重试评论" : "评论"}
              disabled={!comment.body.trim() || busy}
              onPress={submitComment}
            />
          </View>
          <PullError theme={theme} error={comment.attempt?.error} />
        </View>
      ) : (
        <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>已关闭的 PR 只能查看反馈。</Text>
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
  const colors = theme.colors;
  const insert = useMutation({
    async mutationFn() {
      if (!composer) throw new Error("所选 Agent 输入框不可用，请打开 Agent 后重试");
      await composer.focus();
      composer.setPrompt(composer.prompt ? `${composer.prompt}\n\n${text}` : text);
    },
    onSuccess: onDone,
  });
  const copy = useMutation({ mutationFn: () => copyText(text) });

  return (
    <View style={{ gap: 10 }}>
      <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
        核对日志与外部资料后，可将草稿追加到选定 Agent 的输入框；发送由你决定，插件不会自动发送。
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
        {draft.agents.length > 0 ? (
          <ActionButton
            theme={theme}
            variant="primary"
            icon="Send"
            label={insert.isPending ? "写入中" : "追加到 Agent 输入框"}
            disabled={!agentId || !text.trim() || insert.isPending}
            onPress={() => insert.mutate()}
          />
        ) : null}
        <ActionButton
          theme={theme}
          icon="Copy"
          label={copy.isSuccess ? "已复制" : "复制草稿"}
          disabled={!text.trim() || copy.isPending}
          onPress={() => copy.mutate()}
        />
      </View>
      <PullError theme={theme} error={insert.error?.message ?? copy.error?.message} />
      <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
        <ActionButton theme={theme} small subtle label="返回原页" onPress={onDone} />
      </View>
    </View>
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
  const hasWorkspace = Boolean(snapshot.workspaceId);
  const colors = theme.colors;
  const busy = worktree.isPending || npc.isPending;

  return (
    <View style={{ gap: 10 }}>
      <SectionCard theme={theme} padding={13}>
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
            <View style={{ flex: 1, minWidth: 160, gap: 3 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Icon name="GitFork" size={14} color={colors.foregroundMuted} />
                <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>独立评审工作区</Text>
              </View>
              <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
                {sameRepo
                  ? hasWorkspace
                    ? `检出源提交 ${pr.head.sha.slice(0, 12)}，以目标提交 ${pr.base.sha.slice(0, 12)} 作为固定比较基准。`
                    : "独立评审工作区需要先在 Paseo 关联工作区；可直接在「文件与评审」查看差异并提交评审。"
                  : "Fork PR 可在「文件与评审」中直接评审；独立评审工作区仅支持同仓库 PR。"}
              </Text>
            </View>
            {sameRepo && hasWorkspace ? (
              <ActionButton
                theme={theme}
                variant="primary"
                small
                icon="FolderPlus"
                label={worktree.isPending ? "创建中" : "创建或复用"}
                disabled={busy}
                onPress={() => worktree.mutate()}
              />
            ) : null}
          </View>
          {worktree.data ? (
            <View style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              paddingTop: 6,
              flexWrap: "wrap",
            }}>
              <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 12, flex: 1 }}>
                {worktree.data.title}
              </Text>
              <ActionButton
                theme={theme}
                small
                label="打开评审工作区"
                trailingIcon="ChevronRight"
                disabled={!navigation}
                onPress={() => { if (worktree.data) navigation?.openWorkspace({ workspaceId: worktree.data.id }); }}
              />
            </View>
          ) : null}
        </View>
      </SectionCard>
      <PullError theme={theme} error={worktree.error?.message} />

      {open ? (
        <SectionCard theme={theme} padding={13}>
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
              <View style={{ flex: 1, minWidth: 160, gap: 3 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Icon name="Bot" size={14} color={colors.foregroundMuted} />
                  <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>CodeBuddy NPC 评审</Text>
                </View>
                <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
                  使用当前 CNB 账号在此 PR 发布 @CodeBuddy 评论，请求针对当前提交的代码审查。
                </Text>
              </View>
              <ActionButton
                theme={theme}
                small
                label={confirmNpc ? "取消" : "请求 NPC 评审"}
                disabled={busy}
                onPress={() => setConfirmNpc(!confirmNpc)}
              />
            </View>
            {confirmNpc ? (
              <View style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                padding: 10,
                borderRadius: 8,
                backgroundColor: colors.surface1,
                borderWidth: 1,
                borderColor: tintColor(colors.statusWarning, 0.3) ?? colors.border,
                flexWrap: "wrap",
              }}>
                <Text style={{ color: colors.foreground, fontSize: 12.5, flex: 1, minWidth: 150 }}>
                  确认以当前 CNB 账号发布 @CodeBuddy 评论？
                </Text>
                <ActionButton
                  theme={theme}
                  variant="primary"
                  small
                  label={npc.isPending ? "提交中" : "确认请求"}
                  disabled={busy}
                  onPress={() => npc.mutate()}
                />
              </View>
            ) : null}
            {npc.data ? (
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <StatusPill theme={theme} label="已提交 NPC 评审请求" tone="success" dot />
                <ActionButton theme={theme} small label="查看反馈" trailingIcon="ChevronRight" onPress={showFeedback} />
              </View>
            ) : null}
          </View>
        </SectionCard>
      ) : null}
      <PullError theme={theme} error={npc.error?.message} />
    </View>
  );
}
