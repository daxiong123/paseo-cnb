import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { listEntry, number, type attachmentPage, type attachmentItem, type searchIssues } from "../shared/cnb.ts";
import { CnbHttpError, issueExcerpt, parseIssueUrl, requirePageAccount, type cnb, type Repository } from "./cnb.ts";
import type { inboxRepositories } from "./inbox-repositories.ts";

type Client = Pick<ReturnType<typeof cnb>, "repo" | "item" | "list">;
type Attachment = RpcOutput<typeof searchIssues>["items"][number];
const limit = 6;

type Scope = RpcInput<typeof attachmentPage> | RpcInput<typeof attachmentItem>;

export async function verifyAttachmentScope(client: Pick<ReturnType<typeof cnb>, "account">, repo: Repository, input: Scope) {
  if (input.expected && (input.expected.id !== repo.id || input.expected.path !== repo.path)) {
    console.warn("cnb.attachment.repository-changed", {
      workspaceId: input.workspaceId, expectedId: input.expected.id, repositoryId: repo.id,
    });
    throw new Error("项目的 CNB 仓库已变化，请重新打开 ISSUE 选择器");
  }
  await requirePageAccount(client, input.username);
}

export async function loadAttachment(client: Pick<Client, "item">, repo: Repository, id: string): Promise<Attachment> {
  return issueAttachment(repo, await client.item(repo, "issues", id));
}

export function issueAttachment(repo: Repository, issue: Awaited<ReturnType<Client["item"]>>): Attachment {
  return {
    repository: { id: repo.id, path: repo.path },
    number: issue.number,
    ...issueExcerpt(issue),
  };
}

// Never turn a scoped search into a cross-project lookup, even for a pasted URL.
export async function readAttachmentPage(client: Pick<Client, "list" | "item">, repo: Repository, query: string, page: number) {
  const link = parseIssueUrl(query);
  if (link && link.path !== repo.path) throw new Error("链接属于其他仓库，请在对话的 CNB ISSUE 按钮中选择「跨仓库」");
  const id = number.safeParse(link?.number ?? query.replace(/^#/, ""));
  if (id.success) {
    const issue = await client.item(repo, "issues", id.data);
    return { items: [listEntry.parse(issue)], more: false };
  }
  if (query.startsWith("#") || /:\/\//.test(query) || query.length > 255) {
    throw new Error("请输入关键词、有效的 #编号或本仓库的 ISSUE 链接");
  }
  return client.list(repo, "issues", page, query, { recentOpen: true });
}

export async function findAttachments(client: Client, query: string, discover: () => ReturnType<typeof inboxRepositories>) {
  const reference = parseIssueUrl(query);
  if (reference) return { items: [await loadAttachment(client, await client.repo(reference.path), reference.number)] };
  // Do not forward an unrelated pasted URL (including its query string) as a CNB keyword.
  if (query.length > 255 || /:\/\//.test(query)) return { items: [] };
  const id = number.safeParse(query.replace(/^#/, ""));
  if (query.startsWith("#") && !id.success) return { items: [] };
  const { candidates, discoveryIssues } = await discover();
  // Only suggest a default for an unambiguous catalog.
  if (!query) {
    if (discoveryIssues.length) throw new Error(`无法确认唯一的 CNB 仓库，请在 CNB 待办核对。\n${discoveryIssues[0].error}`);
    if (candidates.length !== 1) return { items: [] };
  }
  const failures = discoveryIssues.map((issue) => issue.error);
  const items: Attachment[] = [];
  const terms = query.toLowerCase().split(/\s+/);
  // Keep repository order stable, cap in-flight requests and fill gaps after a failed detail.
  for (let offset = 0; offset < candidates.length && items.length < limit; offset += 4) {
    const groups = await Promise.all(candidates.slice(offset, offset + 4).map(async ({ repo }) => {
      if (id.success) return [{ repo, number: id.data }];
      try {
        const list = await client.list(repo, "issues", 1, query, { recentOpen: !query });
        return list.items.filter((row) => terms.every((term) => row.title.toLowerCase().includes(term)))
          .map((row) => ({ repo, number: row.number }));
      } catch (error) {
        console.warn("cnb.attachment.search.failed", { repositoryId: repo.id });
        failures.push(error instanceof Error ? error.message : String(error));
        return [];
      }
    }));
    const matches = groups.flat();
    while (matches.length && items.length < limit) {
      const batch = matches.splice(0, Math.min(4, limit - items.length));
      const loaded = await Promise.all(batch.map(async ({ repo, number }) => {
        try {
          return await loadAttachment(client, repo, number);
        } catch (error) {
          // A number normally exists only in a subset of the user's repositories.
          if (id.success && error instanceof CnbHttpError && error.status === 404) return null;
          console.warn("cnb.attachment.detail.failed", { repositoryId: repo.id, number });
          failures.push(error instanceof Error ? error.message : String(error));
          return null;
        }
      }));
      for (const item of loaded) if (item) items.push(item);
    }
  }
  if (!items.length && failures.length) throw new Error(`部分仓库无法搜索 ISSUE，请在 CNB 待办核对。\n${failures[0]}`);
  return { items };
}
