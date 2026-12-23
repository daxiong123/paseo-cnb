import { useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { RpcOutput } from "@getpaseo/plugin";
import { openExternalUrl, usePaseo, useRpc, useSettings, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { Icon, Markdown, SettingsSelect } from "@getpaseo/plugin/client/ui";
import { getItem, inspectRepository, issueAction, listItems, newRequestId, number, preferences, slug, workspaceContext } from "../shared/cnb";
import { ActivityPanel } from "./activity";
import { CurrentPullPanel } from "./current-pull";
import { localizeState, splitRepoPath, tintColor } from "./inbox-helpers";
import { CnbAccount } from "./settings";
import { PullDetail } from "./pull";
import { ActionButton, monoFont, PullError, PullInput, SectionCard, SegmentedTabs, StatusPill, TriageRow } from "./pull-ui";

type Context = RpcOutput<typeof workspaceContext>;
type Item = RpcOutput<typeof getItem>;
type Panel = PluginWorkspacePanelProps;
type Resource = "issues" | "pulls";

const resourceTabs = [
  { value: "issues", label: "Issue" },
  { value: "pulls", label: "PR" },
] as const;

export function CnbWorkspacePanel(props: Panel) {
  const { host, theme, layout, workspaceId } = props;
  const readContext = useRpc(workspaceContext);
  const inspect = useRpc(inspectRepository);
  const run = useRpc(issueAction);
  const settings = useSettings(preferences);
  const queryClient = useQueryClient();
  const [url, setUrl] = useState("");
  const [pairingOpen, setPairingOpen] = useState(false);

  const context = useQuery({
    queryKey: ["cnb", host.id, workspaceId, "context"],
    queryFn: () => readContext({ workspaceId }),
    retry: false,
  });

  const projectId = context.data?.projectId;
  const repo = context.data?.repository;
  const manual = projectId && settings.status === "ready" && Boolean(settings.values.projects[projectId]);
  const currentIssue = context.data?.issue;
  const staleIssue = currentIssue && !context.data?.repositoryError && currentIssue.repositoryId !== repo?.id ? currentIssue : null;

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
        if (repo && context.data?.issue) throw new Error("请先解除当前工作区的 Issue 关联");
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
    ?? settings.saveError ?? pair.error?.message ?? unlink.error?.message ?? context.data?.repositoryError;
  const busy = pair.isPending || settings.saving;
  const colors = theme.colors;
  const repoParts = repo ? splitRepoPath(repo.path) : null;
  const showManualForm = !repo || (pairingOpen && !context.data?.issue);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.surface0 }}
      contentContainerStyle={{ padding: layout.compact ? 12 : 16, gap: 12 }}
    >
      <PullError
        theme={theme}
        error={error}
        retry={context.error ? () => { void context.refetch(); } : undefined}
      />

      {context.isFetching && !context.data && (
        <View style={{
          padding: 14,
          borderRadius: 10,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface1,
        }}>
          <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>正在读取工作区…</Text>
        </View>
      )}

      {context.isSuccess && settings.status === "ready" && (
        <>
          {/* Compact Repository Header Strip */}
          <SectionCard theme={theme} padding={12}>
            <View style={{ gap: 10 }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 140 }}>
                  <Icon name="BookMarked" size={14} color={colors.foregroundMuted} />
                  {repoParts ? (
                    <Text numberOfLines={1} style={{ fontSize: 13, flexShrink: 1 }}>
                      {repoParts.org ? <Text style={{ color: colors.foregroundMuted }}>{repoParts.org}</Text> : null}
                      <Text style={{ color: colors.foreground, fontWeight: "600" }}>{repoParts.name}</Text>
                    </Text>
                  ) : (
                    <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>
                      {context.data.remotes.length === 1 ? context.data.remotes[0] : "CNB 仓库未配对"}
                    </Text>
                  )}
                  {repo && (
                    <StatusPill theme={theme} label={manual ? "手动选择" : "Git 识别"} tone="muted" />
                  )}
                </View>

                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  {repo && !context.data.issue && (
                    <ActionButton
                      theme={theme}
                      label={pairingOpen ? "收起" : "换仓库"}
                      disabled={busy}
                      onPress={() => setPairingOpen(!pairingOpen)}
                    />
                  )}
                  <ActionButton
                    theme={theme}
                    icon="RefreshCw"
                    label={context.isFetching ? "读取中" : "刷新"}
                    disabled={context.isFetching}
                    onPress={() => { void queryClient.invalidateQueries({ queryKey: ["cnb", host.id, workspaceId] }); }}
                  />
                </View>
              </View>

              {staleIssue && (
                <View style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  padding: 10,
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: tintColor(colors.statusWarning, 0.3) ?? colors.statusWarning,
                  backgroundColor: tintColor(colors.statusWarning, 0.09) ?? colors.surface1,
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
                    label={unlink.isPending ? "解除中" : "解除旧关联"}
                    disabled={unlink.isPending}
                    onPress={() => unlink.mutate(staleIssue)}
                  />
                </View>
              )}

              {!repo && context.data.remotes.length > 1 && !context.data.repositoryError && (
                <View style={{ gap: 6 }}>
                  <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>
                    项目存在多个 CNB 远端，请选择此项目要使用的仓库：
                  </Text>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                    {context.data.remotes.map((remote) => (
                      <ActionButton
                        key={remote}
                        theme={theme}
                        icon="GitBranch"
                        label={remote}
                        disabled={busy}
                        onPress={() => pair.mutate(`https://cnb.cool/${remote}`)}
                      />
                    ))}
                  </View>
                </View>
              )}

              {showManualForm && (
                <View style={{ gap: 8, paddingTop: repo ? 4 : 0 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <PullInput
                      theme={theme}
                      autoCapitalize="none"
                      autoCorrect={false}
                      accessibilityLabel="CNB 仓库链接"
                      placeholder="https://cnb.cool/组织/仓库"
                      value={url}
                      onChangeText={setUrl}
                      style={{ flex: 1 }}
                    />
                    <ActionButton
                      theme={theme}
                      variant="primary"
                      label={busy ? "校验中" : "校验并选择"}
                      disabled={busy || !url.trim()}
                      onPress={() => pair.mutate(url.trim())}
                    />
                  </View>
                  {manual && (
                    <View style={{ alignSelf: "flex-start" }}>
                      <ActionButton
                        theme={theme}
                        icon="RotateCcw"
                        label="恢复从 Git 识别"
                        disabled={busy}
                        onPress={() => pair.mutate(null)}
                      />
                    </View>
                  )}
                </View>
              )}
            </View>
          </SectionCard>

          {repo && (
            <CnbAccount hostId={host.id} theme={theme}>
              <RepositoryPanel
                key={repo.id}
                {...props}
                repository={repo.path}
                repositoryId={repo.id}
                repositoryContext={context.data}
                staleIssue={Boolean(staleIssue)}
              />
              <ActivityPanel
                key={`activity:${repo.id}`}
                {...props}
                projectId={context.data.projectId}
                repositoryId={repo.id}
                share={context.data.shareUrl}
                canShare={Boolean(currentIssue && !staleIssue)}
              />
            </CnbAccount>
          )}
        </>
      )}
    </ScrollView>
  );
}

function RepositoryPanel({ repositoryContext: context, repository, repositoryId, staleIssue, ...props }: Panel & {
  repositoryContext: Context;
  repository: string;
  repositoryId: string;
  staleIssue: boolean;
}) {
  const { host, workspaceId, theme, layout } = props;
  const list = useRpc(listItems);
  const readItem = useRpc(getItem);
  const [resource, setResource] = useState<Resource>("issues");
  const [search, setSearch] = useState("");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const [searchError, setSearchError] = useState("");

  const exactNumber = number.safeParse(search.trim().replace(/^#/, ""));
  const reference = /^https:\/\/cnb\.cool\/(.+)\/-\/pulls\/([1-9]\d{0,19})\/?(?:[?#][^\s]*)?$/.exec(search.trim());
  const hasPullLink = Boolean(reference && slug.safeParse(reference[1]).success);

  const listQuery = useQuery({
    queryKey: ["cnb", host.id, workspaceId, "list", resource, page, keyword, repositoryId],
    queryFn: () => list({ workspaceId, repository, resource, page, keyword: resource === "issues" ? keyword : "" }),
    enabled: !selected,
    retry: false,
  });
  const detail = useQuery({
    queryKey: ["cnb", host.id, workspaceId, "detail", resource, selected, repositoryId],
    queryFn: () => readItem({ workspaceId, repository, resource: "issues", number: number.parse(selected) }),
    enabled: selected !== null && resource === "issues",
    retry: false,
  });

  const rows = listQuery.isSuccess
    ? listQuery.data.items.filter((item) => resource === "issues"
      || item.title.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
      || (item.author?.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()) ?? false)
      || (item.labels?.some((label) => label.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())) ?? false))
    : [];
  const colors = theme.colors;

  function changeTab(tab: Resource) {
    setResource(tab);
    setPage(1);
    setSearch("");
    setKeyword("");
    setSelected(null);
    setSearchError("");
  }
  function openPull(id: string) {
    changeTab("pulls");
    setSelected(id);
  }
  function runSearch() {
    setSearchError("");
    if (exactNumber.success) setSelected(exactNumber.data);
    else if (resource === "pulls" && reference && hasPullLink) {
      if (reference[1] === repository) openPull(reference[2]);
      else setSearchError("此 PR 属于其他仓库，请在对应的工作区打开");
    } else if (resource === "issues") {
      setPage(1);
      setKeyword(search.trim());
    }
  }

  return (
    <View style={{ gap: 12 }}>
      {/* Resource Switcher + Linked Workspace Issue Pill */}
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <SegmentedTabs theme={theme} value={resource} options={resourceTabs} onChange={changeTab} />
        {context.issue && !staleIssue && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`打开当前工作区关联的 Issue #${context.issue.number}`}
            onPress={() => { changeTab("issues"); setSelected(context.issue?.number ?? null); }}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 5,
              paddingHorizontal: 9,
              paddingVertical: 5,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: tintColor(colors.statusSuccess, 0.32) ?? colors.border,
              backgroundColor: pressed ? colors.surface2 : (tintColor(colors.statusSuccess, 0.1) ?? colors.surface1),
            })}
          >
            <Icon name="CircleDot" size={12} color={colors.statusSuccess} />
            <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: "500" }}>
              当前 Issue #{context.issue.number}
            </Text>
          </Pressable>
        )}
      </View>

      {selected === null ? (
        <>
          <CurrentPullPanel {...props} repository={repository} repositoryContext={context} open={openPull} />

          {/* Unified Search + Action + Refresh Bar */}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <View style={{
              flex: 1,
              minWidth: 160,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingHorizontal: 9,
              height: 34,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface0,
            }}>
              <Icon name="Search" size={13} color={colors.foregroundMuted} />
              <TextInput
                style={{ flex: 1, color: colors.foreground, fontSize: 12.5, paddingVertical: 0 }}
                placeholderTextColor={colors.foregroundMuted}
                accessibilityLabel={resource === "issues" ? "搜索 Issue" : "过滤 PR"}
                placeholder={resource === "issues" ? "Issue 编号或关键词…" : "PR 编号、链接或当前页标题…"}
                value={search}
                onChangeText={(next) => {
                  setSearch(next);
                  setSearchError("");
                  if (!next.trim() && keyword) {
                    setKeyword("");
                    setPage(1);
                  }
                }}
                onSubmitEditing={runSearch}
                autoCapitalize="none"
                autoCorrect={false}
              />
              {search.length > 0 && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="清除搜索"
                  onPress={() => { setSearch(""); setKeyword(""); setPage(1); setSearchError(""); }}
                  hitSlop={6}
                >
                  <Icon name="X" size={13} color={colors.foregroundMuted} />
                </Pressable>
              )}
            </View>

            {exactNumber.success ? (
              <ActionButton theme={theme} variant="primary" label={`打开 #${exactNumber.data}`} onPress={runSearch} />
            ) : resource === "pulls" && hasPullLink ? (
              <ActionButton theme={theme} variant="primary" label="查看 PR" onPress={runSearch} />
            ) : resource === "issues" ? (
              <ActionButton theme={theme} label="搜索" onPress={runSearch} />
            ) : null}

            <ActionButton
              theme={theme}
              icon="RefreshCw"
              label={listQuery.isFetching ? "读取中" : "刷新"}
              disabled={listQuery.isFetching}
              onPress={() => { void listQuery.refetch(); }}
            />
          </View>

          <PullError theme={theme} error={searchError} />
          <PullError theme={theme} error={listQuery.error?.message} retry={() => { void listQuery.refetch(); }} />

          {listQuery.isFetching && !listQuery.data && (
            <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>正在加载列表…</Text>
          )}

          {listQuery.isSuccess && rows.length === 0 && (
            <View style={{
              paddingHorizontal: 14,
              paddingVertical: 12,
              borderRadius: 9,
              borderWidth: 1,
              borderStyle: "dashed",
              borderColor: colors.border,
            }}>
              <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>当前页没有匹配结果。</Text>
            </View>
          )}

          {rows.length > 0 && (
            <SectionCard theme={theme}>
              {rows.map((item, index) => (
                <TriageRow
                  key={item.number}
                  item={item}
                  resource={resource}
                  theme={theme}
                  compact={layout.compact}
                  first={index === 0}
                  onPress={() => setSelected(item.number)}
                />
              ))}
            </SectionCard>
          )}

          {(page > 1 || listQuery.data?.more || rows.length > 0) && (
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                第 {page} 页{keyword ? ` · 关键词「${keyword}」` : ""}
              </Text>
              {(page > 1 || listQuery.data?.more) && (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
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
                    disabled={!listQuery.data?.more}
                    onPress={() => setPage((value) => value + 1)}
                  />
                </View>
              )}
            </View>
          )}
        </>
      ) : (
        <>
          <View style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            paddingBottom: 10,
            borderBottomWidth: 1,
            borderBottomColor: colors.border,
          }}>
            <ActionButton theme={theme} icon="ChevronLeft" label="返回列表" onPress={() => setSelected(null)} />
            <StatusPill theme={theme} label={`${resource === "pulls" ? "PR" : "Issue"} #${selected}`} tone="muted" />
          </View>

          {detail.isFetching && resource === "issues" && (
            <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>正在加载 Issue 详情…</Text>
          )}
          <PullError
            theme={theme}
            error={resource === "issues" ? detail.error?.message : undefined}
            retry={() => { void detail.refetch(); }}
          />
          {detail.isSuccess && resource === "issues" && (
            <ItemDetail
              key={selected}
              {...props}
              repositoryContext={context}
              repositoryId={repositoryId}
              item={detail.data}
            />
          )}
          {resource === "pulls" && (
            <PullDetail key={selected} {...props} target={{ workspaceId, repository, number: selected }} />
          )}
        </>
      )}
    </View>
  );
}

function ItemDetail({ item, repositoryContext: context, repositoryId, host, workspaceId, navigation, theme }: Panel & {
  item: Item;
  repositoryId: string;
  repositoryContext: Context;
}) {
  const run = useRpc(issueAction);
  const paseo = usePaseo();
  const cache = useQueryClient();
  const [externalError, setExternalError] = useState("");
  const [preparing, setPreparing] = useState(false);
  const [base, setBase] = useState(context.branch ?? "");
  const [provider, setProvider] = useState("");
  const [requestId, setRequestId] = useState(newRequestId);

  const providers = useQuery({
    queryKey: ["cnb", host.id, "provider-options"],
    queryFn: () => paseo.providers.snapshot(),
    enabled: preparing,
    retry: false,
  });
  const options = providers.data?.entries.flatMap((entry) => entry.enabled
    ? (entry.models ?? []).filter((model) => model.isSelectable !== false).map((model) => ({
      value: `${entry.provider}/${model.id}`,
      label: `${entry.label ?? entry.provider} · ${model.label}`,
    }))
    : []) ?? [];

  const action = useMutation({
    mutationFn: (kind: "link" | "unlink" | "start") => {
      const input = { workspaceId, number: item.number, repositoryId };
      if (kind === "start") return run({ ...input, action: kind, base, provider, requestId });
      if (kind === "link") return run({ ...input, action: kind });
      if (!context.issue) throw new Error("当前工作区的 Issue 关联已更新，请刷新后重试");
      return run({ ...input, action: kind, repositoryId: context.issue.repositoryId });
    },
    onSuccess: () => setRequestId(newRequestId()),
    onSettled: async () => {
      await cache.invalidateQueries({ queryKey: ["cnb", host.id, workspaceId, "detail", "issues", item.number] });
      await cache.invalidateQueries({ queryKey: ["cnb", host.id, workspaceId, "context"] });
    },
  });

  const colors = theme.colors;
  const linked = item.workspace;
  const own = linked?.id === workspaceId;
  const relatedWorkspaces = item.related.filter((candidate) => candidate.id !== item.workspace?.id);

  return (
    <View style={{ gap: 12 }}>
      <SectionCard theme={theme} padding={14}>
        <View style={{ gap: 10 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Icon
                name="CircleDot"
                size={15}
                color={item.state.toLowerCase() === "open" ? colors.statusSuccess : colors.foregroundMuted}
              />
              <Text style={{ color: colors.foregroundMuted, fontSize: 12.5, fontFamily: monoFont }}>
                #{item.number}
              </Text>
              <StatusPill
                theme={theme}
                label={localizeState(item.state)}
                tone={item.state.toLowerCase() === "open" ? "success" : "muted"}
                dot
              />
            </View>
            <ActionButton
              theme={theme}
              label="在 CNB 打开"
              trailingIcon="ExternalLink"
              onPress={() => {
                setExternalError("");
                void openExternalUrl(item.url).catch((error: unknown) => setExternalError(
                  error instanceof Error ? error.message : String(error),
                ));
              }}
            />
          </View>

          <Text accessibilityRole="header" style={{ color: colors.foreground, fontWeight: "600", fontSize: 16.5, lineHeight: 23 }}>
            {item.title}
          </Text>

          <View style={{
            paddingHorizontal: 12,
            paddingVertical: 10,
            borderRadius: 8,
            backgroundColor: colors.surface1,
            borderWidth: 1,
            borderColor: colors.border,
          }}>
            {item.body ? <Markdown>{item.body}</Markdown> : (
              <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>暂无正文</Text>
            )}
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            {linked && (
              <ActionButton
                theme={theme}
                icon="FolderGit2"
                label={navigation ? `打开工作区 · ${linked.title}` : `已关联 · ${linked.title}`}
                trailingIcon={navigation ? "ChevronRight" : undefined}
                disabled={!navigation}
                onPress={() => navigation?.openWorkspace({ workspaceId: linked.id })}
              />
            )}
            {!linked && !context.issue && (
              <ActionButton
                theme={theme}
                icon="Link"
                label="关联到当前工作区"
                disabled={action.isPending}
                onPress={() => action.mutate("link")}
              />
            )}
            {own && (
              <ActionButton
                theme={theme}
                variant="danger"
                icon="Unlink"
                label="解除关联"
                disabled={action.isPending}
                onPress={() => action.mutate("unlink")}
              />
            )}
            {(!linked || action.error || (own && context.issue?.branch)) && !preparing && (
              <ActionButton
                theme={theme}
                variant="primary"
                icon="Play"
                label="从 Issue 开工"
                disabled={!context.branches.length || action.isPending}
                onPress={() => setPreparing(true)}
              />
            )}
            {action.data?.agentId && (
              <ActionButton
                theme={theme}
                variant="primary"
                icon="Bot"
                label={navigation ? "打开 Agent" : "已关联 Agent"}
                trailingIcon={navigation ? "ChevronRight" : undefined}
                disabled={!navigation}
                onPress={() => {
                  if (action.data?.agentId) navigation?.openAgent({ agentId: action.data.agentId });
                }}
              />
            )}
          </View>

          {relatedWorkspaces.length > 0 && (
            <View style={{ gap: 6, paddingTop: 2 }}>
              <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>动态关联的工作区</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {relatedWorkspaces.map((candidate) => (
                  <ActionButton
                    key={candidate.id}
                    theme={theme}
                    icon="FolderGit2"
                    label={candidate.title}
                    trailingIcon="ChevronRight"
                    disabled={!navigation}
                    onPress={() => navigation?.openWorkspace({ workspaceId: candidate.id })}
                  />
                ))}
              </View>
            </View>
          )}
        </View>
      </SectionCard>

      <PullError theme={theme} error={externalError} />

      {preparing && (
        <SectionCard theme={theme} padding={12}>
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>
                创建独立工作区并启动 Agent
              </Text>
              <ActionButton theme={theme} icon="X" label="收起" disabled={action.isPending} onPress={() => setPreparing(false)} />
            </View>
            <View style={{ borderRadius: 8, borderWidth: 1, borderColor: colors.border, overflow: "hidden" }}>
              <SettingsSelect
                label="基准分支"
                value={base}
                onValueChange={(next) => {
                  setBase(next);
                  setRequestId(newRequestId());
                }}
                disabled={action.isPending}
                options={[{ value: "", label: "选择分支" }, ...context.branches.map((branch) => ({ value: branch, label: branch }))]}
              />
              <SettingsSelect
                label="Agent 模型"
                value={provider}
                onValueChange={setProvider}
                options={[{ value: "", label: providers.isFetching ? "正在读取模型" : "选择模型" }, ...options]}
                disabled={providers.isFetching || action.isPending}
              />
            </View>
            <PullError theme={theme} error={providers.error?.message} retry={() => { void providers.refetch(); }} />
            {providers.isSuccess && options.length === 0 && (
              <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>当前 daemon 没有可用的 Agent 模型。</Text>
            )}
            <View style={{ alignSelf: "flex-end" }}>
              <ActionButton
                theme={theme}
                variant="primary"
                icon="Play"
                label={action.isPending ? "正在启动" : action.error ? "重试启动" : "确认启动 Agent"}
                disabled={!base || !provider || action.isPending || Boolean(action.data?.agentId)}
                onPress={() => action.mutate("start")}
              />
            </View>
          </View>
        </SectionCard>
      )}

      <PullError theme={theme} error={action.error?.message} />
    </View>
  );
}
