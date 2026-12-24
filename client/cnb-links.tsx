import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { openExternalUrl, useSettings, type PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { Markdown } from "@getpaseo/plugin/client/ui";
import { preferences } from "../shared/cnb";
import { cnbLinkTitle, cnbLinkUrl, findCnbLinks, type CnbLink } from "../shared/links";
import { ActionButton, IconButton, PullError, type Theme } from "./pull-ui";

type OpenScreen = PluginSidebarItemProps["openScreen"];
export function openCnbDetail(openScreen: OpenScreen, link: CnbLink, workspaceId?: string) {
  const { repository, resource, number } = link;
  openScreen({ screenId: "detail", params: { repository, resource, number, ...(workspaceId ? { workspaceId } : {}) } });
}

const LinkContext = createContext<((link: CnbLink) => void) | null>(null);

export function LinkProvider({ openScreen, workspaceId, children }: {
  openScreen: OpenScreen; workspaceId?: string; children: ReactNode;
}) {
  return (
    <LinkContext.Provider value={(link) => openCnbDetail(openScreen, link, workspaceId)}>
      {children}
    </LinkContext.Provider>
  );
}

export function useOpenCnbDetail() {
  const open = useContext(LinkContext);
  if (!open) throw new Error("当前页面缺少 CNB 详情导航");
  return open;
}

// Keep the host's Markdown renderer (including selection, code fences and original
// hyperlinks). The plugin API does not expose an onLinkPress callback.
export function CnbMarkdown({ children, theme }: { children: string; theme: Theme }) {
  const links = useMemo(() => findCnbLinks(children), [children]);
  return (
    <>
      <Markdown>{children}</Markdown>
      {links.length > 0 ? <ContentLinks links={links} theme={theme} /> : null}
    </>
  );
}

function ContentLinks({ theme, links }: { theme: Theme; links: CnbLink[] }) {
  const settings = useSettings(preferences);
  const open = useOpenCnbDetail();
  if (settings.status === "loading") return null;
  if (settings.status !== "ready") return <PullError theme={theme} error={settings.error} retry={() => void settings.reload()} />;
  return <LinkButtons links={links} theme={theme} preferPlugin={settings.values.preferPluginLinks} open={open} />;
}

export function linkActions(link: CnbLink, preferPlugin: boolean, open: (link: CnbLink) => void, report: (message: string) => void) {
  const title = cnbLinkTitle(link);
  const label = `${link.repository} · ${title}`;
  const plugin = {
    icon: link.resource === "issues" ? "CircleDot" : "GitPullRequest",
    label: `在插件中打开 ${label}`,
    onPress: () => open(link),
  };
  const browser = {
    icon: "ExternalLink",
    label: `在浏览器打开 ${label}`,
    onPress: () => {
      void openExternalUrl(cnbLinkUrl(link)).catch((cause: unknown) => report(cause instanceof Error ? cause.message : String(cause)));
    },
  };
  return preferPlugin
    ? { title, primary: plugin, alternate: browser }
    : { title, primary: browser, alternate: { ...plugin, icon: "PanelRightOpen" } };
}

export function LinkButtons({ links, theme, preferPlugin, open }: {
  links: CnbLink[]; theme: Theme; preferPlugin: boolean; open(link: CnbLink): void;
}) {
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? links : links.slice(0, 3);
  function activate(action: () => void) {
    setError("");
    action();
  }
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        {visible.map((link) => {
          const { title, primary, alternate } = linkActions(link, preferPlugin, open, setError);
          const repo = link.repository.length > 24 ? `…${link.repository.slice(-23)}` : link.repository;
          return (
            <View key={cnbLinkUrl(link)} style={{ flexDirection: "row", alignItems: "center", maxWidth: "100%" }}>
              <View style={{ flexShrink: 1 }}>
                <ActionButton theme={theme} small label={`${repo} · ${title}`} icon={primary.icon}
                  accessibilityLabel={primary.label} onPress={() => activate(primary.onPress)} />
              </View>
              <IconButton theme={theme} size={26} iconSize={13} {...alternate} onPress={() => activate(alternate.onPress)} />
            </View>
          );
        })}
        {links.length > 3 ? <ActionButton theme={theme} small subtle label={expanded ? "收起" : `另有 ${links.length - 3} 个链接`}
          onPress={() => setExpanded(!expanded)} /> : null}
      </View>
      {error ? <Text style={{ fontSize: 12, color: theme.colors.statusDanger }}>{error}</Text> : null}
    </View>
  );
}
