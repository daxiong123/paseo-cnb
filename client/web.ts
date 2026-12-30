import type { Platform } from "react-native";
import { parseCnbLink, type CnbLink } from "../shared/links.ts";

// The SDK exposes neither a Markdown link callback nor DOM types. Keep these
// host-specific selectors local and leave unrecognized renderers to Paseo.
const paneSelector = '[data-testid^="workspace-pane-"], [data-testid="detail-chat"]';
const scrollSelector = '[data-testid="agent-chat-scroll"]';
const messageSelector = '[data-bctlkind], [data-testid="assistant-message"], [data-testid="user-message"]';
const inputRoot = '[data-testid="message-input-root"]';
const inputSelector = "textarea[data-composer-input]";
const deckSelector = '[data-testid^="workspace-deck-entry-"]';
const autocompleteSelector = '[data-testid="composer-autocomplete-popover"]';

interface ComposerPane {
  querySelectorAll(selector: string): ArrayLike<{ value: string; getClientRects(): ArrayLike<unknown> }>;
}

// Only inspect the editor in the pill's own pane. Never write to the DOM or
// pick between editors when a pane is switching to another presentation.
export function visibleChatPrompt(platform: typeof Platform.OS, anchor: unknown) {
  if (platform !== "web") return;
  const pane = (anchor as { closest?(selector: string): ComposerPane | null } | null)?.closest?.(paneSelector);
  if (!pane) return;
  const inputs = pane.querySelectorAll(`${inputRoot} ${inputSelector}`);
  if (inputs.length === 1 && inputs[0].getClientRects().length) return inputs[0].value;
}

type SubmitEvent = Pick<ChatClick, "isTrusted" | "defaultPrevented" | "preventDefault" | "stopPropagation"> & {
  type: string; target: ComposerElement | null; key?: string; shiftKey?: boolean;
  isComposing?: boolean; keyCode?: number; button?: number; repeat?: boolean;
};
interface ComposerElement {
  closest(selector: string): ComposerElement | null;
  querySelector(selector: string): ComposerElement | null;
  value?: string;
  addEventListener(name: string, handler: (event: SubmitEvent) => void, capture: true): void;
  removeEventListener(name: string, handler: (event: SubmitEvent) => void, capture: true): void;
}
interface ComposerDom {
  closest?(selector: string): ComposerDom | null;
  querySelector?(selector: string): unknown;
  ownerDocument?: ComposerDom;
}

// Enter accepts an open slash-command or file-mention completion. Paseo draws
// the popover beside the composer in the same workspace entry.
function autocompleteOpen(pane: ComposerElement | null) {
  if (!pane) return false;
  const dom = pane as unknown as ComposerDom;
  const scope = dom.closest?.(deckSelector) ?? dom.ownerDocument ?? dom;
  return Boolean(scope.querySelector?.(autocompleteSelector));
}

// Paseo 0.22.3 has no cancellable prompt hook. The composer sends from
// its live textarea, which can be ahead of useComposers by a paint.
export function bindChatSubmit(
  platform: typeof Platform.OS, anchor: unknown,
  check: (prompt: string) => "ready" | "loading" | "missing",
  blocked: (reason: "loading" | "missing") => void,
) {
  if (platform !== "web") return;
  const pane = (anchor as ComposerElement | null)?.closest?.(paneSelector) ?? null;
  if (!pane) return;
  function guard(event: SubmitEvent) {
    const { target } = event;
    if (!target || !event.isTrusted || event.defaultPrevented) return;
    if (event.type === "keydown" && (event.key !== "Enter" || event.shiftKey ||
        event.isComposing || event.keyCode === 229)) return;
    if (event.type === "keydown" && autocompleteOpen(pane)) return;
    const root = target.closest(inputRoot);
    if (!root || root.closest(paneSelector) !== pane) return;
    if (event.type === "click") {
      // Match the submit glyph, never the stop, microphone or plugin controls.
      const button = target.closest('[role="button"]');
      if (event.button !== 0 || !button?.querySelector("svg.lucide-arrow-up") ||
          button.closest('[data-testid="agent-controls-toolbar"]')) return;
    }
    const input = root.querySelector(inputSelector);
    if (!input || (event.type === "keydown" && target !== input) || input.value === undefined) return;
    const reason = check(input.value);
    if (reason === "ready") return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) blocked(reason);
  }
  pane.addEventListener("keydown", guard, true);
  pane.addEventListener("click", guard, true);
  return () => {
    pane.removeEventListener("keydown", guard, true);
    pane.removeEventListener("click", guard, true);
  };
}

interface ChatElement {
  readonly textContent?: string | null;
  closest(selector: string): ChatElement | null;
  getAttribute(name: string): string | null;
  addEventListener(name: "click", handler: (event: ChatClick) => void, capture: true): void;
  removeEventListener(name: "click", handler: (event: ChatClick) => void, capture: true): void;
}

// GenUI's inline Markdown uses a Text with role="link" and no href. Paseo
// identifies the contributing plugin and the source message in the row key.
function isGenUiRow(row: ChatElement) {
  const key = row.getAttribute("data-history-row-id");
  const messageId = row.getAttribute("data-message-id");
  if (!key || !messageId) return false;
  try {
    const parts: unknown = JSON.parse(key);
    return Array.isArray(parts) && parts[0] === "genui" && parts[1] === messageId;
  } catch (error) {
    if (error instanceof SyntaxError) return false;
    throw error;
  }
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
    // Option/Alt+click opens the plugin like a plain click. Other modifiers stay
    // with the host (new tab, browser, selection).
    if (!event.isTrusted || event.defaultPrevented || event.button !== 0 ||
        event.metaKey || event.ctrlKey || event.shiftKey) return;
    const link = event.target?.closest?.("[data-bclinkhref], a[href]") ?? event.target?.closest?.('[role="link"]');
    if (!link || link.getAttribute("download") !== null) return;
    if (link.closest(scrollSelector)?.closest(paneSelector) !== pane) return;
    const href = link.getAttribute("data-bclinkhref") ?? link.getAttribute("href");
    const message = link.closest(messageSelector);
    if (message) {
      const kind = message.getAttribute("data-bctlkind");
      if (!href || (kind !== null && (kind !== "assistant_message" && kind !== "user_message" ||
          message.getAttribute("data-bctlagent") !== agentId))) return;
    } else {
      const row = link.closest('[data-plugin-row="true"]');
      if (!row || !isGenUiRow(row)) return;
    }
    const detail = parseCnbLink(href ?? link.textContent ?? "");
    if (!detail) return;
    event.preventDefault();
    event.stopPropagation();
    open(detail);
  }

  pane.addEventListener("click", activate, true);
  return () => pane.removeEventListener("click", activate, true);
}
