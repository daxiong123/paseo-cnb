import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import type { RpcOutput } from "@getpaseo/plugin";
import {
  useAgent, useComposers, useRpc, useSettings, useWorkspace,
  type PluginClientContext, type PluginComposer, type PluginPopoverProps,
} from "@getpaseo/plugin/client";
import * as UI from "@getpaseo/plugin/client/ui";
import { attachmentItem, attachmentPage, hasCnbRemote, preferences, searchIssues } from "../shared/cnb";
import { canRetainPages, formatRelativeTime } from "./inbox-helpers";
import { hasIssuePrompt, referenceKey } from "../shared/issue-prompt";
import { insertIssue, removeIssue, selectionLabel, type Insertion } from "./issue-prompt";
import type { ComposerControls, Pill, PillProps } from "./composer-controls";
import { ActionButton, IconButton, PullError, SearchField, SegmentedTabs, SpinnerText } from "./pull-ui";
import { CnbAccount, usePageRequest } from "./settings";

type Selections = Map<string, Map<string, Insertion>>;
type Target = { workspaceId: string; agentId: string; inserted: Map<string, Insertion> };
type Choice = { number: string; label: string; meta: string; repository: Page["repository"]; url?: string };
type Page = RpcOutput<typeof attachmentPage>;
type Cursor = { page: number; expected?: Page["repository"] };

const { ComposerPill } = UI as typeof UI & { ComposerPill?: Pill };
const title = "选择 CNB ISSUE 写入草稿";

export function registerIssuePicker(client: PluginClientContext & ComposerControls) {
  if (ComposerPill && client.addComposerPillItem) {
    // A tab can unmount while Paseo keeps its prompt. Keep only our inserted
    // blocks per conversation, and release them on clear/send or plugin unload.
    const sessions: Selections = new Map();
    client.addComposerPillItem({
      id: "cnb-issue", title, Component: (props) => <IssuePill {...props} sessions={sessions} />,
    });
  }
}

function IssuePill({ host, workspaceId, agentId, openPopover, sessions }: PillProps & { sessions: Selections }) {
  const workspace = useWorkspace(workspaceId);
  const [composer] = useComposers({ agentId });
  const session = JSON.stringify([host.id, workspaceId, agentId]);
  const inserted = useMemo(() => sessions.get(session) ?? new Map<string, Insertion>(), [sessions, session]);
  const prompt = composer?.prompt ?? "";
  const selected = [...inserted.values()].filter((item) => hasIssuePrompt(prompt, item));
  useEffect(() => {
    // Releases excerpts when the message is sent or the reference is manually deleted.
    if (!composer) return;
    for (const [key, item] of inserted) if (!hasIssuePrompt(prompt, item)) inserted.delete(key);
    if (!inserted.size) sessions.delete(session);
    else sessions.set(session, inserted);
  }, [composer, prompt, inserted, sessions, session]);
  const settings = useSettings(preferences);
  const checkRemote = useRpc(hasCnbRemote);
  const active = !!workspace && !workspace.archivingAt && settings.status === "ready";
  const paired = active && !!settings.values.projects[workspace.projectId];
  const checkGit = active && !paired && workspace.projectKind === "git";
  // Git configuration belongs to the project, independent of the signed-in CNB account.
  const remote = useQuery({
    queryKey: [hasCnbRemote.name, host.id, workspaceId, checkGit ? workspace.projectId : null],
    enabled: checkGit,
    queryFn: () => checkRemote({ workspaceId }),
    gcTime: 0, retry: false, refetchOnMount: "always", refetchOnWindowFocus: "always",
  });
  useEffect(() => {
    if (remote.isError) console.warn("cnb.attachment.remote-check.failed", { hostId: host.id, workspaceId });
  }, [remote.isError, host.id, workspaceId]);
  const available = paired || (checkGit && remote.isSuccess && remote.data);
  if (!ComposerPill || !available) return null;

  // Capture the originating tab even on hosts that do not forward IDs into a popover.
  return <ComposerPill icon="CircleDot" label={selectionLabel(selected)} title={title}
    onPress={() => openPopover((props) => (
      <CnbAccount hostId={props.host.id} theme={props.theme}>
        <IssuePicker {...props} workspaceId={workspaceId} agentId={agentId} inserted={inserted} />
      </CnbAccount>
    ))} />;
}

function IssuePicker(props: PluginPopoverProps & Target) {
  const [composer] = useComposers({ agentId: props.agentId });
  const [tab, setTab] = useState<"local" | "all">("local");
  const currentWorkspace = useAgent(props.agentId, (agent) => agent.workspaceId);
  if (!composer || currentWorkspace !== props.workspaceId) {
    return <PullError theme={props.theme} error="原对话已不可用，请在目标对话重新打开选择器" />;
  }
  return (
    <View style={{ width: props.layout.compact ? "100%" : 352, maxWidth: "100%", gap: 8, padding: 10 }}>
      <SegmentedTabs<"local" | "all"> theme={props.theme} value={tab} fullWidth
        options={[{ value: "local", label: "当前仓库" }, { value: "all", label: "跨仓库" }]} onChange={setTab} />
      <IssueList key={tab} {...props} composer={composer} cross={tab === "all"} />
    </View>
  );
}

function IssueList({ host, theme, layout, workspaceId, agentId, composer, inserted, cross, close }: PluginPopoverProps & Target & { composer: PluginComposer; cross: boolean }) {
  const { username, request } = usePageRequest();
  const scope = useRef<Page["repository"] | undefined>(undefined);
  const readPage = useRpc(attachmentPage);
  const readItem = useRpc(attachmentItem);
  const search = useRpc(searchIssues);
  const latest = useRef(composer);
  latest.current = composer;
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const { colors } = theme;
  const results = useQuery({
    queryKey: ["cnb", host.id, workspaceId, "issue-search", username, query],
    enabled: cross,
    queryFn: () => request((username) => search({ query, username })),
    retry: false, gcTime: 0, refetchOnWindowFocus: false,
  });
  const list = useInfiniteQuery({
    enabled: !cross,
    queryKey: ["cnb", host.id, workspaceId, "attachment", agentId, username, query],
    initialPageParam: { page: 1 } as Cursor,
    queryFn: ({ pageParam }) => request((username) => readPage({
      workspaceId, username, query, page: pageParam.page, expected: pageParam.expected ?? scope.current,
    })),
    getNextPageParam: (last, pages): Cursor | undefined => {
      if (!last.more) return undefined;
      const seen = new Set(pages.slice(0, -1).flatMap((page) => page.items.map((row) => row.number)));
      if (!last.items.some((row) => !seen.has(row.number))) return undefined;
      return { page: pages.length + 1, expected: last.repository };
    },
    gcTime: 0, retry: false, refetchOnMount: "always", refetchOnWindowFocus: false,
  });

  const selecting = useMutation({
    mutationFn: ({ repository: expected, number, url }: Choice) => request(async (username) => {
      if (!url) return readItem({ workspaceId, username, expected, number });
      const { items: [item] } = await search({ query: url, username });
      if (!item || item.repository.id !== expected.id || item.repository.path !== expected.path || item.number !== number) {
        throw new Error("ISSUE 所属仓库已变化，请刷新搜索结果");
      }
      return item;
    }),
    retry: false, gcTime: 0,
  });
  const { reset } = selecting;
  useEffect(() => {
    const next = text.trim();
    if (next === query) return;
    const timer = setTimeout(() => {
      reset();
      setError("");
      setQuery(next);
    }, 250);
    return () => clearTimeout(timer);
  }, [text, query, reset]);

  const active = cross ? results : list;
  const pending = text.trim() !== query || (active.isFetching && !list.isFetchingNextPage);
  const blocked = selecting.isError && !canRetainPages(selecting.error);
  const appendFailed = list.isFetchNextPageError && canRetainPages(list.error);
  const pages = !blocked && !pending && (list.isSuccess || appendFailed) ? list.data?.pages : undefined;
  const first = pages?.[0];
  useEffect(() => {
    if (first) scope.current = first.repository;
  }, [first]);

  function refresh() {
    scope.current = undefined;
    reset();
    setError("");
    void active.refetch();
  }

  const entries = new Map<string, Page["items"][number]>();
  for (const page of pages ?? []) {
    for (const item of page.items) if (!entries.has(item.number)) entries.set(item.number, item);
  }
  const linked = !query && first?.linkedNumber;
  const numbers = [...entries.keys()].filter((id) => id !== linked);
  if (linked) numbers.unshift(linked);

  const choices: Choice[] = [];
  if (cross && !blocked && !pending && results.isSuccess) {
    for (const item of results.data.items) {
      choices.push({ ...item, label: item.title, meta: item.repository.path });
    }
  } else if (first && !cross) {
    for (const number of numbers) {
      const row = entries.get(number);
      choices.push({
        repository: first.repository, number, label: row?.title || "当前工作区关联的 ISSUE",
        meta: [linked === number && row && "当前关联", row?.author, formatRelativeTime(row?.updatedAt)].filter(Boolean).join(" · "),
      });
    }
  }

  function change(choice: Choice, action: "add" | "remove", update: () => void) {
    try {
      update();
    } catch (cause) {
      console.error(`cnb.prompt.${action}.failed`, { workspaceId, agentId, repositoryId: choice.repository.id, number: choice.number });
      setError(cause instanceof Error ? cause.message : String(cause));
      return;
    }
    close();
  }

  function toggle(choice: Choice) {
    if (selecting.isPending) return;
    setError("");
    const key = referenceKey(choice.repository.id, choice.number);
    const item = inserted.get(key);
    if (item && hasIssuePrompt(latest.current.prompt, item)) {
      change(choice, "remove", () => {
        removeIssue(latest.current, item, inserted.values());
        inserted.delete(key);
      });
      return;
    }
    // Detaching this mutation on close or tab change also cancels the draft update.
    selecting.mutate(choice, {
      onSuccess(reference) {
        change(choice, "add", () => {
          const receipt = insertIssue(latest.current, reference);
          inserted.set(receipt.key, receipt);
        });
      },
    });
  }

  return (
    <>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <UI.Icon name="BookMarked" size={14} color={colors.foregroundMuted} />
        <Text numberOfLines={1} ellipsizeMode="middle" style={{ color: colors.foreground, fontSize: 13, fontWeight: "600", flex: 1 }}>
          {cross ? "跨仓库搜索" : first?.repository.path ?? "当前仓库的 ISSUE"}
        </Text>
        <IconButton theme={theme} icon="RefreshCw" label={cross ? "刷新搜索结果" : "刷新当前仓库"}
          disabled={active.isFetching || selecting.isPending} onPress={refresh} />
      </View>
      <SearchField theme={theme} value={text} accessibilityLabel={cross ? "跨仓库搜索 ISSUE" : "搜索当前仓库的 ISSUE"}
        placeholder={cross ? "搜索标题、#编号或粘贴 ISSUE 链接" : "搜索关键词或 #编号"}
        onChangeText={(value) => {
          // The response can arrive before React renders isPending. Detach on input,
          // keeping access failures visible until a new search actually starts.
          if (!blocked && value.trim() !== query) reset();
          setText(value);
        }} />
      {pending || active.isPending ? <SpinnerText theme={theme} text="正在读取 ISSUE…" /> :
        (blocked || (!active.isSuccess && !appendFailed)) ? <PullError theme={theme} error={selecting.error?.message ?? active.error?.message} retry={refresh} /> : (
          <>
            <PullError theme={theme} error={error || selecting.error?.message}
              retry={selecting.isError ? () => toggle(selecting.variables) : undefined} />
            <ScrollView key={query} style={{ maxHeight: layout.compact ? 260 : 320 }} keyboardShouldPersistTaps="handled">
              {!choices.length ? <Text style={{ paddingVertical: 14, fontSize: 13, color: colors.foregroundMuted, textAlign: "center" }}>
                {query ? "没有匹配的 ISSUE" : cross ? "输入标题、编号或完整链接查找 ISSUE" : "当前仓库暂无开放的 ISSUE"}
              </Text> : null}
              {choices.map((choice) => {
                const { number, label, repository, meta } = choice;
                const key = referenceKey(repository.id, number);
                const receipt = inserted.get(key);
                const remove = receipt && hasIssuePrompt(composer.prompt, receipt);
                const loading = selecting.isPending && selecting.variables.number === number &&
                  selecting.variables.repository.id === repository.id;
                return (
                  <Pressable key={key} accessibilityRole="button"
                    accessibilityLabel={`#${number} ${label}${cross ? " " + repository.path : ""}${remove ? " 已选择，点击移除" : ""}`}
                    accessibilityState={{ selected: !!remove, disabled: selecting.isPending }}
                    disabled={selecting.isPending} onPress={() => toggle(choice)}
                    style={({ pressed }) => ({
                      flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 9, paddingHorizontal: 6,
                      borderRadius: 6, backgroundColor: pressed ? colors.surface2 : remove ? colors.surface1 : "transparent",
                    })}>
                    <View style={{ flex: 1, gap: 3 }}>
                      <Text numberOfLines={2} style={{ fontSize: 13, lineHeight: 18, color: colors.foreground }}>
                        <Text style={{ color: colors.foregroundMuted }}>#{number}  </Text>{label}
                      </Text>
                      {remove || meta ? (
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                          {remove ? <UI.Icon name="Check" size={13} color={colors.statusSuccess} /> : null}
                          {remove ? <Text style={{ color: colors.statusSuccess, fontSize: 11.5 }}>已选择</Text> : null}
                          {meta ? <Text numberOfLines={1} ellipsizeMode={cross ? "middle" : "tail"} style={{ flexShrink: 1, color: colors.foregroundMuted, fontSize: 11.5 }}>{meta}</Text> : null}
                        </View>
                      ) : null}
                    </View>
                    {remove ? <Text style={{ fontSize: 12, color: colors.foregroundMuted }}>移除</Text>
                      : <UI.Icon name={loading ? "Loader" : "Plus"} size={15} color={colors.foregroundMuted} />}
                  </Pressable>
                );
              })}
              {appendFailed ? <PullError theme={theme} error={list.error?.message} retry={() => void list.fetchNextPage()} />
                : list.hasNextPage ? <ActionButton theme={theme} fullWidth subtle small disabled={list.isFetching || selecting.isPending}
                    label={list.isFetchingNextPage ? "正在加载…" : "加载更多 ISSUE"} onPress={() => void list.fetchNextPage()} />
                : pages?.at(-1)?.more ? <PullError theme={theme} error="CNB 返回了重复页，请刷新当前仓库" /> : null}
            </ScrollView>
          </>
        )}
    </>
  );
}
