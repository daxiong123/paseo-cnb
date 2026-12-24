import type { Platform } from "react-native";
import type { Draft } from "./issue-prompt.ts";

// Paseo 0.22.3 mounts compact composer contributions only inside the model
// menu. Scope the Web editor to the setup field's own creation form.
const setupRow = '[data-testid="new-workspace-ref-picker-row"]';
const submit = '[data-testid="workspace-create-submit"]';
const editor = '[data-testid="message-input-root"] textarea[data-composer-input]';

interface Element {
  parentElement: Element | null;
  closest(selector: string): Element | null;
  matches(selector: string): boolean;
  querySelectorAll(selector: string): ArrayLike<Element>;
}

interface Input extends Element {
  value: string;
  disabled: boolean;
  readOnly: boolean;
  getClientRects(): ArrayLike<unknown>;
  ownerDocument: { defaultView: {
    HTMLTextAreaElement: { prototype: object };
    Event: new (name: string, options: { bubbles: boolean }) => unknown;
  } };
  dispatchEvent(event: unknown): void;
  addEventListener(name: "input", listener: () => void): void;
  removeEventListener(name: "input", listener: () => void): void;
}

export function workspaceWebDraft(platform: typeof Platform.OS, anchor: unknown) {
  if (platform !== "web") return null;
  const row = (anchor as Element | null)?.closest?.(setupRow);
  if (!row) return null;
  for (let form = row.parentElement; form; form = form.parentElement) {
    if (form.matches('body, [data-testid="compact-shell"], [data-testid="wide-shell"]')) break;
    const buttons = form.querySelectorAll(submit);
    if (!buttons.length) continue;
    const inputs = form.querySelectorAll(editor);
    if (buttons.length !== 1 || form.querySelectorAll(setupRow).length !== 1 || inputs.length !== 1) return null;
    const input = inputs[0] as Input;
    if (input.disabled || input.readOnly || !input.getClientRects().length) return null;
    const view = input.ownerDocument.defaultView;
    const setValue = Object.getOwnPropertyDescriptor(view.HTMLTextAreaElement.prototype, "value")?.set;
    if (!setValue) throw new Error("宿主不支持写入新建工作区草稿");
    return {
      get prompt() { return input.value; },
      setPrompt(text: string) {
        // Use the native setter so React observes the change through its normal
        // input event, including the prompt that Paseo hands to the first Agent.
        setValue.call(input, text);
        input.dispatchEvent(new view.Event("input", { bubbles: true }));
      },
      subscribe(listener: () => void) {
        input.addEventListener("input", listener);
        return () => input.removeEventListener("input", listener);
      },
    } satisfies Draft & { subscribe(listener: () => void): () => void };
  }
  return null;
}
