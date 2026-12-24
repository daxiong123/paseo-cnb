import type { Platform } from "react-native";
import { parseCnbLink, type CnbLink } from "../shared/links.ts";

// The SDK exposes neither a Markdown link callback nor DOM types. Keep these
// host-specific selectors local and leave unrecognized renderers to Paseo.
const paneSelector = '[data-testid^="workspace-pane-"], [data-testid="detail-chat"]';
const scrollSelector = '[data-testid="agent-chat-scroll"]';
const messageSelector = '[data-bctlkind], [data-testid="assistant-message"], [data-testid="user-message"]';

interface ChatElement {
  closest(selector: string): ChatElement | null;
  getAttribute(name: string): string | null;
  addEventListener(name: "click", handler: (event: ChatClick) => void, capture: true): void;
  removeEventListener(name: "click", handler: (event: ChatClick) => void, capture: true): void;
}

interface ChatClick {
  target: ChatElement | null;
  isTrusted: boolean;
  defaultPrevented: boolean;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

export function bindChatLinks(platform: typeof Platform.OS, anchor: unknown, agentId: string, open: (link: CnbLink) => void) {
  if (platform !== "web") return;
  const pane = (anchor as ChatElement | null)?.closest?.(paneSelector);
  if (!pane) {
    console.warn("cnb.chat-link.unsupported", { agentId, reason: "missing-chat-pane" });
    return;
  }

  function activate(event: ChatClick) {
    if (!event.isTrusted || event.defaultPrevented || event.button !== 0 ||
        event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    // Better Paseo renders a span with data-bclinkhref. Native Markdown uses an anchor.
    const link = event.target?.closest?.("[data-bclinkhref], a[href]");
    if (!link || link.getAttribute("download") !== null) return;
    const message = link.closest(messageSelector);
    if (!message || message.closest(scrollSelector)?.closest(paneSelector) !== pane) return;
    const kind = message.getAttribute("data-bctlkind");
    if (kind !== null && (kind !== "assistant_message" && kind !== "user_message" ||
        message.getAttribute("data-bctlagent") !== agentId)) return;
    const detail = parseCnbLink(link.getAttribute("data-bclinkhref") ?? link.getAttribute("href") ?? "");
    if (!detail) return;
    event.preventDefault();
    event.stopPropagation();
    open(detail);
  }

  pane.addEventListener("click", activate, true);
  return () => pane.removeEventListener("click", activate, true);
}
