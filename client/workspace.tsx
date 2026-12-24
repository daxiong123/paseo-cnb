import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRpc, useSettings, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { getItem, hasCnbRemote, inspectRepository, issueAction, listItems, number, preferences, workspaceContext } from "../shared/cnb";
import { useOpenCnbDetail } from "./cnb-links";
import { parseCnbLink, cnbLinkTitle } from "../shared/links";
import { ActivityPanel } from "./activity";
import { CurrentPullPanel } from "./current-pull";
import { IssueDetail } from "./issue-detail";
import { canRetainPages, splitRepoPath } from "./inbox-helpers";
import { CnbAccount, usePageRequest } from "./settings";
import { PullDetail, useReviewDrafts } from "./pull";
import {
  ActionButton, EmptyState, IconButton, PullError, PullInput, SearchField, SectionCard, SegmentedTabs, SpinnerText, StatusPill,
  TriageRow,
} from "./pull-ui";
import type { RpcOutput } from "@getpaseo/plugin";

type Context = RpcOutput<typeof workspaceContext>;
type ListPage = RpcOutput<typeof listItems>;
type Panel = PluginWorkspacePanelProps;
type Tab = "issues" | "pulls" | "activity";

const resourceTabs = [
  { value: "issues", label: "ISSUE", icon: "CircleDot" },
  { value: "pulls", label: "PR", icon: "GitPullRequest" },
  { value: "activity", label: "动态", icon: "Activity" },
] as const;

function nextListPage(last: ListPage, pages: ListPage[], lastPage: number) {
  if (!last.more) return undefined;
  const previousNumbers = new Set(pages.slice(0, -1).flatMap((page) => page.items.map((item) => item.number)));
  return last.items.some((item) => !previousNumbers.has(item.number)) ? lastPage + 1 : undefined;
}

export function CnbWorkspacePanel(props: Panel) {
  return (
    <CnbAccount hostId={props.host.id} theme={props.theme}>
      <Workspace key={props.workspaceId} {...props} />
    </CnbAccount>
  );
}

function Workspace(props: Panel) {
  const { host, theme, layout, workspaceId } = props;
  const readContext = useRpc(workspaceContext);
  const inspect = useRpc(inspectRepository);
  const run = useRpc(issueAction);
  const settings = useSettings(preferences);
  const queryClient = useQueryClient();
  const [url, setUrl] = useState("");
  const [pairingOpen, setPairingOpen] = useState(false);
  const colors = theme.colors;

  const context = useQuery({
    queryKey: ["cnb", host.id, workspaceId, "context"],
    queryFn: () => readContext({ workspaceId }),
    retry: false,
  });
  const contextData = context.isSuccess ? context.data : undefined;

  const projectId = contextData?.projectId;
  const repo = contextData?.repository;
  const manual = projectId && settings.status === "ready" && Boolean(settings.values.projects[projectId]);
  const currentIssue = contextData?.issue;
  const staleIssue = currentIssue && !contextData?.repositoryError && currentIssue.repositoryId !== repo?.id ? currentIssue : null;

  const unlink = useMutation({
    mutationFn: (issue: NonNullable<Context["issue"]>) => run({
      action: "unlink", workspaceId, number: issue.number, repositoryId: issue.repositoryId,
    }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["cnb", host.id, workspaceId] }),
  });

  const pair = useMutation({
    async mutationFn(address: string | null) {
      if (!projectId || settings.status !== "ready") throw new Error("工作区或插件设置尚未就绪");
      const projects = { ...settings.values.projects };
      if (address === null) {
        delete projects[projectId];
      } else {
        if (repo && contextData?.issue) throw new Error("请先解除当前工作区的 ISSUE 关联");
        projects[projectId] = await inspect({ workspaceId, url: address });
      }
      const saved = await settings.save({ ...settings.values, projects }, settings.revision);
      if (!saved) throw new Error("未保存仓库配对。请查看设置错误或刷新后重试");
      await queryClient.invalidateQueries({ queryKey: ["cnb", host.id] });
      setUrl("");
      setPairingOpen(false);
    },
  });

  const error = context.error?.message
    ?? (settings.status === "invalid" || settings.status === "error" ? settings.error : null)
    ?? settings.saveError ?? pair.error?.message ?? unlink.error?.message ?? contextData?.repositoryError;
  const busy = pair.isPending || settings.saving;
  const repoParts = repo ? splitRepoPath(repo.path) : null;
  const showManualForm = !repo || (pairingOpen && !contextData?.issue);

  const header = (
    <>
      <PullError
        theme={theme}
        error={error}
        retry={context.error ? () => { void context.refetch(); } : undefined}
      />

      {context.isFetching && !contextData ? (
        <SectionCard theme={theme} padding={14}>
          <SpinnerText theme={theme} text="正在读取工作区…" />
        </SectionCard>
      ) : null}

      {contextData && settings.status === "ready" ? (
        <>
          <SectionCard theme={theme} padding={12}>
            <View style={{ gap: 10 }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 130 }}>
                  <Icon name="BookMarked" size={14} color={colors.foregroundMuted} />
                  {repoParts ? (
                    <Text numberOfLines={2} style={{ color: colors.foreground, fontSize: 13, flexShrink: 1 }}>
                      {repoParts.org ? <Text style={{ color: colors.foregroundMuted }}>{repoParts.org}</Text> : null}
                      <Text style={{ color: colors.foreground, fontWeight: "600" }}>{repoParts.name}</Text>
                    </Text>
                  ) : (
                    <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>
                      {contextData.remotes.length === 1 ? contextData.remotes[0] : "CNB 仓库未配对"}
                    </Text>
                  )}
                  {repo ? <StatusPill theme={theme} label={manual ? "手动选择" : "Git 识别"} tone="muted" /> : null}
                </View>

                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  {repo && !contextData.issue ? (
                    <IconButton
                      theme={theme}
                      icon="Settings2"
                      label={pairingOpen ? "收起" : "换仓库"}
                      active={pairingOpen}
                      disabled={busy}
                      onPress={() => setPairingOpen(!pairingOpen)}
                    />
                  ) : null}
                  <IconButton
                    theme={theme}
                    icon="RefreshCw"
                    label={context.isFetching ? "读取中" : "刷新"}
                    disabled={context.isFetching}
                    onPress={() => {
                      void queryClient.invalidateQueries({ queryKey: ["cnb", host.id, workspaceId] });
                      void queryClient.invalidateQueries({ queryKey: [hasCnbRemote.name, host.id, workspaceId] });
                      if (projectId && repo) {
                        void queryClient.invalidateQueries({ queryKey: ["cnb", host.id, "activity", projectId, repo.id] });
                      }
                    }}
                  />
                </View>
              </View>

              {staleIssue ? (
                <View style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  padding: 10,
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: colors.surface1,
                  flexWrap: "wrap",
                }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 160 }}>
                    <Icon name="AlertTriangle" size={14} color={colors.statusWarning} />
                    <Text style={{ color: colors.foreground, fontSize: 12.5, flex: 1 }}>
                      {staleIssue.path}#{staleIssue.number} 已脱离当前仓库配对
                    </Text>
                  </View>
                  <ActionButton
                    theme={theme}
                    variant="danger"
                    small
                    label={unlink.isPending ? "解除中" : "解除旧关联"}
                    disabled={unlink.isPending}
                    onPress={() => unlink.mutate(staleIssue)}
                  />
                </View>
              ) : null}

              {!repo && contextData.remotes.length > 1 && !contextData.repositoryError ? (
                <View style={{ gap: 6 }}>
                  <Text style={{ color: colors.foregroundMuted, fontSize: 12.5, lineHeight: 18 }}>
                    项目存在多个 CNB 远端，请选择此项目要使用的仓库：
                  </Text>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                    {contextData.remotes.map((remote) => (
                      <ActionButton
                        key={remote}
                        theme={theme}
                        small
                        icon="GitBranch"
                        label={remote}
                        disabled={busy}
                        onPress={() => pair.mutate(`https://cnb.cool/${remote}`)}
                      />
                    ))}
                  </View>
                </View>
              ) : null}

              {showManualForm ? (
                <View style={{ gap: 8, paddingTop: repo ? 4 : 0 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <PullInput
                      theme={theme}
                      autoCapitalize="none"
                      autoCorrect={false}
                      accessibilityLabel="CNB 仓库链接"
                      placeholder="https://cnb.cool/组织/仓库"
                      value={url}
                      onChangeText={setUrl}
                      style={{ flex: 1, minWidth: 170 }}
                    />
                    <ActionButton
                      theme={theme}
                      variant="primary"
                      small
                      label={busy ? "校验中" : "校验并选择"}
                      disabled={busy || !url.trim()}
                      onPress={() => pair.mutate(url.trim())}
                    />
                  </View>
                  <Text style={{ color: colors.foregroundMuted, fontSize: 11.5, lineHeight: 16 }}>
                    手动选择保存在此项目，项目内其他 worktree 共享。校验会读取仓库身份与 ISSUE/PR 权限。
                  </Text>
                  {manual ? (
                    <View style={{ alignSelf: "flex-start" }}>
                      <ActionButton
                        theme={theme}
                        small
                        icon="RotateCcw"
                        label="恢复从 Git 识别"
                        disabled={busy}
                        onPress={() => pair.mutate(null)}
                      />
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>
          </SectionCard>
        </>
      ) : null}
    </>
  );

  if (!repo || !contextData || settings.status !== "ready") {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: colors.surface0 }}
        contentContainerStyle={{ padding: layout.compact ? 12 : 16, gap: 12 }}>
        {header}
      </ScrollView>
    );
  }
  return (
    <RepositoryPanel
      key={JSON.stringify([host.id, workspaceId, contextData.projectId, repo.id, repo.path])}
      {...props}
      header={header}
      repository={repo.path}
      repositoryId={repo.id}
      repositoryContext={contextData}
      canShare={Boolean(currentIssue && !staleIssue)}
    />
  );
}

function RepositoryPanel(props: Panel & {
  repositoryContext: Context;
  repository: string;
  repositoryId: string;
  header: ReactNode;
  canShare: boolean;
}) {
  const { host, workspaceId, theme, layout, navigation, repositoryContext: context, repository, repositoryId, header, canShare } = props;
  const cache = useQueryClient();
  const list = useRpc(listItems);
  const { username, request } = usePageRequest();
  const readItem = useRpc(getItem);
  const [tab, setTab] = useState<Tab>("issues");
  const [search, setSearch] = useState("");
  const [keyword, setKeyword] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [searchError, setSearchError] = useState("");
  const review = useReviewDrafts();
  const colors = theme.colors;
  const [width, setWidth] = useState(0);
  const compact = layout.compact || (width > 0 && width < 440);
  const resource: "issues" | "pulls" = tab === "pulls" ? "pulls" : "issues";

  const openLink = useOpenCnbDetail();
  const searchText = search.trim();
  const exactNumber = number.safeParse(searchText.replace(/^#/, ""));
  const resourceLink = parseCnbLink(searchText);
  const isUrl = /:\/\//.test(searchText);
  const pullFilter = resource === "pulls" && !exactNumber.success && !isUrl ? searchText.toLocaleLowerCase() : "";
  const listEnabled = tab !== "activity" && selected === null;
  const listQuery = useInfiniteQuery({
    queryKey: ["cnb", host.id, workspaceId, "list", username, context.projectId, repositoryId, repository, resource, resource === "issues" ? keyword : ""],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => request((username) => list({
      workspaceId, repository, repositoryId, username, resource, page: pageParam, keyword: resource === "issues" ? keyword : "",
    })),
    getNextPageParam: nextListPage,
    enabled: listEnabled,
    retry: false,
  });
  const detail = useQuery({
    queryKey: ["cnb", host.id, workspaceId, "detail", context.projectId, repositoryId, repository, resource, selected],
    queryFn: () => request((username) => readItem({ workspaceId, repositoryId, repository, username, resource: "issues", number: number.parse(selected) })),
    enabled: selected !== null && tab === "issues",
    retry: false,
  });

  const retainedPageError = listQuery.isFetchNextPageError && canRetainPages(listQuery.error);
  const pages = listQuery.isSuccess || retainedPageError ? listQuery.data?.pages : undefined;
  const pageCount = pages?.length ?? 0;
  const items = useMemo(() => {
    const byNumber = new Map<string, ListPage["items"][number]>();
    for (const page of pages ?? []) {
      for (const item of page.items) {
        if (!byNumber.has(item.number)) byNumber.set(item.number, item);
      }
    }
    return byNumber;
  }, [pages]);
  const rows = [...items.values()].filter((item) => !pullFilter
    || item.title.toLocaleLowerCase().includes(pullFilter)
    || item.author?.toLocaleLowerCase().includes(pullFilter)
    || item.labels?.some((label) => label.name.toLocaleLowerCase().includes(pullFilter)));
  const noProgress = Boolean(pages?.[pageCount - 1]?.more && !listQuery.hasNextPage);
  const more = Boolean(pages && listQuery.hasNextPage);
  const searchingPulls = Boolean(pullFilter && more && !listQuery.error);
  const fetchNextPage = listQuery.fetchNextPage;
  useEffect(() => {
    if (listEnabled && searchingPulls && !listQuery.isFetching) {
      void fetchNextPage({ cancelRefetch: false });
    }
  }, [fetchNextPage, listEnabled, searchingPulls, listQuery.isFetching, pageCount]);

  function loadMore() {
    void fetchNextPage({ cancelRefetch: false });
  }

  function changeTab(next: Tab) {
    setTab(next);
    setSearch("");
    setKeyword("");
    setSelected(null);
    setSearchError("");
  }
  function openItem(resource: "issues" | "pulls", id: string) {
    setTab(resource);
    setSelected(id);
    setSearch("");
    setKeyword("");
    setSearchError("");
  }
  function runSearch() {
    setSearchError("");
    if (exactNumber.success) setSelected(exactNumber.data);
    else if (resourceLink) {
      if (resourceLink.repository === repository) openItem(resourceLink.resource, resourceLink.number);
      else openLink(resourceLink);
    } else if (isUrl) {
      setSearchError("请粘贴完整的 CNB ISSUE 或 PR 链接");
    } else if (resource === "issues") {
      setKeyword(searchText);
    }
  }
  async function refreshAfterIssueAction() {
    await Promise.all([
      cache.invalidateQueries({ queryKey: ["cnb", host.id, workspaceId, "list"] }),
      cache.invalidateQueries({ queryKey: ["cnb", host.id, workspaceId, "detail"] }),
      cache.invalidateQueries({ queryKey: ["cnb", host.id, "inbox-issue", context.projectId, repositoryId] }),
      cache.invalidateQueries({ queryKey: ["cnb", host.id, workspaceId, "context"] }),
      cache.invalidateQueries({ queryKey: ["cnb", host.id, workspaceId, "current-pull"] }),
      cache.invalidateQueries({ queryKey: ["cnb", host.id, "inbox"] }),
      cache.invalidateQueries({ queryKey: ["cnb", host.id, "issue-comments"] }),
    ]);
  }

  const tabs = (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
      <SegmentedTabs theme={theme} value={tab} options={resourceTabs} onChange={changeTab} fullWidth={compact} />
      {context.issue && context.issue.repositoryId === repositoryId && tab !== "activity" ? (
        <ActionButton
          theme={theme}
          small
          icon="CircleDot"
          label={`当前 ISSUE #${context.issue.number}`}
          onPress={() => { setTab("issues"); setSelected(context.issue?.number ?? null); }}
        />
      ) : null}
    </View>
  );

  const contentStyle = { padding: compact ? 12 : 16, gap: 12, paddingBottom: 28 };
  const listContent = (
    <>
      {header}
      {tab !== "activity" ? (
        <>
          <CurrentPullPanel {...props} repository={repository} repositoryContext={context} open={(id) => openItem("pulls", id)} openIssue={(id) => openItem("issues", id)} />
          {tabs}

          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <SearchField
              theme={theme}
              value={search}
              onChangeText={(next) => {
                setSearch(next);
                setSearchError("");
                if (!next.trim() && keyword) setKeyword("");
              }}
              onSubmitEditing={runSearch}
              accessibilityLabel={resource === "issues" ? "搜索 ISSUE" : "过滤 PR"}
              placeholder={resource === "issues" ? "ISSUE 编号、链接或关键词…" : "PR 编号、链接或标题…"}
              style={{ flex: 1, minWidth: 150 }}
            />
            {exactNumber.success ? (
              <ActionButton theme={theme} small variant="primary" label={`打开 #${exactNumber.data}`} onPress={runSearch} />
            ) : resourceLink ? (
              <ActionButton theme={theme} small variant="primary" label={`打开 ${cnbLinkTitle(resourceLink)}`} onPress={runSearch} />
            ) : resource === "issues" || isUrl ? (
              <ActionButton theme={theme} small icon="Search" label="搜索" onPress={runSearch} />
            ) : null}
          </View>

          <PullError theme={theme} error={searchError} />
          <PullError
            theme={theme}
            error={retainedPageError ? undefined : listQuery.error?.message}
            retry={listQuery.isFetching ? undefined : () => { void listQuery.refetch(); }}
          />

          {listQuery.isFetching && !pages ? <SpinnerText theme={theme} text="正在加载列表…" /> : null}

          {listQuery.isSuccess && !listQuery.isFetching && !more && !noProgress && rows.length === 0 ? (
            <EmptyState
              theme={theme}
              icon={resource === "issues" ? "CircleDot" : "GitPullRequest"}
              title="没有匹配结果"
              message={resource === "issues" && keyword ? `没有找到包含「${keyword}」的 ISSUE，可调整关键词。` : "可尝试其他关键词或编号。"}
            />
          ) : null}

          {rows.length > 0 ? (
            <SectionCard theme={theme}>
              {rows.map((item, index) => (
                <TriageRow
                  key={item.number}
                  item={item}
                  resource={resource}
                  theme={theme}
                  compact={compact}
                  first={index === 0}
                  selected={selected === item.number}
                  onPress={() => { setSearchError(""); setSelected(item.number); }}
                />
              ))}
            </SectionCard>
          ) : null}

          {searchingPulls ? <SpinnerText theme={theme} text={`正在搜索后续 PR · 已检查 ${pageCount} 页…`} /> : null}
          {retainedPageError && listQuery.isFetchingNextPage ? (
            <SpinnerText theme={theme} text={`正在重试第 ${pageCount + 1} 页…`} />
          ) : retainedPageError ? (
            <PullError
              theme={theme}
              error={`加载第 ${pageCount + 1} 页失败：${listQuery.error.message}`}
              retry={listQuery.isFetching ? undefined : loadMore}
            />
          ) : null}
          {noProgress ? (
            <PullError
              theme={theme}
              error={`第 ${pageCount} 页没有返回新条目，已停止继续加载。请刷新后重试。`}
              retry={listQuery.isFetching ? undefined : () => { void listQuery.refetch(); }}
            />
          ) : null}
          {more && !searchingPulls && !retainedPageError ? (
            <ActionButton
              theme={theme}
              small
              label={listQuery.isFetchingNextPage ? "正在加载更多…" : "加载更多"}
              disabled={listQuery.isFetching}
              onPress={loadMore}
            />
          ) : null}
        </>
      ) : null}

      {tab === "activity" ? (
        <>
          {tabs}
          <ActivityPanel
            repository={repository}
            host={host}
            workspaceId={workspaceId}
            theme={theme}
            navigation={navigation}
            projectId={context.projectId}
            repositoryId={repositoryId}
            share={context.shareUrl}
            canShare={canShare}
          />
        </>
      ) : null}
    </>
  );

  // Keep the list and the PR creation form mounted while a detail covers the panel.
  return (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={{ flex: 1, minHeight: 0, backgroundColor: colors.surface0 }}>
      <ScrollView style={{ flex: 1, display: selected === null ? "flex" : "none" }} contentContainerStyle={contentStyle}>
        {listContent}
      </ScrollView>
      {selected !== null ? (
        <View style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.surface0 }}>
          <View style={{
            flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8,
            paddingHorizontal: contentStyle.padding, paddingVertical: 8,
            borderBottomWidth: 1, borderBottomColor: colors.border,
          }}>
            <ActionButton theme={theme} small icon="ChevronLeft" label="返回列表" onPress={() => setSelected(null)} />
            <StatusPill theme={theme} label={`${tab === "issues" ? "ISSUE" : "PR"} #${selected}`} tone="muted" />
          </View>
          <ScrollView key={`${tab}:${selected}`} style={{ flex: 1 }} contentContainerStyle={contentStyle}>
            {tab === "issues" ? (
              <>
                {detail.isFetching && !detail.data ? <SpinnerText theme={theme} text="正在加载 ISSUE 详情…" /> : null}
                <PullError theme={theme} error={detail.error?.message} retry={() => { void detail.refetch(); }} />
                {detail.isSuccess ? (
                  <IssueDetail
                    key={`${repositoryId}:${selected}`}
                    theme={theme}
                    hostId={host.id}
                    meta={items.get(selected)}
                    issue={{
                      number: detail.data.number,
                      title: detail.data.title,
                      state: detail.data.state,
                      url: detail.data.url,
                      body: detail.data.body,
                      author: detail.data.author,
                      updatedAt: detail.data.updatedAt,
                      labels: detail.data.labels,
                      commentCount: detail.data.commentCount,
                      assignees: detail.data.assignees,
                      workspace: detail.data.workspace,
                      related: detail.data.related,
                      branches: context.branches,
                      base: context.branch && context.branches.includes(context.branch) ? context.branch : null,
                      workspaceError: null,
                    }}
                    context={{
                      projectId: context.projectId,
                      repository,
                      repositoryId,
                      commentScope: { scope: "workspace", workspaceId },
                      canUnlink: detail.data.workspace?.id === workspaceId,
                      currentWorkspace: {
                        workspaceId,
                        branch: context.branch,
                        issueBranch: context.issue?.branch,
                        canLink: !context.issue,
                        linkBlockedReason: context.issue
                          ? `当前工作区已关联 ISSUE #${context.issue.number}，请先解除旧关联`
                          : undefined,
                      },
                    }}
                    navigation={navigation}
                    onChanged={refreshAfterIssueAction}
                  />
                ) : null}
              </>
            ) : (
              <PullDetail
                key={`${repositoryId}:${selected}`}
                {...props}
                target={{ projectId: context.projectId, workspaceId, repository, repositoryId, number: number.parse(selected) }}
                {...review}
              />
            )}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}
