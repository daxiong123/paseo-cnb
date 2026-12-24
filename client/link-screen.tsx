import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { openExternalUrl, useRpc, type PluginScreenProps } from "@getpaseo/plugin/client";
import { cnbLink, cnbLinkTitle, cnbLinkUrl, resolveCnbLink, type CnbLink } from "../shared/links";
import { InboxIssueDetail } from "./pull-inbox";
import { PullDetail, useReviewDrafts } from "./pull";
import { ActionButton, HasBrowserAction, Notice, PullError, SpinnerText } from "./pull-ui";
import { CnbAccount, usePageRequest } from "./settings";

export function CnbLinkScreen(props: PluginScreenProps) {
  const { params, theme, layout, host } = props;
  const parsed = cnbLink.safeParse(params);
  const [externalError, setExternalError] = useState<{ url: string; message: string }>();
  if (!parsed.success) {
    return (
      <View style={{ padding: 16 }}>
        <Notice theme={theme} tone="warning" title="请输入完整的 CNB ISSUE 或 PR 链接"
          message="在聊天输入框使用 /cnb 加链接，或将链接粘贴到 CNB 待办搜索框。" />
      </View>
    );
  }
  const link = parsed.data;
  const url = cnbLinkUrl(link);
  return (
    <ScrollView key={url} style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      contentContainerStyle={{ width: "100%", maxWidth: 892, alignSelf: "center", padding: layout.compact ? 12 : 22, gap: 12 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        <Text selectable style={{ color: theme.colors.foregroundMuted, fontSize: 12, flexGrow: 1, flexShrink: 1 }}>
          {link.repository} · {cnbLinkTitle(link)}
        </Text>
        <ActionButton theme={theme} icon="ExternalLink" small subtle label="在浏览器打开" onPress={() => {
          setExternalError(undefined);
          void openExternalUrl(url).catch((error: unknown) => setExternalError({ url, message: error instanceof Error ? error.message : String(error) }));
        }} />
      </View>
      <PullError theme={theme} error={externalError?.url === url ? externalError.message : null} />
      <CnbAccount hostId={host.id} theme={theme}>
        <HasBrowserAction.Provider value>
          <ResolvedDetail {...props} link={link} />
        </HasBrowserAction.Provider>
      </CnbAccount>
    </ScrollView>
  );
}

function ResolvedDetail({ link, ...props }: PluginScreenProps & { link: CnbLink }) {
  const { theme, host, params, navigation } = props;
  const resolve = useRpc(resolveCnbLink);
  const review = useReviewDrafts();
  const { username, request } = usePageRequest();
  const cache = useQueryClient();
  const { repository, number } = link;
  const workspaceId = params.workspaceId || undefined;
  const query = useQuery({
    queryKey: ["cnb", host.id, "link", username, repository, workspaceId],
    queryFn: () => request((username) => resolve({ repository, username, workspaceId })),
    retry: false,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
  });
  if (query.isPending || !query.isFetchedAfterMount) return <SpinnerText theme={theme} text="正在核对 CNB 仓库…" />;
  const retry = () => { void query.refetch(); };
  if (query.isError) return <PullError theme={theme} error={query.error.message} retry={retry} />;
  const { match, discoveryFailures } = query.data;
  if (!match || (link.resource === "pulls" && !match.workspaceId)) {
    const missing = !match && discoveryFailures > 0;
    return (
      <Notice theme={theme} tone="warning"
        title={match ? "此 PR 缺少可用工作区" : missing ? "未能确认仓库配对" : "当前主机尚未配对此仓库"}
        message={match ? "请为此项目打开一个工作区后重试，或在浏览器查看 PR。"
          : (missing ? `有 ${discoveryFailures} 个项目未能完成识别，请在 CNB 待办查看错误。` : "")
            + "请在对应工作区的 CNB 面板核对仓库配对，或在浏览器打开原页。"}
        action={<ActionButton theme={theme} small label="重新核对" icon="RefreshCw" onPress={retry} />} />
    );
  }
  if (link.resource === "issues") return (
    <InboxIssueDetail hostId={host.id} theme={theme} navigation={navigation}
      selection={{ resource: "issues", number, repository, projectId: match.projectId, repositoryId: match.repositoryId }}
      onChanged={async () => {
        await Promise.all(["inbox", "inbox-issue", "issue-comments"].map((name) =>
          cache.invalidateQueries({ queryKey: ["cnb", host.id, name] })));
      }} />
  );
  return <PullDetail {...props} {...review} key={match.repositoryId}
    target={{ workspaceId: match.workspaceId!, repository, repositoryId: match.repositoryId, number }} />;
}
