import type { PluginClientContext } from "@getpaseo/plugin/client";
import { registerChatLinks } from "./client/chat-links";
import { LinkProvider } from "./client/cnb-links";
import { CnbLinkScreen } from "./client/link-screen";
import { cnbLink, cnbLinkTitle } from "./shared/links";
import { CnbWorkspacePanel } from "./client/workspace";
import { CnbInboxEntry, CnbInboxScreen } from "./client/pull-inbox";
import { ConnectionSettings } from "./client/settings";
import { registerIssuePicker } from "./client/issue-picker";
import { registerNewWorkspaceIssue } from "./client/new-workspace";
import { autoSync } from "./shared/cnb";

export default function contribute(client: PluginClientContext) {
  const openScreen: PluginClientContext["openScreen"] = (input) => client.openScreen(input);
  client.addSettingsScreen({ id: "connection", title: "CNB 连接", icon: "KeyRound", Component: ConnectionSettings });
  client.addWorkspacePanel({
    id: "cnb",
    title: "CNB",
    icon: "GitPullRequest",
    locations: ["workspace", "explorer"],
    Component: (props) => (
      <LinkProvider openScreen={openScreen} workspaceId={props.workspaceId}><CnbWorkspacePanel {...props} /></LinkProvider>
    ),
  });
  registerIssuePicker(client);
  registerNewWorkspaceIssue(client);
  client.addScreen({
    id: "inbox", title: "CNB 待办",
    Component: (props) => <LinkProvider openScreen={openScreen}><CnbInboxScreen {...props} /></LinkProvider>,
  });
  client.addScreen({
    id: "detail",
    title: (params) => {
      const link = cnbLink.safeParse(params);
      return link.success ? `CNB ${cnbLinkTitle(link.data)}` : "CNB 链接";
    },
    Component: (props) => (
      <LinkProvider openScreen={openScreen} workspaceId={props.params.workspaceId}><CnbLinkScreen {...props} /></LinkProvider>
    ),
  });
  registerChatLinks(client);
  client.addSidebarHeaderItem({ id: "inbox", title: "CNB 待办", Component: CnbInboxEntry });
  let polling = false;
  async function poll() {
    if (polling) return;
    polling = true;
    try {
      await client.rpc(autoSync, {});
    } catch (error) {
      console.error("Better Paseo CNB: 自动同步请求失败", error);
    } finally {
      polling = false;
    }
  }
  // shortcut: the connected client ticks the poller, use a daemon startup hook for unattended sync.
  void poll();
  const timer = setInterval(() => { void poll(); }, 60_000);
  return () => clearInterval(timer);
}
