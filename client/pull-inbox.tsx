import { useEffect, useState, type ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { openExternalUrl, useRpc, type PluginScreenProps, type PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { Icon, SettingsSelect, SidebarRow } from "@getpaseo/plugin/client/ui";
import { useOpenCnbDetail } from "./cnb-links";
import { parseCnbLink, cnbLinkTitle } from "../shared/links";
import { inboxIssue } from "../shared/cnb";
import type { pullInbox } from "../shared/pulls";
import { InboxCountBadge, useInboxCount } from "./inbox-count-badge";
import { classifyFailure, splitRepoPath, type InboxOrder } from "./inbox-helpers";
import { useInboxPages } from "./use-inbox-pages";
import { CnbAccount, usePageRequest } from "./settings";
import { PullDetail, useReviewDrafts } from "./pull";
import { IssueDetail } from "./issue-detail";
import {
  ActionButton, CountBadge, EmptyState, IconButton, Notice, PullError, SearchField, SectionCard, SegmentedTabs,
  SpinnerText, StatusPill, TriageRow,
} from "./pull-ui";

type Kind = RpcInput<typeof pullInbox>["kind"];
type InboxData = RpcOutput<typeof pullInbox>;
type InboxRepo = InboxData["repositories"][number];
type InboxItem = InboxRepo["items"][number];

type SelectedIssue = { resource: "issues"; repositoryId: string; projectId: string; repository: string; number: string; item?: InboxItem };
type SelectedPull = { resource: "pulls"; repositoryId: string; repository: string; number: string; workspaceId?: string; item?: InboxItem };
type Selected = SelectedIssue | SelectedPull;

const filters = [
  { value: "all", label: "全部", short: "全部" },
  { value: "assigned", label: "分配给我", short: "分配给我" },
  { value: "review", label: "待我评审", short: "待评审" },
  { value: "authored", label: "我创建的 PR", short: "我创建的" },
] as const;

type Category = "all" | "issues" | "pulls";
const categories = [
  { value: "all", label: "全部类型" }, { value: "issues", label: "开放 ISSUE" }, { value: "pulls", label: "开放 PR" },
] as const;
const orders = [
  { value: "recent", label: "最近更新" }, { value: "old", label: "最早更新" }, { value: "comments", label: "评论最多" },
] as const;

function selection(repo: InboxRepo, item: InboxItem): Selected {
  const common = { repository: repo.path, repositoryId: repo.id, number: item.number, item };
  return item.resource === "issues"
    ? { ...common, resource: "issues", projectId: repo.projectId }
    : { ...common, resource: "pulls", workspaceId: repo.workspaceId ?? undefined };
}

function selectionKey(resource: "issues" | "pulls", repository: string, number: string) {
  return `${resource}:${repository}:${number}`;
}

export function CnbInboxEntry({ host, theme, currentScreen, openScreen, openPopover }: PluginSidebarItemProps) {
  const { badge } = useInboxCount(host.id);
  const openInbox = () => openScreen({ screenId: "inbox" });
  return <SidebarRow icon="Inbox" active={currentScreen?.screenId === "inbox"} onPress={openInbox}
    trailing={badge && <InboxCountBadge badge={badge} theme={theme} openInbox={openInbox} openPopover={openPopover} />} />;
}

export function CnbInboxScreen(props: PluginScreenProps) {
  return <CnbAccount hostId={props.host.id} theme={props.theme}><Inbox {...props} /></CnbAccount>;
}

function Inbox(props: PluginScreenProps) {
  const { theme, host, layout, navigation } = props;
  const cache = useQueryClient();
  const [width, setWidth] = useState<number>();
  const compact = layout.compact || (width !== undefined && width < 800);
  const listWidth = Math.max(350, Math.min(420, (width ?? 1100) * 0.36));
  const colors = theme.colors;
  const [kind, setKind] = useState<Kind>("all");
  const [category, setCategory] = useState<Category>("all");
  const [repoFilter, setRepoFilter] = useState("");
  const [order, setOrder] = useState<InboxOrder>("recent");
  const [showFilters, setShowFilters] = useState(false);
  const requestKind = kind === "all" ? category : kind;
  const [filterText, setFilterText] = useState("");
  const openLink = useOpenCnbDetail();
  const reference = parseCnbLink(filterText);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const review = useReviewDrafts();

  const { query, inbox, username, changedAccount, visible: visibleRepositories, load } =
    useInboxPages(host.id, requestKind, repoFilter, reference ? "" : filterText, order);
  useEffect(() => {
    if (changedAccount) setSelectedKey(null);
  }, [changedAccount]);

  const empty = kind === "all" ? "暂无开放的待办。"
    : kind === "assigned" ? "没有分配给你的开放 ISSUE。"
    : kind === "review" ? "没有待你评审的 PR。" : "没有你创建的开放 PR。";
  const filtered = Boolean(repoFilter || category !== "all" || order !== "recent");
  const searching = Boolean(filterText.trim() || repoFilter);
  const repositories = inbox?.repositories ?? [];
  const shownRepositories = visibleRepositories.filter((repo) => repo.error || repo.items.length || repo.hasMore || repo.pageError);
  const totalCount = visibleRepositories.reduce((sum, repo) => sum + repo.items.length, 0);
  const partial = visibleRepositories.some((repo) => repo.hasMore || repo.error || repo.pageError);
  const topError = query.error?.message;
  // Derive the selection from authorized, visible rows. Do not persist a second copy of private data.
  const flat = visibleRepositories.flatMap((repo) => collapsed[repo.path] ? [] : repo.navigable.map((item) => ({ repo, item })));
  const index = flat.findIndex(({ repo, item }) => selectionKey(item.resource, repo.id, item.number) === selectedKey);
  const selectedIndex = index < 0 && !compact && flat.length ? 0 : index;
  const active = flat[selectedIndex];
  const selected = active ? selection(active.repo, active.item) : null;
  const previous = selectedIndex > 0 ? flat[selectedIndex - 1] : undefined;
  const next = selectedIndex >= 0 ? flat[selectedIndex + 1] : undefined;

  function openItem(repo: InboxRepo, item: InboxItem) {
    setSelectedKey(selectionKey(item.resource, repo.id, item.number));
  }
  function closeDetail() {
    setExpanded(false);
    setSelectedKey(null);
  }
  function resetFilters() {
    setFilterText("");
    setRepoFilter("");
    setOrder("recent");
    setCategory("all");
    closeDetail();
  }
  async function refreshInbox() {
    await Promise.all([
      cache.invalidateQueries({ queryKey: ["cnb", host.id, "inbox"] }),
      cache.invalidateQueries({ queryKey: ["cnb", host.id, "inbox-issue"] }),
      cache.invalidateQueries({ queryKey: ["cnb", host.id, "issue-comments"] }),
    ]);
  }
  function changeKind(value: Kind) {
    setKind(value);
    setCategory("all");
    closeDetail();
    setFilterText("");
  }

  const inset = compact ? 14 : 17;

  const refreshButton = (
    <IconButton theme={theme} icon="RefreshCw" label={query.isFetching ? "正在刷新待办" : "刷新待办"}
      disabled={query.isFetching} onPress={() => { void refreshInbox(); }} />
  );

  const listPane = (
    <View style={{
      flex: 1,
      minWidth: 0,
      minHeight: 0,
      borderRightWidth: compact ? 0 : 1,
      borderRightColor: colors.border,
      backgroundColor: colors.surface0,
    }}>
      <View style={{
        flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: inset, paddingVertical: 8,
        borderBottomWidth: 1, borderBottomColor: colors.border,
      }}>
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: colors.statusSuccess }} />
        <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 12.5, flex: 1 }}>@{username}</Text>
        {inbox ? <CountBadge theme={theme} label={`${partial ? "已显示 " : ""}${totalCount} 项`} /> : null}
        {refreshButton}
      </View>
      <View style={{ paddingHorizontal: inset, paddingTop: 12, gap: 10 }}>
        <SegmentedTabs
          theme={theme}
          value={kind}
          options={filters.map((option) => ({
            value: option.value,
            label: compact || listWidth < 410 ? option.short : option.label,
          }))}
          onChange={changeKind}
          fullWidth
        />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <SearchField
            theme={theme}
            value={filterText}
            onChangeText={(value) => { setFilterText(value); closeDetail(); }}
            onSubmitEditing={() => { if (reference) openLink(reference); }}
            placeholder="筛选标题、#编号、作者、标签或粘贴链接…"
            accessibilityLabel="筛选待办"
            style={{ flex: 1 }}
          />
          <IconButton theme={theme} icon="ListFilter" label="仓库、类型与排序" size={32}
            active={showFilters || filtered} onPress={() => setShowFilters(!showFilters)} />
        </View>
        {showFilters ? (
          <SectionCard theme={theme} padding={9}>
            <View style={{ gap: 8 }}>
              <SettingsSelect
                label="仓库"
                options={[{ value: "", label: "全部仓库" }, ...repositories.map((repo) => ({ value: repo.id, label: repo.path }))]}
                value={repoFilter}
                onValueChange={(value) => { setRepoFilter(value); closeDetail(); }}
              />
              {kind === "all" ? <SegmentedTabs theme={theme} value={category} options={categories} fullWidth
                onChange={(value) => { setCategory(value); closeDetail(); }} /> : null}
              <SegmentedTabs<InboxOrder> theme={theme} value={order} options={orders} onChange={setOrder} fullWidth />
              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                <ActionButton theme={theme} small label="重置筛选" onPress={resetFilters} />
                <ActionButton theme={theme} small variant="primary" label="完成" onPress={() => setShowFilters(false)} />
              </View>
            </View>
          </SectionCard>
        ) : null}
        {reference ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 12, flex: 1 }}>{reference.repository}</Text>
            <ActionButton theme={theme} small variant="primary" label={`打开 ${cnbLinkTitle(reference)}`} onPress={() => openLink(reference)} />
          </View>
        ) : searching && !showFilters ? (
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 11.5, flex: 1 }}>
              {partial ? "已显示 " : ""}{totalCount} 项 · {filterText.trim() || visibleRepositories[0]?.path || "筛选结果"}
            </Text>
            <ActionButton theme={theme} small subtle icon="X" label="清除" onPress={resetFilters} />
          </View>
        ) : null}
      </View>

      <ScrollView
        style={{ flex: 1, minHeight: 0 }}
        contentContainerStyle={{ paddingHorizontal: inset, paddingTop: 8, paddingBottom: 18, gap: 14 }}
      >
        <PullError theme={theme} error={topError} retry={query.error ? () => { void query.refetch(); } : undefined} />

        {inbox?.discoveryIssues.map((project) => (
          <Notice
            key={project.projectId}
            theme={theme}
            tone="warning"
            title={project.title}
            message={project.error}
            action={project.workspaceId && navigation ? (
              <ActionButton
                theme={theme}
                small
                label="打开工作区"
                onPress={() => project.workspaceId && navigation.openWorkspace({ workspaceId: project.workspaceId })}
              />
            ) : undefined}
          />
        ))}

        {query.isFetching && !inbox && !query.error ? (
          <View style={{ paddingVertical: 18, alignItems: "center" }}>
            <SpinnerText theme={theme} text="正在读取 CNB 待办…" />
          </View>
        ) : null}

        {inbox && inbox.repositories.length === 0 && inbox.discoveryIssues.length === 0 ? (
          <EmptyState
            theme={theme}
            icon="Inbox"
            title="尚未发现 CNB 仓库"
            message="Paseo 项目中未发现 CNB 仓库。可在工作区 CNB 面板配置 Git remote 或填写仓库链接。"
          />
        ) : null}

        {inbox && shownRepositories.length === 0 && inbox.repositories.length > 0 ? (
          <EmptyState
            theme={theme}
            icon={searching ? "Search" : "Inbox"}
            title={searching ? "没有匹配的待办" : "暂无待办"}
            message={searching ? "调整关键词，或清除筛选查看全部条目。" : empty}
            action={searching ? <ActionButton theme={theme} small icon="X" label="清除筛选" onPress={resetFilters} /> : undefined}
          />
        ) : null}

        {shownRepositories.map((repo) => {
          const { org, name } = splitRepoPath(repo.path);
          const isCollapsed = Boolean(collapsed[repo.path]);
          const failure = repo.error ? classifyFailure(repo.error) : null;
          return (
            <View key={repo.path} style={{ gap: 6 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${isCollapsed ? "展开" : "折叠"}仓库 ${repo.path}`}
                accessibilityState={{ expanded: !isCollapsed }}
                onPress={() => setCollapsed((current) => ({ ...current, [repo.path]: !current[repo.path] }))}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  paddingVertical: 2,
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
                  <Icon name={isCollapsed ? "ChevronRight" : "ChevronDown"} size={13} color={colors.foregroundMuted} />
                  <Icon name="BookMarked" size={13} color={colors.foregroundMuted} />
                  <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 12.5 }}>
                    {org ? <Text style={{ color: colors.foregroundMuted }}>{org}</Text> : null}
                    <Text style={{ color: colors.foreground, fontWeight: "600" }}>{name}</Text>
                  </Text>
                  {!repo.error ? <CountBadge theme={theme} label={repo.more ? `${repo.items.length}+` : repo.count} /> : null}
                </View>
                {!compact && failure ? (
                  <StatusPill theme={theme} label={failure.title} tone="danger" />
                ) : null}
              </Pressable>

              {isCollapsed ? null : repo.error ? (
                <Notice
                  theme={theme}
                  tone="danger"
                  title={failure?.title ?? "读取失败"}
                  message={repo.error}
                  action={<ActionButton theme={theme} small icon="RefreshCw" label={repo.loading ? "正在重试…" : "重试"}
                    disabled={repo.loading || query.isFetching} onPress={() => { void load(repo, false); }} />}
                />
              ) : repo.items.length ? (
                <SectionCard theme={theme}>
                  {repo.items.map((item, index) => (
                    <TriageRow
                      key={`${item.resource}:${item.number}`}
                      item={item}
                      resource={item.resource}
                      theme={theme}
                      compact={compact}
                      first={index === 0}
                      selected={active?.repo.id === repo.id && active.item === item}
                      external={item.resource === "pulls" && !repo.workspaceId}
                      onPress={() => openItem(repo, item)}
                    />
                  ))}
                </SectionCard>
              ) : null}
              {!isCollapsed && !repo.error && repo.hasMore ? (
                repo.loading || (repo.scan && !repo.pageError) ? (
                  <View style={{ alignItems: "center", paddingVertical: 6 }}>
                    <SpinnerText theme={theme} text={filterText.trim() ? "正在搜索后续页…" :
                      order !== "recent" ? "正在读取后续页并排序…" : "正在加载更多…"} />
                  </View>
                ) : repo.pageError ? (
                  <Notice theme={theme} tone="warning" title={`第 ${repo.pageKeys.length + 1} 页加载失败`}
                    message={repo.pageError}
                    action={<ActionButton theme={theme} small icon="RefreshCw" label="重试"
                      disabled={query.isFetching} onPress={() => { void load(repo, !repo.scan); }} />} />
                ) : (
                  <ActionButton theme={theme} small subtle icon="ChevronDown" label="加载更多"
                    accessibilityLabel={`加载更多待办 ${repo.path}`} disabled={query.isFetching}
                    onPress={() => { void load(repo, true); }} />
                )
              ) : null}
            </View>
          );
        })}
      </ScrollView>
    </View>
  );

  let detailPane: ReactNode = null;
  if (selected) {
    const item = selected.item;
    const repoParts = splitRepoPath(selected.repository);
    detailPane = (
      <View style={{ flex: 1, minWidth: 0, minHeight: 0, backgroundColor: colors.surface0 }}>
        <View style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          paddingHorizontal: compact ? 12 : 20,
          paddingVertical: 8,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
          flexWrap: "wrap",
        }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 7, flex: 1, minWidth: 0 }}>
            {compact ? (
              <ActionButton theme={theme} small icon="ChevronLeft" label="返回待办" onPress={closeDetail} />
            ) : (
              <>
                <Icon name="BookMarked" size={14} color={colors.foregroundMuted} />
                <Text numberOfLines={1} style={{ fontSize: 12.5, flexShrink: 1 }}>
                  <Text style={{ color: colors.foregroundMuted }}>{repoParts.org}</Text>
                  <Text style={{ color: colors.foreground, fontWeight: "600" }}>{repoParts.name}</Text>
                </Text>
              </>
            )}
            {compact ? (
              <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 12, flexShrink: 1 }}>
                {selected.repository}
              </Text>
            ) : null}
          </View>
          {compact ? refreshButton : (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              {expanded ? refreshButton : null}
              <IconButton
                theme={theme}
                icon="ChevronUp"
                label="上一条"
                disabled={!previous}
                onPress={() => { if (previous) openItem(previous.repo, previous.item); }}
              />
              <IconButton
                theme={theme}
                icon="ChevronDown"
                label="下一条"
                disabled={!next}
                onPress={() => { if (next) openItem(next.repo, next.item); }}
              />
              <IconButton
                theme={theme}
                icon={expanded ? "Minimize2" : "Maximize2"}
                label={expanded ? "收起详情，返回列表" : "展开详情"}
                active={expanded}
                onPress={() => setExpanded(!expanded)}
              />
            </View>
          )}
        </View>

        <ScrollView
          key={selectionKey(selected.resource, active.repo.id, selected.number)}
          style={{ flex: 1, minHeight: 0 }}
          contentContainerStyle={{
            width: "100%",
            maxWidth: 892,
            alignSelf: "center",
            paddingHorizontal: compact ? 14 : 24,
            paddingTop: 14,
            paddingBottom: 36,
          }}
        >
          {selected.resource === "issues" ? (
            <InboxIssueDetail
              key={`${selected.projectId}:${selected.repository}:${selected.number}`}
              hostId={host.id}
              theme={theme}
              selection={selected}
              meta={item}
              navigation={navigation}
              onChanged={refreshInbox}
            />
          ) : selected.workspaceId ? (
            <PullDetail
              key={`${selected.workspaceId}:${selected.repository}:${selected.number}`}
              target={{ workspaceId: selected.workspaceId, repositoryId: selected.repositoryId, repository: selected.repository, number: selected.number }}
              host={host}
              theme={theme}
              layout={layout}
              navigation={navigation}
              {...review}
            />
          ) : (
            <ExternalPullDetail theme={theme} item={item} repository={selected.repository} number={selected.number} />
          )}
        </ScrollView>
      </View>
    );
  } else if (!compact) {
    detailPane = (
      <View style={{ flex: 1, minWidth: 0, alignItems: "center", justifyContent: "center", padding: 24 }}>
        <EmptyState
          theme={theme}
          icon="Inbox"
          title="选择一条待办"
          message="在左侧选择 ISSUE 或 PR，查看正文、关联工作区和评审信息。"
        />
      </View>
    );
  }

  return (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={{ flex: 1, minHeight: 0, backgroundColor: colors.surface0 }}>
      <View style={{ flex: 1, minHeight: 0, flexDirection: compact ? "column" : "row" }}>
        <View style={{
          flex: compact ? 1 : undefined,
          width: compact ? undefined : listWidth,
          minHeight: 0,
          display: (compact || expanded) && selected ? "none" : "flex",
        }}>
          {listPane}
        </View>
        {compact && detailPane ? (
          <View style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.surface0 }}>
            {detailPane}
          </View>
        ) : detailPane}
      </View>
    </View>
  );
}

export function InboxIssueDetail({ hostId, theme, selection, meta, navigation, onChanged }: {
  hostId: string;
  theme: PluginScreenProps["theme"];
  selection: SelectedIssue;
  meta?: InboxItem;
  navigation: PluginScreenProps["navigation"];
  onChanged(): Promise<void>;
}) {
  const read = useRpc(inboxIssue);
  const { request, username } = usePageRequest();
  const { projectId, repository, repositoryId, number } = selection;
  const queryKey = ["cnb", hostId, "inbox-issue", projectId, repositoryId, repository, number, username] as const;
  const query = useQuery({
    queryKey,
    queryFn: () => request((username) => read({ projectId, number, repository, repositoryId, username })),
    retry: false,
  });
  const issue = query.isSuccess ? query.data : undefined;
  if (query.isFetching && !issue) {
    return <SpinnerText theme={theme} text="正在加载 ISSUE 详情…" />;
  }
  if (!issue) {
    return (
      <PullError
        theme={theme}
        error={query.error?.message ?? "未读取到 ISSUE 详情"}
        retry={() => { void query.refetch(); }}
      />
    );
  }
  return (
    <IssueDetail
      theme={theme}
      hostId={hostId}
      issue={issue}
      meta={meta}
      context={{
        projectId,
        repository,
        repositoryId: issue.repositoryId,
        commentScope: { scope: "project", projectId },
        canUnlink: Boolean(issue.workspace),
      }}
      navigation={navigation}
      onChanged={onChanged}
      onRetry={() => { void query.refetch(); }}
    />
  );
}

function ExternalPullDetail({ theme, item, repository, number }: {
  theme: PluginScreenProps["theme"];
  item?: InboxItem;
  repository: string;
  number: string;
}) {
  const [error, setError] = useState("");
  const colors = theme.colors;
  return (
    <View style={{ gap: 12 }}>
      <SectionCard theme={theme} padding={14}>
        <View style={{ gap: 10 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <Icon name="GitPullRequest" size={15} color={item?.draft ? colors.foregroundMuted : colors.accent} />
            <Text style={{ color: colors.foregroundMuted, fontSize: 12.5, fontFamily: "monospace" }}>#{number}</Text>
            {item?.state ? (
              <StatusPill theme={theme} label={item.state === "open" ? "开放" : item.state} tone={item.state === "open" ? "success" : "muted"} dot />
            ) : null}
            {item?.draft ? <StatusPill theme={theme} label="草稿" tone="muted" /> : null}
            {item?.labels?.map((label, index) => (
              <StatusPill key={index} theme={theme} label={label.name} tone="muted" />
            ))}
          </View>
          <Text accessibilityRole="header" style={{ color: colors.foreground, fontWeight: "600", fontSize: 17, lineHeight: 24 }}>
            {item?.title ?? `CNB PR #${number}`}
          </Text>
          <Notice
            theme={theme}
            tone="info"
            title="这个仓库暂无已关联的 Paseo 工作区"
            message={`无法在面板中读取 ${repository} 的 PR 差异、检查或提交评审。请先在项目工作区完成 CNB 仓库配对，或直接在 CNB 查看。`}
            action={(
              <ActionButton
                theme={theme}
                small
                variant="primary"
                label="在 CNB 打开"
                trailingIcon="ExternalLink"
                disabled={!item?.url}
                onPress={() => {
                  if (!item?.url) return;
                  setError("");
                  void openExternalUrl(item.url).catch((failure: unknown) => setError(
                    failure instanceof Error ? failure.message : String(failure),
                  ));
                }}
              />
            )}
          />
        </View>
      </SectionCard>
      <PullError theme={theme} error={error} />
    </View>
  );
}
