import type { IssueReference } from "./cnb.ts";

export function referenceKey(repositoryId: string, number: string) {
  return `${repositoryId}:${number}`;
}

// Keep the identity on two separate lines. Quoting every body line prevents
// text in a remote ISSUE from impersonating another reference.
export function issuePrompt(item: IssueReference) {
  const title = item.title.replace(/[\r\n]+/g, " ").trim();
  const body = item.body.replace(/\r\n?/g, "\n").trim();
  const lines = [`CNB ISSUE #${item.number} · ${title}`, item.url];
  if (body) lines.push(...body.split("\n").map((line) => "> " + line));
  if (item.truncated) lines.push("> （正文已截断，完整内容见上方链接）");
  return lines.join("\n");
}

// The user may edit the excerpt before sending. Require the selected number
// and its canonical URL together, not a title or a coincidental number.
export function issuePromptCount(prompt: string, item: Pick<IssueReference, "number" | "url">) {
  const lines = prompt.split(/\r?\n/);
  const prefix = `CNB ISSUE #${item.number} · `;
  return lines.filter((line, i) => line.startsWith(prefix) && lines[i + 1]?.trim() === item.url).length;
}

export function hasIssuePrompt(prompt: string, item: Pick<IssueReference, "number" | "url">) {
  return issuePromptCount(prompt, item) > 0;
}
