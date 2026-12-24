import type { PluginComposer } from "@getpaseo/plugin/client";
import type { RpcInput } from "@getpaseo/plugin";
import type { draftStatus, IssueReference } from "../shared/cnb.ts";
import { hasIssuePrompt, issuePrompt, issuePromptCount, referenceKey } from "../shared/issue-prompt.ts";

export type Draft = Pick<PluginComposer, "prompt" | "setPrompt">;
type Status = RpcInput<typeof draftStatus>;
export type Report = (stage: Status["stage"], editor?: Status["editor"]) => void;
export type Insertion = Pick<IssueReference, "repository" | "number" | "url"> & {
  key: string; text: string; separator: string; report?: Report; cross?: boolean; missing?: boolean; username?: string;
};
export class EditedIssueReference extends Error {}

export function missingIssues(inserted: Map<string, Insertion>, prompt: string) {
  return [...inserted.values()].filter((item) => !hasIssuePrompt(prompt, item));
}

// Replacing a nonempty draft (including Slash Commands with explicit arguments)
// must not silently revoke a selection. Keep its identity until the user decides.
export function reconcileIssues(inserted: Map<string, Insertion>, prompt: string) {
  for (const [key, item] of inserted) {
    if (!prompt) {
      item.report?.("cleared");
      inserted.delete(key);
      continue;
    }
    const missing = !hasIssuePrompt(prompt, item);
    if (missing && !item.missing) item.report?.("changed");
    item.missing = missing;
  }
}

// The conversation owns the write. The picker may disappear during the RPC,
// so resolve the destination (and its latest text) only after it completes.
export function conversationWriter(
  inserted: Map<string, Insertion>,
  resolve: (username: string) => Draft | undefined,
  visiblePrompt?: () => string | undefined,
) {
  type Pending = { notify?: () => void; report?: Report };
  let pending: Pending | undefined;
  return {
    dismissMissing(prompt: string) {
      if (pending) throw new Error("正在带入 ISSUE，请等待写入完成");
      for (const item of missingIssues(inserted, prompt)) {
        item.report?.("dismissed");
        inserted.delete(item.key);
      }
    },
    checkSend(prompt: string) {
      if (pending) {
        pending.report?.("blocked-loading");
        return "loading";
      }
      const missing = missingIssues(inserted, prompt);
      if (!missing.length) return "ready";
      for (const item of missing) item.report?.("blocked-missing");
      return "missing";
    },
    published() { pending?.notify?.(); },
    cancel() {
      const request = pending;
      pending = undefined;
      request?.notify?.();
    },
    async add(username: string, read: () => Promise<IssueReference>, report?: Report, cross = false) {
      if (pending) throw new Error("正在带入 ISSUE，请稍后再试");
      const request: Pending = { report };
      pending = request;
      const current = () => {
        const draft = pending === request && resolve(username);
        if (!draft) throw new Error("原对话或账号已变化，请在目标对话重新选择 ISSUE");
        return draft;
      };
      // setPrompt returns void. Wait for the host's published snapshot, without
      // reapplying the write if the user changes the draft in the meantime.
      const waitForPublication = () => new Promise<void>((done) => {
        const timer = setTimeout(done, 1500);
        request.notify = () => { clearTimeout(timer); done(); };
      });
      let written = false;
      let editor: Status["editor"] = "unavailable";
      try {
        const reference = await read();
        const inSync = (draft: Draft) => {
          const visible = visiblePrompt?.();
          editor = visible === undefined ? "unavailable" : visible === draft.prompt ? "matched" : "mismatch";
          return editor !== "mismatch";
        };
        if (!inSync(current())) await waitForPublication();
        const draft = current();
        if (!inSync(draft)) throw new Error("输入框与草稿尚未同步，请稍后重试");
        const receipt = insertIssue(draft, reference);
        written = true;
        const confirmed = (snapshot: Draft) => inSync(snapshot) && snapshot.prompt.includes(receipt.text);
        if (!confirmed(current())) await waitForPublication();
        if (!confirmed(current())) throw new Error("未能在当前输入框确认完整引用，请核对草稿后重试");
        receipt.report = report;
        receipt.cross = cross;
        receipt.username = username;
        inserted.set(receipt.key, receipt);
        report?.("confirmed", editor);
      } catch (error) {
        report?.(written ? "unconfirmed" : "failed", editor);
        throw error;
      } finally {
        if (pending === request) pending = undefined;
      }
    },
  };
}

export function insertIssue(draft: Draft, item: IssueReference): Insertion {
  if (hasIssuePrompt(draft.prompt, item)) {
    throw new Error("草稿中已有此 ISSUE 的引用，请在输入框中核对");
  }
  const text = issuePrompt(item);
  const separator = !draft.prompt || draft.prompt.endsWith("\n\n") ? "" : draft.prompt.endsWith("\n") ? "\n" : "\n\n";
  // Leave the cursor in a fresh paragraph, outside the quoted ISSUE body.
  draft.setPrompt(draft.prompt + separator + text + "\n\n");
  return { key: referenceKey(item.repository.id, item.number), repository: item.repository, number: item.number, url: item.url, text, separator };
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
