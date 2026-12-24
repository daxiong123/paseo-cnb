import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { number, resource, slug } from "./cnb.ts";

export const cnbLink = z.object({ repository: slug, resource, number });
export type CnbLink = z.infer<typeof cnbLink>;

// Parse the original string, before a URL implementation can normalize away traversal
// segments or credentials. Only the canonical identity may travel in a screen URL.
export function parseCnbLink(input: string): CnbLink | null {
  const match = /^https:\/\/cnb\.cool\/([^?#\s]+)\/-\/(issues|pulls)\/(\d+)\/?(?:[?#][^\s]*)?$/i.exec(input.trim());
  if (!match) return null;
  const link = cnbLink.safeParse({ repository: match[1], resource: match[2], number: match[3] });
  return link.success ? link.data : null;
}

export function cnbLinkUrl(link: CnbLink) {
  return `https://cnb.cool/${link.repository}/-/${link.resource}/${link.number}`;
}

export function cnbLinkTitle(link: CnbLink) {
  return `${link.resource === "issues" ? "ISSUE" : "PR"} #${link.number}`;
}

// The transcript includes tool calls and reasoning. Inspect only visible message text,
// newest message first. Do not keep message bodies, query strings or fragments.
export function messageLinks(entries: readonly { item: { type: string; text?: string } }[], limit = 3) {
  const links = new Map<string, CnbLink>();
  for (let i = entries.length - 1; i >= 0 && links.size < limit; i--) {
    const { item } = entries[i];
    if ((item.type !== "assistant_message" && item.type !== "user_message") || !item.text) continue;
    for (const link of findCnbLinks(item.text)) {
      links.set(cnbLinkUrl(link), link);
      if (links.size === limit) break;
    }
  }
  return [...links.values()];
}

export function findCnbLinks(text: string) {
  const links = new Map<string, CnbLink>();
  const urls = /(?:^|[\s([{<"'\x60*|“‘（【，。；：、！？\u4e00-\u9fff])(https:\/\/cnb\.cool\/[^\s<>"'\x60*|()[\]{}，。；：、！？【】（）“”‘’\u4e00-\u9fff]+)/gi;
  for (const match of text.matchAll(urls)) {
    const link = parseCnbLink(match[1].replace(/[.,;:!]+$/, ""));
    if (link) links.set(cnbLinkUrl(link), link);
  }
  return [...links.values()];
}

export const resolveCnbLink = defineRpc({
  name: "cnb.resolve-link",
  input: z.object({
    repository: slug, username: z.string().min(1), workspaceId: z.string().min(1).optional(),
  }).strict(),
  output: z.object({
    match: z.object({
      projectId: z.string().min(1), repositoryId: z.string().min(1), workspaceId: z.string().min(1).nullable(),
    }).nullable(),
    discoveryFailures: z.number().int().nonnegative(),
  }),
});
