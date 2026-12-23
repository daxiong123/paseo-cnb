import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { openExternalUrl, useRpc, type PluginScreenProps, type PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { Icon, Markdown, SettingsSelect, SidebarRow } from "@getpaseo/plugin/client/ui";
import { type connection, createIssueWorkspace, inboxIssue, newRequestId } from "../shared/cnb";
import { pullInbox, pullOverview } from "../shared/pulls";
import { localizeState, matchesInboxFilter, splitRepoPath, tintColor } from "./inbox-helpers";
import { CnbAccount } from "./settings";
import { PullDetail } from "./pull";
import { ActionButton, monoFont, PullError, SectionCard, StatusPill, TriageRow } from "./pull-ui";

type Kind = RpcInput<typeof pullInbox>["kind"];
type InboxData = RpcOutput<typeof pullInbox>;
type InboxRepo = InboxData["repositories"][number];
type InboxItem = InboxRepo["items"][number];
type SelectedIssue = RpcInput<typeof inboxIssue>;
type Selected = (SelectedIssue & { resource: "issues" }) | (RpcInput<typeof pullOverview> & { resource: "pulls" });

const filters = [
  { value: "issues", label: "全部开放 ISSUE", short: "全部 ISSUE" },
  { value: "review", label: "待我评审", short: "待评审" },
  { value: "authored", label: "我创建的 PR", short: "我的 PR" },
  { value: "assigned", label: "分配给我的 ISSUE", short: "分配给我" },
] as const;

export function CnbInboxEntry({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return <SidebarRow icon="Inbox" active={currentScreen?.screenId === "inbox"}
    onPress={() => openScreen({ screenId: "inbox" })} />;
}

export function CnbInboxScreen(props: PluginScreenProps) {
  return <CnbAccount hostId={props.host.id} theme={props.theme}><Inbox {...props} /></CnbAccount>;
}

function Inbox(props: PluginScreenProps) {
  const { theme, host, layout, navigation } = props;
  const cache = useQueryClient();
  const read = useRpc(pullInbox);
  const [kind, setKind] = useState<Kind>("issues");
  const [page, setPage] = useState(1);
  const [filterText, setFilterText] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [selected, setSelected] = useState<Selected | null>(null);
  const [externalError, setExternalError] = useState("");

  const query = useQuery({
    queryKey: ["cnb", host.id, "inbox", kind, page],
    queryFn: () => read({ kind, page }),
    enabled: !selected,
    retry: false,
  });

  const username = cache.getQueryData<RpcOutput<typeof connection>>(["cnb", host.id, "connection"])?.username;
  const changedAccount = query.isSuccess && query.data.username !== username;
  useEffect(() => {
    if (changedAccount || query.error) {
      void cache.invalidateQueries({ queryKey: ["cnb", host.id, "connection"], exact: true }, { cancelRefetch: false });
    }
  }, [cache, host.id, changedAccount, query.error]);

  const inbox = query.isSuccess && !changedAccount ? query.data : undefined;
  const compact = layout.compact;
  const colors = theme.colors;
  const empty = kind === "issues" ? "本页没有开放 ISSUE。"
    : kind === "assigned" ? "本页没有分配给你的开放 ISSUE。" : "本页无待办。";

  const visibleRepositories = inbox?.repositories.map((repo) => ({
    ...repo,
    items: filterText.trim() ? repo.items.filter((item) => matchesInboxFilter(item, filterText)) : repo.items,
  })) ?? [];
  const totalCount = visibleRepositories.reduce((sum, repo) => sum + repo.items.length, 0);
  const hasMore = Boolean(inbox?.repositories.some((repo) => repo.more));
  const topError = query.error?.message ?? externalError;

  function openItem(repo: InboxRepo, item: InboxItem) {
    setExternalError("");
    const target = { repository: repo.path, number: item.number };
    if (item.resource === "issues") {
      setSelected({ ...target, projectId: repo.projectId, resource: "issues" });
    } else if (repo.workspaceId) {
      setSelected({ ...target, workspaceId: repo.workspaceId, resource: "pulls" });
    } else {
      void openExternalUrl(item.url).catch((error: unknown) => setExternalError(
        error instanceof Error ? error.message : String(error),
      ));
    }
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.surface0 }}
      contentContainerStyle={{
        paddingHorizontal: compact ? 14 : 24,
        paddingTop: compact ? 14 : 20,
        paddingBottom: 28,
        gap: 14,
        maxWidth: 880,
        width: "100%",
        alignSelf: "center",
      }}
    >
      {selected ? (
        <>
          <View style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            paddingBottom: 12,
            borderBottomWidth: 1,
            borderBottomColor: colors.border,
          }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="返回待办"
              onPress={() => setSelected(null)}
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 7,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: pressed ? colors.surface2 : colors.surface0,
              })}
            >
              <Icon name="ChevronLeft" size={14} color={colors.foreground} />
              <Text style={{ color: colors.foreground, fontSize: 12.5, fontWeight: "500" }}>返回待办</Text>
            </Pressable>
            <View style={{
              paddingHorizontal: 8,
              paddingVertical: 3,
              borderRadius: 6,
              backgroundColor: colors.surface1,
              maxWidth: "65%",
            }}>
              <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                {selected.repository} #{selected.number}
              </Text>
            </View>
          </View>
          {selected.resource === "pulls"
            ? <PullDetail {...props} target={selected} />
            : <InboxIssue {...props} selection={selected} />}
        </>
      ) : (
        <>
          {/* Header Row */}
          <View style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
          }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text
                accessibilityRole="header"
                style={{ color: colors.foreground, fontSize: compact ? 18 : 20, fontWeight: "600" }}
              >
                CNB 待办
              </Text>
              {inbox && (
                <View style={{
                  paddingHorizontal: 8,
                  paddingVertical: 2,
                  borderRadius: 999,
                  backgroundColor: colors.surface1,
                  borderWidth: 1,
                  borderColor: colors.border,
                }}>
                  <Text style={{ color: colors.foregroundMuted, fontSize: 11.5, fontWeight: "500" }}>
                    {totalCount} 项
                  </Text>
                </View>
              )}
            </View>

            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              {!compact && inbox?.username && (
                <View style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  paddingHorizontal: 10,
                  paddingVertical: 4,
                  borderRadius: 999,
                  backgroundColor: colors.surface1,
                  borderWidth: 1,
                  borderColor: colors.border,
                }}>
                  <View style={{
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: colors.statusSuccess,
                  }} />
                  <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>@{inbox.username}</Text>
                </View>
              )}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={query.isFetching ? "正在刷新待办" : "刷新待办"}
                disabled={query.isFetching}
                onPress={() => { void query.refetch(); }}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 7,
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: pressed ? colors.surface2 : colors.surface0,
                  opacity: query.isFetching ? 0.55 : 1,
                })}
              >
                <Icon name="RefreshCw" size={13} color={colors.foreground} />
                <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: "500" }}>
                  {query.isFetching ? "读取中" : "刷新"}
                </Text>
              </Pressable>
            </View>
          </View>

          {/* Segmented Filters + Quick Search */}
          <View style={{
            flexDirection: compact ? "column" : "row",
            alignItems: compact ? "stretch" : "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: compact ? "nowrap" : "wrap",
          }}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ flexGrow: 0 }}
              contentContainerStyle={{
                flexDirection: "row",
                alignItems: "center",
                gap: 2,
                padding: 3,
                borderRadius: 9,
                backgroundColor: colors.surface1,
                borderWidth: 1,
                borderColor: colors.border,
                flexGrow: compact ? 1 : 0,
              }}
            >
              {filters.map((option) => {
                const active = kind === option.value;
                return (
                  <Pressable
                    key={option.value}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      setKind(option.value);
                      setPage(1);
                      setFilterText("");
                      setExternalError("");
                    }}
                    style={({ pressed }) => ({
                      paddingHorizontal: compact ? 8 : 11,
                      paddingVertical: 5,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: active ? colors.border : "transparent",
                      backgroundColor: active ? colors.surface0 : pressed ? colors.surface2 : "transparent",
                      flex: compact ? 1 : undefined,
                      alignItems: "center",
                    })}
                  >
                    <Text style={{
                      color: active ? colors.foreground : colors.foregroundMuted,
                      fontSize: 12.5,
                      fontWeight: active ? "600" : "500",
                    }}>
                      {compact ? option.short : option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <View style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingHorizontal: 9,
              height: 32,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface0,
              minWidth: compact ? undefined : 210,
              flexGrow: compact ? 0 : 1,
              maxWidth: compact ? undefined : 280,
            }}>
              <Icon name="Search" size={13} color={colors.foregroundMuted} />
              <TextInput
                value={filterText}
                onChangeText={setFilterText}
                placeholder="筛选标题、#编号、作者或标签…"
                placeholderTextColor={colors.foregroundMuted}
                accessibilityLabel="筛选当前页待办"
                autoCapitalize="none"
                autoCorrect={false}
                style={{
                  flex: 1,
                  color: colors.foreground,
                  fontSize: 12.5,
                  paddingVertical: 0,
                }}
              />
              {filterText.length > 0 && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="清除筛选"
                  onPress={() => setFilterText("")}
                  hitSlop={6}
                >
                  <Icon name="X" size={13} color={colors.foregroundMuted} />
                </Pressable>
              )}
            </View>
          </View>

          {/* Top-level Error Banner */}
          {topError ? (
            <View
              accessibilityRole="alert"
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                paddingHorizontal: 12,
                paddingVertical: 10,
                borderRadius: 9,
                borderWidth: 1,
                borderColor: tintColor(colors.statusDanger, 0.3) ?? colors.statusDanger,
                backgroundColor: tintColor(colors.statusDanger, 0.08) ?? colors.surface1,
                flexWrap: "wrap",
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8, flex: 1, minWidth: 180 }}>
                <View style={{ marginTop: 1 }}>
                  <Icon name="AlertCircle" size={15} color={colors.statusDanger} />
                </View>
                <Text selectable style={{ color: colors.statusDanger, fontSize: 12.5, lineHeight: 18, flex: 1 }}>
                  {topError}
                </Text>
              </View>
              {query.error && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="重试读取待办"
                  onPress={() => { void query.refetch(); }}
                  style={({ pressed }) => ({
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 7,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: pressed ? colors.surface2 : colors.surface0,
                  })}
                >
                  <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: "500" }}>重试</Text>
                </Pressable>
              )}
            </View>
          ) : null}

          {/* Initial Loading State */}
          {query.isFetching && !inbox && !query.error && (
            <View style={{
              paddingHorizontal: 14,
              paddingVertical: 20,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface1,
              alignItems: "center",
            }}>
              <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>正在读取 CNB 待办…</Text>
            </View>
          )}

          {/* Empty Workspace Catalog State */}
          {inbox && inbox.repositories.length === 0 && inbox.discoveryIssues.length === 0 && (
            <View style={{
              paddingHorizontal: 16,
              paddingVertical: 20,
              borderRadius: 10,
              borderWidth: 1,
              borderStyle: "dashed",
              borderColor: colors.border,
              backgroundColor: colors.surface1,
            }}>
              <Text style={{ color: colors.foregroundMuted, fontSize: 13, lineHeight: 20 }}>
                Paseo 项目中未发现 CNB 仓库。可在工作区配置 Git remote 或在 CNB 面板填写仓库链接。
              </Text>
            </View>
          )}

          {/* Discovery Warning Banners */}
          {inbox?.discoveryIssues.map((project) => (
            <View
              key={project.projectId}
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                paddingHorizontal: 12,
                paddingVertical: 10,
                borderRadius: 9,
                borderWidth: 1,
                borderColor: tintColor(colors.statusWarning, 0.3) ?? colors.statusWarning,
                backgroundColor: tintColor(colors.statusWarning, 0.09) ?? colors.surface1,
                flexWrap: "wrap",
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8, flex: 1, minWidth: 180 }}>
                <View style={{ marginTop: 1 }}>
                  <Icon name="AlertTriangle" size={15} color={colors.statusWarning} />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ color: colors.foreground, fontSize: 12.5, fontWeight: "600" }}>
                    {project.title}
                  </Text>
                  <Text selectable style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
                    {project.error}
                  </Text>
                </View>
              </View>
              {project.workspaceId && navigation && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`打开 ${project.title} 工作区`}
                  onPress={() => {
                    if (project.workspaceId) navigation.openWorkspace({ workspaceId: project.workspaceId });
                  }}
                  style={({ pressed }) => ({
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 7,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: pressed ? colors.surface2 : colors.surface0,
                  })}
                >
                  <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: "500" }}>打开工作区</Text>
                </Pressable>
              )}
            </View>
          ))}

          {/* Repository Groups */}
          {visibleRepositories.map((repo) => {
            const { org, name } = splitRepoPath(repo.path);
            const isCollapsed = Boolean(collapsed[repo.path]);
            return (
              <View key={repo.path} style={{ gap: 6 }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${isCollapsed ? "展开" : "折叠"}仓库 ${repo.path}`}
                  onPress={() => setCollapsed((prev) => ({ ...prev, [repo.path]: !prev[repo.path] }))}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    paddingHorizontal: 2,
                    paddingVertical: 2,
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
                    <Icon
                      name={isCollapsed ? "ChevronRight" : "ChevronDown"}
                      size={13}
                      color={colors.foregroundMuted}
                    />
                    <Icon name="BookMarked" size={13} color={colors.foregroundMuted} />
                    <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 12.5 }}>
                      {org ? <Text style={{ color: colors.foregroundMuted }}>{org}</Text> : null}
                      <Text style={{ color: colors.foreground, fontWeight: "600" }}>{name}</Text>
                    </Text>
                    {!repo.error && (
                      <View style={{
                        paddingHorizontal: 6,
                        paddingVertical: 1,
                        borderRadius: 999,
                        backgroundColor: colors.surface1,
                      }}>
                        <Text style={{ color: colors.foregroundMuted, fontSize: 11, fontWeight: "500" }}>
                          {repo.items.length}
                        </Text>
                      </View>
                    )}
                  </View>

                  {!compact && (
                    <View style={{
                      paddingHorizontal: 7,
                      paddingVertical: 2,
                      borderRadius: 5,
                      backgroundColor: repo.error
                        ? (tintColor(colors.statusDanger, 0.1) ?? colors.surface1)
                        : colors.surface1,
                    }}>
                      <Text style={{
                        color: repo.error ? colors.statusDanger : colors.foregroundMuted,
                        fontSize: 11,
                      }}>
                        {repo.error ? "读取失败" : repo.workspaceId ? "已关联工作区" : "仅 CNB 链接"}
                      </Text>
                    </View>
                  )}
                </Pressable>

                {isCollapsed ? null : repo.error ? (
                  <View
                    accessibilityRole="alert"
                    style={{
                      flexDirection: "row",
                      alignItems: "flex-start",
                      gap: 8,
                      paddingHorizontal: 13,
                      paddingVertical: 10,
                      borderRadius: 9,
                      borderWidth: 1,
                      borderColor: tintColor(colors.statusDanger, 0.25) ?? colors.statusDanger,
                      backgroundColor: tintColor(colors.statusDanger, 0.07) ?? colors.surface1,
                    }}
                  >
                    <View style={{ marginTop: 1 }}>
                      <Icon name="AlertCircle" size={14} color={colors.statusDanger} />
                    </View>
                    <Text selectable style={{ color: colors.statusDanger, fontSize: 12.5, lineHeight: 18, flex: 1 }}>
                      {repo.error}
                    </Text>
                  </View>
                ) : repo.items.length === 0 ? (
                  <View style={{
                    paddingHorizontal: 14,
                    paddingVertical: 10,
                    borderRadius: 9,
                    borderWidth: 1,
                    borderStyle: "dashed",
                    borderColor: colors.border,
                  }}>
                    <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>
                      {filterText.trim() ? "当前页没有匹配筛选条件的条目。" : empty}
                    </Text>
                  </View>
                ) : (
                  <SectionCard theme={theme}>
                    {repo.items.map((item, index) => (
                      <TriageRow
                        key={item.number}
                        item={item}
                        resource={item.resource}
                        theme={theme}
                        compact={compact}
                        first={index === 0}
                        external={item.resource === "pulls" && !repo.workspaceId}
                        onPress={() => openItem(repo, item)}
                      />
                    ))}
                  </SectionCard>
                )}
              </View>
            );
          })}

          {/* Compact Pagination Footer */}
          {inbox && (page > 1 || hasMore || visibleRepositories.length > 0) && (
            <View style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              paddingTop: 2,
            }}>
              <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                第 {page} 页 · {visibleRepositories.length} 个仓库
              </Text>
              {(page > 1 || hasMore) && (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="上一页"
                    disabled={page <= 1}
                    onPress={() => setPage((value) => Math.max(1, value - 1))}
                    style={({ pressed }) => ({
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 4,
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 7,
                      borderWidth: 1,
                      borderColor: colors.border,
                      backgroundColor: pressed ? colors.surface2 : colors.surface0,
                      opacity: page <= 1 ? 0.45 : 1,
                    })}
                  >
                    <Icon name="ChevronLeft" size={13} color={colors.foreground} />
                    <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: "500" }}>上一页</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="下一页"
                    disabled={!hasMore}
                    onPress={() => setPage((value) => value + 1)}
                    style={({ pressed }) => ({
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 4,
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 7,
                      borderWidth: 1,
                      borderColor: colors.border,
                      backgroundColor: pressed ? colors.surface2 : colors.surface0,
                      opacity: !hasMore ? 0.45 : 1,
                    })}
                  >
                    <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: "500" }}>下一页</Text>
                    <Icon name="ChevronRight" size={13} color={colors.foreground} />
                  </Pressable>
                </View>
              )}
            </View>
          )}
        </>
      )}
    </ScrollView>
  );
}

function InboxIssue({ host, theme, selection, navigation }: PluginScreenProps & { selection: SelectedIssue }) {
  const read = useRpc(inboxIssue);
  const create = useRpc(createIssueWorkspace);
  const cache = useQueryClient();
  const [error, setError] = useState("");
  const [selectedBase, setSelectedBase] = useState<string>();
  const [requestId, setRequestId] = useState(newRequestId);
  const { projectId, number, repository } = selection;
  const queryKey = ["cnb", host.id, "inbox-issue", projectId, repository, number];
  const query = useQuery({
    queryKey,
    queryFn: () => read({ projectId, number, repository }),
    retry: false,
  });
  const issue = query.data;
  const base = selectedBase ?? issue?.base ?? "";
  const launch = useMutation({
    mutationFn: async () => {
      if (!issue || !issue.branches.includes(base)) throw new Error("请选择可用的基准分支");
      return create({ projectId, number, repository, repositoryId: issue.repositoryId, base, requestId });
    },
    onSuccess: ({ workspace }) => {
      setRequestId(newRequestId());
      cache.setQueryData<RpcOutput<typeof inboxIssue>>(queryKey, (previous) => previous && { ...previous, workspace });
      navigation?.openWorkspace({ workspaceId: workspace.id });
    },
  });
  const colors = theme.colors;
  return (
    <View style={{ gap: 12 }}>
      {query.isFetching && !issue && (
        <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>正在加载 ISSUE…</Text>
      )}
      <PullError theme={theme} error={query.error?.message} retry={() => { void query.refetch(); }} />
      <PullError theme={theme} error={error} />
      {issue && !query.error && (
        <>
          <SectionCard theme={theme} padding={14}>
            <View style={{ gap: 10 }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Icon
                    name="CircleDot"
                    size={15}
                    color={issue.state.toLowerCase() === "open" ? colors.statusSuccess : colors.foregroundMuted}
                  />
                  <Text style={{ color: colors.foregroundMuted, fontSize: 12.5, fontFamily: monoFont }}>
                    #{issue.number}
                  </Text>
                  <StatusPill
                    theme={theme}
                    label={localizeState(issue.state)}
                    tone={issue.state.toLowerCase() === "open" ? "success" : "muted"}
                    dot
                  />
                </View>
                <ActionButton
                  theme={theme}
                  label="在 CNB 打开"
                  trailingIcon="ExternalLink"
                  onPress={() => {
                    setError("");
                    void openExternalUrl(issue.url).catch((failure: unknown) => setError(
                      failure instanceof Error ? failure.message : String(failure),
                    ));
                  }}
                />
              </View>

              <Text accessibilityRole="header" style={{ color: colors.foreground, fontWeight: "600", fontSize: 17, lineHeight: 24 }}>
                {issue.title}
              </Text>

              <View style={{
                paddingHorizontal: 12,
                paddingVertical: 10,
                borderRadius: 8,
                backgroundColor: colors.surface1,
                borderWidth: 1,
                borderColor: colors.border,
              }}>
                {issue.body ? <Markdown>{issue.body}</Markdown> : (
                  <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>暂无正文</Text>
                )}
              </View>

              {issue.workspace ? (
                <View style={{ alignSelf: "flex-start" }}>
                  <ActionButton
                    theme={theme}
                    variant="primary"
                    icon="FolderGit2"
                    label={`打开关联工作区 · ${issue.workspace.title}`}
                    trailingIcon="ChevronRight"
                    disabled={!navigation}
                    onPress={() => { if (issue.workspace) navigation?.openWorkspace({ workspaceId: issue.workspace.id }); }}
                  />
                </View>
              ) : issue.branches.length > 0 ? (
                <View style={{ gap: 8, paddingTop: 2 }}>
                  <View style={{ borderRadius: 8, borderWidth: 1, borderColor: colors.border, overflow: "hidden" }}>
                    <SettingsSelect
                      label="基准分支"
                      value={base}
                      onValueChange={(next) => {
                        setSelectedBase(next);
                        setRequestId(newRequestId());
                      }}
                      disabled={launch.isPending}
                      options={[{ value: "", label: "选择分支" }, ...issue.branches.map((branch) => ({ value: branch, label: branch }))]}
                    />
                  </View>
                  <View style={{ alignSelf: "flex-end" }}>
                    <ActionButton
                      theme={theme}
                      variant="primary"
                      icon="FolderPlus"
                      label={launch.isPending ? "创建中" : "从此 ISSUE 新建工作区"}
                      disabled={query.isFetching || launch.isPending || !issue.branches.includes(base)}
                      onPress={() => launch.mutate()}
                    />
                  </View>
                </View>
              ) : null}
            </View>
          </SectionCard>
          <PullError theme={theme} error={issue.workspaceError} retry={() => { void query.refetch(); }} />
          <PullError theme={theme} error={launch.error?.message} />
        </>
      )}
    </View>
  );
}
