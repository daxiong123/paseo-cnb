import type { PluginComposer } from "@getpaseo/plugin/client";
import type { IssueReference } from "../shared/cnb.ts";
import { hasIssuePrompt, issuePrompt, issuePromptCount, referenceKey } from "../shared/issue-prompt.ts";

export type Draft = Pick<PluginComposer, "prompt" | "setPrompt">;
export type Insertion = { key: string; number: string; url: string; text: string; separator: string };
export class EditedIssueReference extends Error {}

export function insertIssue(draft: Draft, item: IssueReference): Insertion {
  if (hasIssuePrompt(draft.prompt, item)) {
    throw new Error("草稿中已有此 ISSUE 的引用，请在输入框中核对");
  }
  const text = issuePrompt(item);
  const separator = !draft.prompt || draft.prompt.endsWith("\n\n") ? "" : draft.prompt.endsWith("\n") ? "\n" : "\n\n";
  // Leave the cursor in a fresh paragraph, outside the quoted ISSUE body.
  draft.setPrompt(draft.prompt + separator + text + "\n\n");
  return { key: referenceKey(item.repository.id, item.number), number: item.number, url: item.url, text, separator };
}

// Never restore a saved copy of the prompt. Only remove one unchanged block
// from the current text, including our separator if it is still there.
export function removeIssue(draft: Draft, insertion: Insertion, others: Iterable<Insertion> = []) {
  const { prompt } = draft;
  const { text, separator } = insertion;
  const start = prompt.indexOf(text);
  const end = start + text.length;
  if (start === -1 || start !== prompt.lastIndexOf(text) || issuePromptCount(prompt, insertion) !== 1 ||
      (start > 0 && prompt[start - 1] !== "\n") || (end < prompt.length && prompt[end] !== "\n")) {
    throw new EditedIssueReference("引用已编辑或重复，请在输入框中手动移除");
  }
  const prefix = prompt.slice(0, start);
  const before = separator && prefix.endsWith(separator) ? prefix.slice(0, -separator.length) : prefix;
  const after = prompt.slice(end);
  const tail = after.startsWith("\n\n") ? after.slice(2) : after;
  // Adjacent inserts share one paragraph boundary. Transfer its ownership so
  // removing both in either order restores the user's original whitespace.
  const gap = before && tail && !tail.startsWith("\n") && after !== tail ? separator : "";
  const next = gap && Array.from(others).find((other) => !other.separator && tail.startsWith(other.text));
  draft.setPrompt(before + gap + tail);
  if (next) next.separator = gap;
}

export function selectionLabel(selected: readonly Insertion[]) {
  if (selected.length === 0) return "CNB ISSUE";
  return selected.length === 1 ? `ISSUE #${selected[0].number}` : `CNB ISSUE · ${selected.length}`;
}
