import { CnbMarkdown } from "./cnb-links";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { useRpc, usePaseo, useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Icon, Modal, SettingsSelect } from "@getpaseo/plugin/client/ui";
import {
  createIssueWorkspace, issueAction, issueComments, issueUpdate, newRequestId, postIssueComment, preferences, repoOptions,
} from "../shared/cnb";
import { readProviderCatalog, type ProviderChoice } from "./provider-options";
import { usePageRequest } from "./settings";
import { useIssueDraft } from "./issue-drafts";
import { canRetainPages, formatRelativeTime, localizeState } from "./inbox-helpers";
import {
  ActionButton, Avatar, BranchChip, CountBadge, DetailHeading, LabelTag, Notice, PullError, PullInput, SectionCard,
  SpinnerText, StatusPill, type Theme,
} from "./pull-ui";

type Navigation = PluginSurfaceProps["navigation"];

export type IssueDetailIssue = {
  number: string;
  title: string;
  state: string;
  url: string;
  body: string;
  author?: string;
  updatedAt?: string;
  labels?: readonly { name: string; color?: string }[];
  commentCount?: number;
  workspace: { id: string; title: string } | null;
  related: readonly { id: string; title: string }[];
  branches: readonly string[];
  base: string | null;
  workspaceError: string | null;
  linkedBranch?: string | null;
  assignees?: readonly string[];
};

export type IssueDetailMeta = {
  author?: string;
  updatedAt?: string;
  labels?: readonly { name: string; color?: string }[];
  commentCount?: number;
};

export type CommentScope =
  | { scope: "project"; projectId: string }
  | { scope: "workspace"; workspaceId: string };

export type IssueDetailContext = {
  projectId: string;
  repository: string;
  repositoryId: string;
  commentScope: CommentScope;
  canUnlink: boolean;
  currentWorkspace?: {
    workspaceId: string;
    branch: string | null;
    issueBranch?: string;
    canLink: boolean;
    linkBlockedReason?: string;
  };
};

type StartMode = "agent" | "workspace" | "link";

function preferredBase(branches: readonly string[], base: string | null) {
  if (base && branches.includes(base)) return base;
  const conventional = branches.find((name) => ["main", "master", "develop"].includes(name));
  return conventional ?? branches[0] ?? "";
}

function ChoiceChips({ theme, label, value, options, disabled, onChange }: {
  theme: Theme;
  label: string;
  value: string;
  options: readonly { id: string; label: string; description?: string }[];
  disabled?: boolean;
  onChange(value: string): void;
}) {
  if (options.length === 0) return null;
  const colors = theme.colors;
  const selected = options.find((option) => option.id === value);
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{label}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {options.map((option) => {
          const active = option.id === value;
          return (
            <Pressable
              key={option.id}
              accessibilityRole="button"
              accessibilityLabel={option.label}
              accessibilityState={{ selected: active, disabled }}
              disabled={disabled}
              onPress={() => onChange(option.id)}
              style={({ pressed }) => ({
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: active ? colors.accent : colors.border,
                backgroundColor: active || pressed ? colors.surface2 : colors.surface1,
              })}
            >
              <Text style={{
                color: active ? colors.foreground : colors.foregroundMuted,
                fontSize: 12.5,
                fontWeight: active ? "600" : "400",
              }}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {selected?.description ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: 11.5, lineHeight: 17 }}>
          {selected.description}
        </Text>
      ) : null}
    </View>
  );
}

export function IssueDetail({ theme, hostId, issue, meta, context, navigation, onChanged, onRetry }: {
  theme: Theme;
  hostId: string;
  issue: IssueDetailIssue;
  meta?: IssueDetailMeta;
  context: IssueDetailContext;
  navigation?: Navigation;
  onChanged(): void | Promise<void>;
  onRetry?(): void;
}) {
  const colors = theme.colors;
  const run = useRpc(issueAction);
  const create = useRpc(createIssueWorkspace);
  const updateIssue = useRpc(issueUpdate);
  const readOptions = useRpc(repoOptions);
  const settings = useSettings(preferences);
  const paseo = usePaseo();
  const readComments = useRpc(issueComments);
  const { request } = usePageRequest();
  const postComment = useRpc(postIssueComment);
  const [startOpen, setStartOpen] = useState(false);
  const [base, setBase] = useState("");
  const [provider, setProvider] = useState("");
  const [providerTouched, setProviderTouched] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelQuery, setModelQuery] = useState("");
  const [collapsedProviders, setCollapsedProviders] = useState<Record<string, boolean>>({});
  const [thinkingOptionId, setThinkingOptionId] = useState("");
  const [modeId, setModeId] = useState("");
  const [controlOverrides, setControlOverrides] = useState<Record<string, unknown>>({});
  const [labelsOpen, setLabelsOpen] = useState(false);
  const [createRequestId, setCreateRequestId] = useState(newRequestId);
  const [startRequestId, setStartRequestId] = useState(newRequestId);
  const [started, setStarted] = useState<{
    workspace: { id: string; title: string } | null;
    agentId?: string;
    kind: "link" | "workspace" | "agent";
  } | null>(null);
  const { username, draft: commentDraft, save: saveDraft } = useIssueDraft(context.repositoryId, issue.number);
  const [commentNotice, setCommentNotice] = useState("");
  const commentText = commentDraft.body;

  const author = issue.author ?? meta?.author;
  const updatedAt = issue.updatedAt ?? meta?.updatedAt;
  const labels = issue.labels ?? meta?.labels ?? [];
  const linked = issue.workspace;
  const ownWorkspace = Boolean(linked && context.currentWorkspace && linked.id === context.currentWorkspace.workspaceId);
  const current = context.currentWorkspace;
  const branches = issue.branches;
  const savedBase = settings.status === "ready"
    ? settings.values.startBases[`${context.projectId}:${context.repositoryId}`] : undefined;
  const chosenBase = base && branches.includes(base) ? base
    : savedBase && branches.includes(savedBase) ? savedBase : preferredBase(branches, issue.base);
  const assignees = issue.assignees ?? [];
  const assigned = assignees.includes(username);
  const baseTarget = { ...context.commentScope, repository: context.repository, repositoryId: context.repositoryId, number: issue.number, username };
  const currentLabelNames = labels.map((label) => label.name);
  const relativeTime = formatRelativeTime(updatedAt);
  const linkedBranch = ownWorkspace ? current?.issueBranch : issue.linkedBranch;
  const target = { ...context.commentScope, repository: context.repository, repositoryId: context.repositoryId, number: issue.number };
  const isOpen = issue.state.toLowerCase() === "open";

  const providers = useQuery({
    queryKey: ["cnb", hostId, "provider-options"],
    queryFn: async () => {
      const readCatalog = async () => readProviderCatalog(await paseo.providers.snapshot());
      let catalog = await readCatalog();
      if (catalog.entries.length === 0 || catalog.entries.some((entry) => entry.status === "loading")) {
        let refreshError: unknown;
        try {
          await paseo.providers.refresh();
        } catch (error) {
          refreshError = error;
        }
        catalog = await readCatalog();
        if (catalog.entries.length === 0 && refreshError) throw refreshError;
      }
      return catalog.options;
    },
    enabled: startOpen,
    retry: false,
  });
  const providerOptions = providers.isSuccess ? providers.data : [];
  const savedProvider = settings.status === "ready" ? settings.values.startProvider : undefined;
  const chosenProvider = providerTouched ? provider
    : providerOptions.some((option) => option.value === savedProvider) ? savedProvider! : "";
  const selectedOption = providerOptions.find((option) => option.value === chosenProvider);
  const modelGroups = useMemo(() => {
    const query = modelQuery.trim().toLowerCase();
    const groups: { provider: string; label: string; options: ProviderChoice[] }[] = [];
    for (const option of providerOptions) {
      if (query && !`${option.providerLabel} ${option.modelLabel} ${option.description ?? ""} ${option.value}`
        .toLowerCase().includes(query)) continue;
      let group = groups.find((entry) => entry.provider === option.provider);
      if (!group) {
        group = { provider: option.provider, label: option.providerLabel, options: [] };
        groups.push(group);
      }
      group.options.push(option);
    }
    return groups;
  }, [modelQuery, providerOptions]);
  const modelThinkingOptions = selectedOption?.thinkingOptions ?? [];
  const chosenThinkingId = modelThinkingOptions.some((option) => option.id === thinkingOptionId)
    ? thinkingOptionId
    : selectedOption?.defaultThinkingOptionId ?? modelThinkingOptions[0]?.id ?? "";
  const providerModes = selectedOption?.modes ?? [];
  const chosenModeId = providerModes.some((mode) => mode.id === modeId)
    ? modeId
    : selectedOption?.defaultModeId ?? providerModes[0]?.id ?? "";
  const optionScope = context.commentScope.scope === "project"
    ? { scope: "project" as const, projectId: context.commentScope.projectId }
    : { scope: "workspace" as const, workspaceId: context.commentScope.workspaceId };
  const optionsQuery = useQuery({
    queryKey: ["cnb", hostId, "repo-options", optionScope, context.repositoryId, username],
    queryFn: () => readOptions({ ...optionScope, repository: context.repository, repositoryId: context.repositoryId, username }),
    enabled: labelsOpen,
    retry: false,
  });
  const projectRoot = useQuery({
    queryKey: ["cnb", hostId, "project-root", context.projectId],
    queryFn: async () => {
      const { projects } = await paseo.projects.list();
      return projects.find((project) => project.projectId === context.projectId)?.projectRootPath ?? "";
    },
    enabled: startOpen && Boolean(selectedOption),
    staleTime: 60_000,
    retry: false,
  });
  const providerControlsQuery = useQuery({
    queryKey: ["cnb", hostId, "provider-controls", selectedOption?.value ?? "", chosenModeId, projectRoot.data ?? ""],
    queryFn: () => paseo.providers.listControls({
      provider: selectedOption?.value ?? "",
      cwd: projectRoot.data ?? "",
      ...(chosenModeId ? { modeId: chosenModeId } : {}),
    }),
    enabled: startOpen && Boolean(selectedOption) && Boolean(projectRoot.data),
    staleTime: 60_000,
    retry: false,
  });
  const providerControls = providerControlsQuery.data?.controls ?? [];
  const controlValues: Record<string, unknown> = {};
  for (const control of providerControls) {
    const stored = controlOverrides[control.key];
    if (control.type === "toggle") {
      controlValues[control.key] = typeof stored === "boolean"
        ? stored
        : typeof providerControlsQuery.data?.options?.[control.key] === "boolean"
          ? providerControlsQuery.data.options[control.key]
          : Boolean(control.defaultValue);
    } else {
      controlValues[control.key] = typeof stored === "string"
        ? stored
        : typeof providerControlsQuery.data?.options?.[control.key] === "string"
          ? providerControlsQuery.data.options[control.key]
          : control.defaultValue ?? control.choices[0]?.value ?? "";
    }
  }
  const providerOptionsPayload = providerControls.length > 0
    ? Object.fromEntries(providerControls.map((control) => [control.key, controlValues[control.key]]))
    : undefined;

  const commentsKey = ["cnb", hostId, "issue-comments", username, target] as const;
  const comments = useInfiniteQuery({
    queryKey: commentsKey,
    initialPageParam: 1,
    queryFn: ({ pageParam }) => request((username) => readComments({ ...target, username, page: pageParam })),
    getNextPageParam: (last, _pages, lastPage) => last.more ? lastPage + 1 : undefined,
    retry: false,
  });

  function resetIntent() {
    setCreateRequestId(newRequestId());
    setStartRequestId(newRequestId());
  }

  const action = useMutation({
    async mutationFn(input: {
      mode: StartMode | "linked-agent";
      base: string;
      provider: string;
      thinkingOptionId?: string;
      modeId?: string;
      providerOptions?: Record<string, unknown>;
    }) {
      if (input.mode === "link") {
        if (!current) throw new Error("当前工作区不可用，请刷新后重试");
        await run({
          workspaceId: current.workspaceId, repositoryId: context.repositoryId, number: issue.number, action: "link",
        });
        return { workspace: null as { id: string; title: string } | null, agentId: undefined as string | undefined, kind: "link" as const };
      }
      if (input.mode === "linked-agent") {
        if (!linked || !linkedBranch) throw new Error("当前工作区没有可启动的关联分支记录，请重新打开详情");
        const result = await run({
          workspaceId: linked.id, repositoryId: context.repositoryId, number: issue.number,
          action: "start", linkedOnly: true, base: input.base, provider: input.provider, requestId: startRequestId,
          ...(input.thinkingOptionId ? { thinkingOptionId: input.thinkingOptionId } : {}),
          ...(input.modeId ? { modeId: input.modeId } : {}),
          ...(input.providerOptions ? { providerOptions: input.providerOptions } : {}),
        });
        return { workspace: result.workspace, agentId: result.agentId, kind: "agent" as const };
      }
      if (!input.base) throw new Error("请选择可用的本地基准分支");
      if (input.mode === "agent" && !input.provider) throw new Error("请选择 Agent 模型");
      const result = await create({
        projectId: context.projectId, repository: context.repository, number: issue.number,
        repositoryId: context.repositoryId, base: input.base, requestId: createRequestId,
        provider: input.mode === "agent" ? input.provider : undefined,
        thinkingOptionId: input.mode === "agent" ? input.thinkingOptionId : undefined,
        modeId: input.mode === "agent" ? input.modeId : undefined,
        providerOptions: input.mode === "agent" ? input.providerOptions : undefined,
      });
      return { workspace: result.workspace, agentId: result.agentId, kind: input.mode };
    },
    async onError(_error, input) {
      if (input.mode === "agent") {
        // Worktree creation may have succeeded before an Agent launch failed.
        setStartOpen(false);
        await onChanged();
      }
    },
    async onSuccess(result, input) {
      setStarted(result);
      setCreateRequestId(newRequestId());
      setStartRequestId(newRequestId());
      setStartOpen(false);
      const nextProvider = input.mode === "agent" || input.mode === "linked-agent" ? input.provider : undefined;
      const nextBase = input.mode !== "linked-agent" ? input.base : undefined;
      if (settings.status === "ready"
        && ((nextProvider && nextProvider !== savedProvider) || (nextBase && nextBase !== savedBase))) {
        const values = { ...settings.values };
        if (nextProvider) values.startProvider = nextProvider;
        if (nextBase) values.startBases = { ...values.startBases, [`${context.projectId}:${context.repositoryId}`]: nextBase };
        void settings.save(values, settings.revision).then((saved) => {
          if (!saved) console.error("cnb.issue.start-defaults.failed", { projectId: context.projectId });
        }).catch((error: unknown) => {
          console.error("cnb.issue.start-defaults.failed", { projectId: context.projectId, error: String(error) });
        });
      }
      await onChanged();
      if (navigation) {
        if (result.kind === "agent" && result.agentId) navigation.openAgent?.({ agentId: result.agentId });
        else if (result.workspace) navigation.openWorkspace({ workspaceId: result.workspace.id });
      }
    },
  });

  const update = useMutation({
    mutationFn: updateIssue,
    async onSuccess() {
      await onChanged();
    },
  });
  function runUpdate(action: "claim" | "unclaim" | "close" | "open") {
    update.mutate({ ...baseTarget, action });
  }
  function toggleLabel(name: string) {
    const next = currentLabelNames.includes(name)
      ? currentLabelNames.filter((label) => label !== name)
      : [...currentLabelNames, name];
    if (next.length > 10) return;
    update.mutate({ ...baseTarget, action: "labels", labels: next });
  }

  const unlink = useMutation({
    async mutationFn() {
      if (!linked) throw new Error("没有可解除的工作区关联");
      await run({
        workspaceId: linked.id, repositoryId: context.repositoryId, number: issue.number, action: "unlink",
      });
    },
    async onSuccess() {
      setStarted(null);
      resetIntent();
      setStartOpen(false);
      await onChanged();
    },
  });

  const submitComment = useMutation({
    mutationFn: (attempt: { body: string; id: string }) =>
      postComment({ ...target, body: attempt.body, requestId: attempt.id, username }),
    onError(error, attempt) {
      saveDraft({ body: commentText, attempt, error: error.message });
    },
    async onSuccess() {
      saveDraft(null);
      setCommentNotice("评论已发布到 CNB");
      await onChanged();
    },
  });

  const busy = action.isPending || unlink.isPending || update.isPending;
  const retainedCommentError = comments.isFetchNextPageError && canRetainPages(comments.error);
  const readableComments = comments.isSuccess || retainedCommentError;
  const loadedComments = readableComments ? comments.data?.pages.flatMap((page) => page.items) ?? [] : [];
  const commentItems = [...new Map(loadedComments.map((comment) => [comment.id, comment])).values()];
  const commentCount = Math.max(issue.commentCount ?? meta?.commentCount ?? 0, commentItems.length);
  const commentError = comments.error?.message;
  function loadMoreComments() {
    void comments.fetchNextPage({ cancelRefetch: false });
  }
  const canStart = isOpen && Boolean(linked ? linkedBranch : chosenBase);
  function showStart() {
    action.reset();
    setStarted(null);
    setModelPickerOpen(false);
    setModelQuery("");
    setCollapsedProviders({});
    setThinkingOptionId("");
    setModeId("");
    setControlOverrides({});
    setStartOpen(true);
  }

  return (
    <View style={{ gap: 12 }}>
      <SectionCard theme={theme} padding={14}>
        <View style={{ gap: 10 }}>
          <DetailHeading theme={theme} item={issue} />
          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
            <StatusPill theme={theme} label={localizeState(issue.state)} tone={isOpen ? "success" : "muted"} dot />
            {labels.map((label, index) => <LabelTag key={`${label.name}-${index}`} theme={theme} label={label} />)}
            {author ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 5, maxWidth: "100%" }}>
                <Avatar theme={theme} name={author} size={18} />
                <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 12, flexShrink: 1 }}>{author}</Text>
              </View>
            ) : null}
            {relativeTime ? <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>更新于 {relativeTime}</Text> : null}
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
            {isOpen && !assigned ? (
              <ActionButton theme={theme} small icon="UserPlus" label="认领 ISSUE" disabled={busy}
                onPress={() => runUpdate("claim")} />
            ) : null}
            {assigned ? (
              <ActionButton theme={theme} small icon="UserMinus" label="取消认领" disabled={busy}
                onPress={() => runUpdate("unclaim")} />
            ) : null}
            {isOpen ? (
              <ActionButton theme={theme} small icon="CircleSlash" label="关闭 ISSUE" disabled={busy}
                onPress={() => runUpdate("close")} />
            ) : (
              <ActionButton theme={theme} small icon="RotateCcw" label="重新打开" disabled={busy}
                onPress={() => runUpdate("open")} />
            )}
            <ActionButton theme={theme} small icon="Tag" label={labelsOpen ? "收起标签" : "管理标签"}
              disabled={busy} onPress={() => setLabelsOpen(!labelsOpen)} />
            {assignees.length > 0 ? (
              <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                处理人：{assignees.join("、")}
              </Text>
            ) : null}
          </View>

          {labelsOpen ? (
            <View style={{
              gap: 6,
              padding: 10,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface1,
            }}>
              <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>选择标签（最多 10 个，点选后立即保存）</Text>
              {optionsQuery.isFetching && !optionsQuery.data ? (
                <SpinnerText theme={theme} text="正在读取仓库标签…" />
              ) : null}
              <PullError theme={theme} error={optionsQuery.error?.message}
                retry={() => { void optionsQuery.refetch(); }} />
              {optionsQuery.data ? (
                optionsQuery.data.labels.length > 0 ? (
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                    {optionsQuery.data.labels.map((label) => {
                      const active = currentLabelNames.includes(label.name);
                      return (
                        <ActionButton
                          key={label.name}
                          theme={theme}
                          small
                          variant={active ? "primary" : "default"}
                          subtle={!active}
                          label={active ? `${label.name} ✓` : label.name}
                          disabled={busy || (!active && currentLabelNames.length >= 10)}
                          onPress={() => toggleLabel(label.name)}
                        />
                      );
                    })}
                  </View>
                ) : (
                  <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>仓库暂无可用标签。</Text>
                )
              ) : null}
            </View>
          ) : null}

          {issue.body ? <CnbMarkdown theme={theme}>{issue.body}</CnbMarkdown> : (
            <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>暂无描述</Text>
          )}

          {issue.workspaceError ? (
            <Notice
              theme={theme}
              tone="warning"
              title="暂时无法在此创建工作区"
              message={issue.workspaceError}
              action={onRetry ? <ActionButton theme={theme} small label="重试" icon="RefreshCw" onPress={onRetry} /> : undefined}
            />
          ) : null}

          {linked ? (
            <View style={{
              gap: 8,
              padding: 11,
              borderRadius: 9,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface1,
            }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <Icon name="FolderGit2" size={14} color={colors.foregroundMuted} />
                <Pressable
                  accessibilityRole={navigation ? "button" : undefined}
                  accessibilityLabel={`打开关联工作区 ${linked.title}`}
                  disabled={!navigation}
                  onPress={() => navigation?.openWorkspace({ workspaceId: linked.id })}
                  style={{ flexDirection: "row", alignItems: "center", gap: 4, flex: 1, minWidth: 140 }}
                >
                  <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 13, fontWeight: "500", flexShrink: 1 }}>
                    {linked.title}
                  </Text>
                  {navigation ? <Icon name="ChevronRight" size={13} color={colors.foregroundMuted} /> : null}
                </Pressable>
                {current?.branch && ownWorkspace ? <BranchChip theme={theme} label={current.branch} /> : null}
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
                {navigation ? (
                  <ActionButton
                    theme={theme}
                    variant="primary"
                    small
                    icon="FolderGit2"
                    label="打开关联工作区"
                    onPress={() => navigation.openWorkspace({ workspaceId: linked.id })}
                  />
                ) : null}
                {canStart ? <ActionButton theme={theme} small icon="Play" label="启动 Agent" disabled={busy} onPress={showStart} /> : null}
                {context.canUnlink ? (
                  <ActionButton
                    theme={theme}
                    variant="danger"
                    small
                    icon="Unlink"
                    label={unlink.isPending ? "解除中" : "解除关联"}
                    disabled={busy}
                    onPress={() => unlink.mutate()}
                  />
                ) : null}
              </View>
            </View>
          ) : (
            <View style={{
              flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8,
              borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 10,
            }}>
              {isOpen && branches.length > 0 ? (
                <View style={{ flexGrow: 1, flexBasis: 230, maxWidth: 300 }}>
                  <SettingsSelect label="基准分支" value={chosenBase} disabled={busy}
                    options={branches.map((branch) => ({ label: branch, value: branch }))}
                    onValueChange={(value) => {
                      setBase(value);
                      resetIntent();
                      setStarted(null);
                    }}
                  />
                </View>
              ) : !issue.workspaceError && isOpen ? (
                <Notice theme={theme} tone="warning" message="当前项目没有可用的本地基准分支，无法新建工作区。" />
              ) : null}
              <View style={{ flexDirection: "row", justifyContent: "flex-end", flexGrow: 1, maxWidth: "100%", gap: 6, flexWrap: "wrap" }}>
                {current?.canLink ? (
                  <ActionButton theme={theme} small icon="Link" label="关联到当前工作区" disabled={busy}
                    onPress={() => action.mutate({ mode: "link", base: "", provider: "" })} />
                ) : null}
                {isOpen ? <>
                  <ActionButton theme={theme} small icon="Plus" label="新建工作区"
                    disabled={busy || !canStart}
                    onPress={() => action.mutate({ mode: "workspace", base: chosenBase, provider: "" })} />
                  <ActionButton theme={theme} small icon="Play" label="从 ISSUE 开工" variant="primary"
                    disabled={busy || !canStart} onPress={showStart} />
                </> : null}
              </View>
              {current?.linkBlockedReason ? <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                {current.linkBlockedReason}
              </Text> : null}
            </View>
          )}

          {startOpen ? (
            <Modal title={linked ? "启动 Agent" : "从 ISSUE 开工"} open onOpenChange={(open) => {
              if (!busy && !open) {
                setModelPickerOpen(false);
                setModelQuery("");
                setCollapsedProviders({});
                setThinkingOptionId("");
                setModeId("");
                setControlOverrides({});
              }
              if (!busy) setStartOpen(open);
            }}>
              <Modal.Content contentContainerStyle={{ gap: 12 }}>
                <Text style={{ color: colors.foreground, fontSize: 15, fontWeight: "600" }}>#{issue.number} {issue.title}</Text>
                {linked ? (
                  <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>{linked.title} · {linkedBranch}</Text>
                ) : (
                  <SettingsSelect label="基准分支" value={chosenBase} disabled={busy}
                    options={branches.map((branch) => ({ label: branch, value: branch }))}
                    onValueChange={(value) => { setBase(value); resetIntent(); }} />
                )}
                <View style={{ gap: 6 }}>
                  <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>Agent 模型</Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={selectedOption ? `Agent 模型：${selectedOption.label}` : "选择 Agent 模型"}
                    accessibilityState={{ expanded: modelPickerOpen, disabled: providers.isFetching || busy }}
                    disabled={providers.isFetching || busy}
                    onPress={() => {
                      if (!modelPickerOpen) setCollapsedProviders({});
                      setModelQuery("");
                      setModelPickerOpen((open) => !open);
                    }}
                    style={({ pressed }) => ({
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      minHeight: 38,
                      paddingHorizontal: 11,
                      paddingVertical: 7,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: modelPickerOpen ? colors.accent : colors.border,
                      backgroundColor: pressed ? colors.surface2 : colors.surface1,
                    })}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}>
                      <Icon name="Bot" size={15} color={selectedOption ? colors.accent : colors.foregroundMuted} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text numberOfLines={1} style={{
                          color: selectedOption ? colors.foreground : colors.foregroundMuted,
                          fontSize: 13,
                          fontWeight: selectedOption ? "600" : "400",
                        }}>
                          {selectedOption ? selectedOption.modelLabel : providers.isFetching ? "正在读取模型…" : "选择模型"}
                        </Text>
                        {selectedOption ? (
                          <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 11 }}>
                            {selectedOption.providerLabel}
                          </Text>
                        ) : null}
                      </View>
                    </View>
                    <Icon name={modelPickerOpen ? "ChevronUp" : "ChevronDown"} size={16} color={colors.foregroundMuted} />
                  </Pressable>
                  {modelPickerOpen ? (
                    <View style={{
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: colors.border,
                      backgroundColor: colors.surface0,
                      overflow: "hidden",
                    }}>
                      <View style={{ padding: 8, borderBottomWidth: 1, borderBottomColor: colors.border }}>
                        <PullInput
                          theme={theme}
                          accessibilityLabel="搜索模型和提供商"
                          placeholder="搜索模型和提供商…"
                          value={modelQuery}
                          onChangeText={setModelQuery}
                          style={{ minHeight: 32, paddingVertical: 5 }}
                        />
                      </View>
                      <ScrollView style={{ maxHeight: 260 }} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
                        {modelGroups.length > 0 ? modelGroups.map((group, groupIndex) => {
                          const expanded = Boolean(modelQuery.trim()) || !collapsedProviders[group.provider];
                          return (
                            <View key={group.provider} style={{
                              borderTopWidth: groupIndex === 0 ? 0 : 1,
                              borderTopColor: colors.border,
                            }}>
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={`${group.label}，${group.options.length} 个模型`}
                                accessibilityState={{ expanded }}
                                onPress={() => setCollapsedProviders((current) => ({
                                  ...current,
                                  [group.provider]: !current[group.provider],
                                }))}
                                style={({ pressed }) => ({
                                  flexDirection: "row",
                                  alignItems: "center",
                                  gap: 6,
                                  paddingHorizontal: 10,
                                  paddingTop: 8,
                                  paddingBottom: 5,
                                  backgroundColor: pressed ? colors.surface2 : "transparent",
                                })}
                              >
                                <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={13}
                                  color={colors.foregroundMuted} />
                                <Text style={{
                                  color: colors.foregroundMuted,
                                  fontSize: 11,
                                  fontWeight: "600",
                                  flex: 1,
                                }}>
                                  {group.label}
                                </Text>
                                <Text style={{ color: colors.foregroundMuted, fontSize: 10.5 }}>
                                  {group.options.length}
                                </Text>
                              </Pressable>
                              {expanded ? group.options.map((option) => {
                                const active = option.value === chosenProvider;
                                return (
                                  <Pressable
                                    key={option.value}
                                    accessibilityRole="button"
                                    accessibilityState={{ selected: active }}
                                    onPress={() => {
                                      setProviderTouched(true);
                                      setProvider(option.value);
                                      setThinkingOptionId("");
                                      setModeId("");
                                      setControlOverrides({});
                                      setModelPickerOpen(false);
                                      setModelQuery("");
                                    }}
                                    style={({ pressed }) => ({
                                      flexDirection: "row",
                                      alignItems: "center",
                                      gap: 8,
                                      paddingHorizontal: 10,
                                      paddingVertical: 8,
                                      backgroundColor: active || pressed ? colors.surface2 : "transparent",
                                    })}
                                  >
                                    <Icon name="Bot" size={14} color={active ? colors.accent : colors.foregroundMuted} />
                                    <View style={{ flex: 1, minWidth: 0 }}>
                                      <Text numberOfLines={1} style={{
                                        color: colors.foreground,
                                        fontSize: 12.5,
                                        fontWeight: active ? "600" : "400",
                                      }}>
                                        {option.modelLabel}
                                      </Text>
                                      {option.description && option.description !== option.modelLabel ? (
                                        <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 11 }}>
                                          {option.description}
                                        </Text>
                                      ) : null}
                                    </View>
                                    {active ? <Icon name="Check" size={14} color={colors.accent} /> : null}
                                  </Pressable>
                                );
                              }) : null}
                            </View>
                          );
                        }) : (
                          <Text style={{ color: colors.foregroundMuted, fontSize: 12, padding: 12 }}>
                            {providers.isFetching ? "正在读取模型…" : modelQuery.trim() ? "没有匹配的模型" : "当前没有可用模型"}
                          </Text>
                        )}
                      </ScrollView>
                    </View>
                  ) : null}
                </View>
                <ChoiceChips theme={theme} label="思考等级" value={chosenThinkingId} options={modelThinkingOptions}
                  disabled={busy} onChange={setThinkingOptionId} />
                <ChoiceChips theme={theme} label="权限" value={chosenModeId} options={providerModes}
                  disabled={busy} onChange={setModeId} />
                {selectedOption && (projectRoot.isFetching || providerControlsQuery.isFetching) && !providerControlsQuery.data ? (
                  <SpinnerText theme={theme} text="正在读取运行选项…" />
                ) : null}
                {providerControls.length > 0 ? (
                  <View style={{ gap: 6 }}>
                    <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>运行选项</Text>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                      {providerControls.map((control) => {
                        if (control.type === "select") {
                          return (
                            <View key={control.key} style={{ flexGrow: 1, minWidth: 180, maxWidth: "100%" }}>
                              <SettingsSelect
                                label={control.label}
                                value={String(controlValues[control.key] ?? "")}
                                disabled={busy}
                                options={control.choices.map((choice) => ({ value: choice.value, label: choice.label }))}
                                onValueChange={(value) => setControlOverrides((current) => ({
                                  ...current, [control.key]: value,
                                }))}
                              />
                            </View>
                          );
                        }
                        const active = Boolean(controlValues[control.key]);
                        const controlLabel = control.key === "fast_mode" ? "快速模式" : control.label;
                        return (
                          <Pressable
                            key={control.key}
                            accessibilityRole="switch"
                            accessibilityLabel={controlLabel}
                            accessibilityState={{ checked: active, disabled: busy }}
                            disabled={busy}
                            onPress={() => setControlOverrides((current) => ({
                              ...current, [control.key]: !active,
                            }))}
                            style={({ pressed }) => ({
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 5,
                              paddingHorizontal: 10,
                              paddingVertical: 6,
                              borderRadius: 8,
                              borderWidth: 1,
                              borderColor: active ? colors.accent : colors.border,
                              backgroundColor: active || pressed ? colors.surface2 : colors.surface1,
                            })}
                          >
                            <Icon name={control.key === "fast_mode" ? "Zap" : "ToggleRight"} size={14}
                              color={active ? colors.accent : colors.foregroundMuted} />
                            <Text style={{
                              color: active ? colors.foreground : colors.foregroundMuted,
                              fontSize: 12.5,
                              fontWeight: active ? "600" : "400",
                            }}>
                              {controlLabel}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                ) : null}
                <PullError
                  theme={theme}
                  error={providerControlsQuery.error?.message ?? projectRoot.error?.message}
                  retry={() => {
                    if (projectRoot.error) void projectRoot.refetch();
                    else void providerControlsQuery.refetch();
                  }}
                />
                <PullError theme={theme} error={providers.error?.message} retry={() => { void providers.refetch(); }} />
                {providers.isSuccess && !providerOptions.length ?
                  <Notice theme={theme} tone="warning" message="当前 daemon 没有可用的 Agent 模型。" /> : null}
                <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 18 }}>
                  {linked ? "在已关联工作区启动，不切换分支。" : "从所选基准分支创建独立工作区。"}Agent 将收到 ISSUE 标题、链接和正文摘录。
                </Text>
                <PullError theme={theme} error={action.error?.message} />
                <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
                  <ActionButton theme={theme} label="取消" disabled={busy} onPress={() => setStartOpen(false)} />
                  <ActionButton theme={theme} variant="primary" icon="Play" label={busy ? "正在启动…" : "确认启动 Agent"}
                    disabled={busy || !canStart || !providerOptions.some((option) => option.value === chosenProvider)}
                    onPress={() => action.mutate({
                      mode: linked ? "linked-agent" : "agent",
                      base: linkedBranch || chosenBase,
                      provider: chosenProvider,
                      ...(chosenThinkingId ? { thinkingOptionId: chosenThinkingId } : {}),
                      ...(chosenModeId ? { modeId: chosenModeId } : {}),
                      ...(providerOptionsPayload ? { providerOptions: providerOptionsPayload } : {}),
                    })} />
                </View>
              </Modal.Content>
            </Modal>
          ) : null}

          {started ? (
            <Notice
              theme={theme}
              tone="success"
              title={started.kind === "link" ? "已关联到当前工作区" : started.kind === "workspace" ? "工作区已创建" : "Agent 已就绪"}
              message={started.kind === "link"
                ? `ISSUE #${issue.number} 已关联当前工作区`
                : started.workspace ? started.workspace.title : "操作已完成"}
              action={(
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  {started.agentId && navigation ? (
                    <ActionButton
                      theme={theme}
                      small
                      variant="primary"
                      icon="Bot"
                      label="打开 Agent"
                      onPress={() => navigation.openAgent({ agentId: started.agentId as string })}
                    />
                  ) : null}
                  {started.workspace && navigation ? (
                    <ActionButton
                      theme={theme}
                      small
                      icon="FolderGit2"
                      label="打开工作区"
                      onPress={() => navigation?.openWorkspace({ workspaceId: started.workspace!.id })}
                    />
                  ) : null}
                </View>
              )}
            />
          ) : null}

          {issue.related.length > 0 && (
            <View style={{ gap: 6, paddingTop: 2 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Icon name="Activity" size={14} color={colors.foregroundMuted} />
                <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>动态关联的工作区</Text>
              </View>
              <Text style={{ color: colors.foregroundMuted, fontSize: 11.5, lineHeight: 16 }}>
                以下工作区的提交引用了 #{issue.number}，打开查看不会改变当前绑定。
              </Text>
              <View style={{ gap: 6 }}>
                {issue.related.map((workspace) => (
                  <Pressable
                    key={workspace.id}
                    accessibilityRole="button"
                    accessibilityLabel={`打开动态关联工作区 ${workspace.title}`}
                    disabled={!navigation}
                    onPress={() => navigation?.openWorkspace({ workspaceId: workspace.id })}
                    style={({ pressed }) => ({
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 7,
                      paddingHorizontal: 10,
                      paddingVertical: 8,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: colors.border,
                      backgroundColor: pressed ? colors.surface2 : colors.surface0,
                      opacity: navigation ? 1 : 0.5,
                    })}
                  >
                    <Icon name="FolderGit2" size={14} color={colors.foregroundMuted} />
                    <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 12.5, flex: 1 }}>{workspace.title}</Text>
                    <Icon name="ChevronRight" size={13} color={colors.foregroundMuted} />
                  </Pressable>
                ))}
              </View>
            </View>
          )}
        </View>
      </SectionCard>

      <PullError theme={theme} error={action.error?.message} />
      <PullError theme={theme} error={unlink.error?.message} />
      <PullError theme={theme} error={update.error?.message} />

      <View>
        <View style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 7,
          paddingVertical: 10,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        }}>
          <Icon name="MessageSquare" size={14} color={colors.foregroundMuted} />
          <Text style={{ color: colors.foreground, fontSize: 13.5, fontWeight: "600" }}>讨论</Text>
          <CountBadge theme={theme} label={commentCount} />
          {comments.isFetching && !comments.isFetchingNextPage ? <SpinnerText theme={theme} text="读取中…" /> : null}
        </View>

        <View style={{ paddingVertical: 14, gap: 14 }}>
          <PullError
            theme={theme}
            error={retainedCommentError ? undefined : commentError}
            retry={comments.isFetching ? undefined : () => { void comments.refetch(); }}
          />
          {comments.isLoading && !comments.data ? <SpinnerText theme={theme} text="正在读取讨论…" /> : null}
          {comments.isSuccess && !comments.hasNextPage && commentItems.length === 0 ? (
            <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>还没有讨论，写下第一条评论。</Text>
          ) : null}
          {commentItems.map((comment) => {
            const commentTime = formatRelativeTime(comment.createdAt);
            return (
              <View key={comment.id} style={{ flexDirection: "row", alignItems: "flex-start", gap: 9 }}>
                <Avatar theme={theme} name={comment.author} size={24} />
                <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>{comment.author}</Text>
                    {author && comment.author === author ? <StatusPill theme={theme} label="作者" tone="muted" /> : null}
                    {commentTime ? <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>{commentTime}</Text> : null}
                  </View>
                  <CnbMarkdown theme={theme}>{comment.body}</CnbMarkdown>
                </View>
              </View>
            );
          })}
          {retainedCommentError && comments.isFetchingNextPage ? (
            <SpinnerText theme={theme} text="正在重试加载更多评论…" />
          ) : retainedCommentError ? (
            <PullError
              theme={theme}
              error={`加载更多评论失败：${commentError}`}
              retry={comments.isFetching ? undefined : loadMoreComments}
            />
          ) : comments.hasNextPage && comments.isSuccess ? (
            <ActionButton theme={theme} small
              label={comments.isFetchingNextPage ? "正在加载更多评论…" : "加载更多评论"}
              disabled={comments.isFetching}
              onPress={loadMoreComments} />
          ) : null}

          <View style={{ gap: 8, paddingTop: 4, borderTopWidth: 1, borderTopColor: colors.border }}>
            <PullInput
              theme={theme}
              accessibilityLabel="添加评论"
              placeholder="添加评论，支持 Markdown…"
              value={commentText}
              onChangeText={(value) => {
                saveDraft({ body: value, attempt: commentDraft.attempt, pending: false });
                setCommentNotice("");
              }}
              multiline
              maxLength={20000}
              editable={!commentDraft.pending}
            />
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
              <View style={{ flex: 1, minWidth: 140 }}>
                {commentNotice ? (
                  <Text style={{ color: colors.statusSuccess, fontSize: 12 }}>{commentNotice}</Text>
                ) : (
                  <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>
                    将以 @{username} 的身份发布到 CNB
                  </Text>
                )}
              </View>
              <ActionButton
                theme={theme}
                variant="primary"
                icon="Send"
                label={commentDraft.pending ? "发布中" : commentDraft.error ? "重试评论" : "评论"}
                disabled={!commentText.trim() || commentDraft.pending || !readableComments}
                onPress={() => {
                  const body = commentText.trim();
                  if (!body) return;
                  setCommentNotice("");
                  const attempt = commentDraft.attempt?.body === body ? commentDraft.attempt : { body, id: newRequestId() };
                  saveDraft({ body: commentText, attempt, pending: true });
                  submitComment.mutate(attempt);
                }}
              />
            </View>
            <PullError theme={theme} error={commentDraft.error} />
          </View>
        </View>
      </View>
    </View>
  );
}
