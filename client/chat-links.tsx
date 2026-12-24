import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { useAgent, usePaseo, useSettings, type PluginClientContext } from "@getpaseo/plugin/client";
import * as UI from "@getpaseo/plugin/client/ui";
import { preferences } from "../shared/cnb";
import { cnbLinkTitle, cnbLinkUrl, messageLinks, parseCnbLink, type CnbLink } from "../shared/links";
import { linkActions, LinkButtons, openCnbDetail } from "./cnb-links";
import { registerChatLinkItem, type ChatProps, type ComposerControls, type Pill } from "./composer-controls";
import { ActionButton, IconButton, type Theme } from "./pull-ui";
import { bindChatLinks } from "./web";

const { ComposerPill } = UI as typeof UI & { ComposerPill?: Pill };

export function registerChatLinks(client: PluginClientContext & ComposerControls) {
  client.addSlashCommand({
    name: "cnb", context: "agent", description: "在 CNB 插件中打开 ISSUE 或 PR", argumentHint: "CNB 链接",
    onSubmit(context) {
      const link = parseCnbLink(context.args);
      if (link) openCnbDetail(context.openScreen, link, context.agent.workspaceId);
      else context.openScreen({ screenId: "detail" });
    },
  });
  registerChatLinkItem(client, ComposerPill, ChatLinks);
}

function Retry({ theme, openPopover, reason, retry }: Pick<ChatProps, "theme" | "openPopover"> & {
  reason: string; retry(): void;
}) {
  const title = `${reason}，重试`;
  return ComposerPill && openPopover
    ? <ComposerPill icon="RefreshCw" label="重试 CNB 链接" title={title} onPress={retry} />
    : <ActionButton theme={theme} small subtle label={title} onPress={retry} />;
}

function ChatLinks(props: ChatProps) {
  const settings = useSettings(preferences);
  if (settings.status === "loading") return null;
  if (settings.status !== "ready") {
    return <Retry {...props} reason="CNB 链接设置读取失败" retry={() => void settings.reload()} />;
  }
  const { chatLinks, preferPluginLinks, directChatLinks } = settings.values;
  const key = JSON.stringify([props.host.id, props.agentId]);
  return (
    <>
      {directChatLinks && Platform.OS === "web" ? <DirectLinks key={key} {...props} /> : null}
      {chatLinks ? <RecentLinks key={`recent:${key}`} {...props} preferPlugin={preferPluginLinks} /> : null}
    </>
  );
}

// The marker locates this particular chat pane even when there is no recent-link pill.
// No timeline subscription or message fetch is needed for direct navigation.
function DirectLinks({ agentId, openScreen }: ChatProps) {
  const anchor = useRef<View>(null);
  const workspaceId = useAgent(agentId, (agent) => agent.workspaceId);
  const toast = UI.useToast();
  useLayoutEffect(() => bindChatLinks(Platform.OS, anchor.current, agentId, (link) => {
    try {
      openCnbDetail(openScreen, link, workspaceId ?? undefined);
    } catch (error) {
      console.error("cnb.chat-link.open.failed", {
        agentId, resource: link.resource, number: link.number, reason: error instanceof Error ? error.name : "navigation",
      });
      toast.error(`无法打开 ${cnbLinkTitle(link)}，请重试或在浏览器中打开。`);
    }
  }), [agentId, workspaceId, openScreen, toast]);
  return <View ref={anchor} collapsable={false} style={{ display: "none" }} />;
}

function RecentLinks({ agentId, theme, openScreen, openPopover, preferPlugin }: ChatProps & { preferPlugin: boolean }) {
  const paseo = usePaseo();
  const workspaceId = useAgent(agentId, (agent) => agent.workspaceId);
  // Read once when the turn begins and again when it settles, never per streaming token.
  const activity = useAgent(agentId, (agent) => agent.status === "running" ? "running" : agent.lastActivityAt);
  const [links, setLinks] = useState<CnbLink[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (activity === null) return;
    let current = true;
    const timer = setTimeout(async () => {
      try {
        // Include the user prompt even after a turn with many tool rows.
        const page = await paseo.agents.ref(agentId).timeline.refetch({
          direction: "tail", projection: "projected", limit: 12, wholeTurns: true,
        });
        if (!current) return;
        if (page.error || page.agentId !== agentId) {
          console.warn("cnb.chat-links.read.failed", { agentId, reason: page.error ? "timeline" : "agent-changed" });
          setLinks([]);
          setFailed(true);
          return;
        }
        setLinks(messageLinks(page.entries));
        setFailed(false);
      } catch (error) {
        if (!current) return;
        console.warn("cnb.chat-links.read.failed", { agentId, reason: error instanceof Error ? error.name : "transport" });
        setLinks([]);
        setFailed(true);
      }
    }, 300);
    return () => { current = false; clearTimeout(timer); };
  }, [activity, agentId, paseo, attempt]);
  if (failed) return <Retry theme={theme} openPopover={openPopover} reason="CNB 链接读取失败" retry={() => setAttempt(attempt + 1)} />;
  if (!links.length) return null;
  const open = (link: CnbLink) => openCnbDetail(openScreen, link, workspaceId ?? undefined);
  if (!ComposerPill || !openPopover) {
    return <View style={{ marginTop: 6 }}><LinkButtons theme={theme} links={links} preferPlugin={preferPlugin} open={open} /></View>;
  }
  if (links.length === 1) return <ChatLink theme={theme} link={links[0]} preferPlugin={preferPlugin} open={open} />;
  return <ComposerPill icon="Link" label={`CNB 链接 · ${links.length}`} title="查看近期消息中的 CNB 链接"
    onPress={() => openPopover((props) => (
      <View style={{ width: props.layout.compact ? "100%" : 356, maxWidth: "100%", padding: 6 }}>
        {links.map((link) => (
          <ChatLink menu key={cnbLinkUrl(link)} theme={props.theme} link={link} preferPlugin={preferPlugin}
            open={(target) => openCnbDetail(props.openScreen, target, workspaceId ?? undefined)} />
        ))}
      </View>
    ))} />;
}

function ChatLink({ theme, link, preferPlugin, open, menu }: {
  theme: Theme; link: CnbLink; preferPlugin: boolean; open(link: CnbLink): void; menu?: boolean;
}) {
  const toast = UI.useToast();
  const { colors } = theme;
  const { title, primary, alternate } = linkActions(link, preferPlugin, open, (message) => toast.error(message));
  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      {ComposerPill && !menu ? (
        <ComposerPill icon={primary.icon} label={title} title={primary.label} onPress={primary.onPress} />
      ) : (
        <Pressable accessibilityRole="button" accessibilityLabel={primary.label} onPress={primary.onPress}
          style={({ pressed }) => ({
            flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10, padding: 8,
            borderRadius: 6, backgroundColor: pressed ? colors.surface2 : "transparent",
          })}>
          <UI.Icon name={primary.icon} size={15} color={colors.foregroundMuted} />
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={{ fontSize: 13, color: colors.foreground, fontWeight: "600" }}>{title}</Text>
            <Text numberOfLines={1} ellipsizeMode="middle" style={{ fontSize: 12, color: colors.foregroundMuted }}>
              {link.repository}
            </Text>
          </View>
        </Pressable>
      )}
      <IconButton theme={theme} size={menu ? 36 : 26} iconSize={menu ? 15 : 13} {...alternate} />
    </View>
  );
}
