import type { IssueReference } from "../shared/cnb.ts";
import { hasIssuePrompt, referenceKey } from "../shared/issue-prompt.ts";
import { insertIssue, removeIssue, type Draft, type Insertion } from "./issue-prompt.ts";

export type DraftState = "ready" | "pending" | "clearing" | "missing";

// Setup and composer mount separately. A closed mobile sheet only has a stale
// prompt snapshot. Never use it to overwrite typing done since dismissal.
export function workspaceDraft() {
  let owned: Insertion | undefined;
  return {
    removal() {
      if (!owned) return null;
      return { clearing: true as const, number: owned.number, url: owned.url };
    },
    sync(draft: Draft | null, selectedId: string | null, pending: IssueReference | null): DraftState {
      if (owned && owned.key !== selectedId) {
        if (!draft) return "clearing";
        if (hasIssuePrompt(draft.prompt, owned)) {
          removeIssue(draft, owned);
          // Wait for the host to publish its updated prompt before releasing ownership.
          return "clearing";
        }
        owned = undefined;
      }
      if (!selectedId) return "ready";
      if (owned) {
        if (!draft) return pending ? "pending" : "ready";
        return hasIssuePrompt(draft.prompt, owned) ? "ready" : "missing";
      }
      if (!pending || referenceKey(pending.repository.id, pending.number) !== selectedId) return "missing";
      if (!draft) return "pending";
      owned = insertIssue(draft, pending);
      // setPrompt is a command. SDK snapshots confirm the new text on a later render.
      return hasIssuePrompt(draft.prompt, owned) ? "ready" : "pending";
    },
    release() { owned = undefined; },
  };
}
