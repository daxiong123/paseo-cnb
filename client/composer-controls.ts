import type { ComponentType, FunctionComponent } from "react";
import type { PluginSidebarItemProps } from "@getpaseo/plugin/client";

// Both contributions are newer than the minimum supported SDK.
export type ChatProps = Pick<PluginSidebarItemProps, "host" | "theme" | "openScreen"> & {
  agentId: string;
  openPopover?: PluginSidebarItemProps["openPopover"];
};
export type PillProps = ChatProps & Pick<PluginSidebarItemProps, "openPopover"> & { workspaceId: string };
export type Pill = ComponentType<{ icon: string; label: string; title: string; onPress(): void }>;
export type ComposerControls = {
  addComposerPillItem?(item: { id: string; title: string; Component: ComponentType<PillProps> }): () => void;
  addChatFooterItem?(item: { id: string; Component: ComponentType<ChatProps> }): () => void;
};

export function registerChatLinkItem(client: ComposerControls, pill: Pill | undefined, Component: FunctionComponent<ChatProps>) {
  // Timeline renderers can pull the model and time over the chat footer.
  // Register a single reader outside the timeline whenever the host supports it.
  const id = "cnb-links";
  if (pill && client.addComposerPillItem) {
    client.addComposerPillItem({ id, title: "CNB 链接", Component });
  } else {
    client.addChatFooterItem?.({ id, Component });
  }
}
