import type { RpcOutput } from "@getpaseo/plugin";
import type { inboxCount } from "../shared/pulls.ts";
import { requirePageAccount, type cnb, type Repository } from "./cnb.ts";
import { inboxRepositories } from "./inbox-repositories.ts";
import type { Paseo } from "./workspaces.ts";

type Client = Pick<ReturnType<typeof cnb>, "account" | "repoWithCounts" | "inbox" | "repo">;

async function countRelevant(client: Client, repo: Repository, kind: "assigned" | "review", username: string) {
  const keys = new Set<string>();
  let count = 0;
  console.info("cnb.inbox.count.paginate", { repositoryId: repo.id, kind });
  for (let page = 1; ; page++) {
    const result = await client.inbox(repo, kind, username, page);
    const key = result.pageKey ?? result.items.map((item) => item.number).join(",");
    if (keys.has(key)) throw new Error("CNB 待办分页未返回新的开放事项，请重新统计");
    keys.add(key);
    count += result.items.length;
    console.info("cnb.inbox.count.page", { repositoryId: repo.id, kind, page, more: result.more, count });
    if (!result.more) return count;
  }
}

async function countResource(client: Client, repo: Repository, kind: "issues" | "pulls", username: string) {
  const count = repo.openCounts?.[kind];
  if (count !== undefined) return count;

  // Older responses can omit one counter. Scan only that resource, never PR details.
  const numbers = new Set<string>();
  console.info("cnb.inbox.count.paginate", { repositoryId: repo.id, kind });
  for (let page = 1; ; page++) {
    const before = numbers.size;
    const result = await client.inbox(repo, kind, username, page);
    for (const item of result.items) {
      if (item.state === "open") numbers.add(item.number);
    }
    console.info("cnb.inbox.count.page", { repositoryId: repo.id, kind, page, more: result.more, count: numbers.size });
    if (!result.more) return numbers.size;
    if (numbers.size === before) throw new Error("CNB 待办分页未返回新的开放事项，请重新统计");
  }
}

export async function countInbox(paseo: Paseo, projects: Record<string, Repository>, client: Client,
  username: string, scope: "all" | "relevant" = "all"): Promise<RpcOutput<typeof inboxCount>> {
  await requirePageAccount(client, username);
  // Share identical lookups for this invocation only. Discovery still checks every
  // project's saved ID and deduplicates aliases by the verified repository ID.
  const lookups = new Map<string, Promise<Repository>>();
  const { candidates, discoveryIssues } = await inboxRepositories(paseo, projects, {
    repo(path) {
      const pending = lookups.get(path) ?? client.repoWithCounts(path);
      lookups.set(path, pending);
      return pending;
    },
  });
  const failures = discoveryIssues.map(({ title, error }) => ({ title, error }));
  let total = 0;
  for (let offset = 0; offset < candidates.length; offset += 4) {
    await Promise.all(candidates.slice(offset, offset + 4).map(async ({ repo, projectId }) => {
      try {
        let subtotal: number;
        if (scope === "relevant") {
          const issues = await countRelevant(client, repo, "assigned", username);
          const pulls = await countRelevant(client, repo, "review", username);
          subtotal = issues + pulls;
        } else {
          const issues = await countResource(client, repo, "issues", username);
          const pulls = await countResource(client, repo, "pulls", username);
          subtotal = issues + pulls;
        }
        if (scope === "all" && (repo.openCounts?.issues === undefined || repo.openCounts.pulls === undefined)) {
          const current = await client.repo(repo.path);
          if (current.id !== repo.id || current.path !== repo.path) throw new Error("统计期间 CNB 仓库已变化，请重新统计");
        }
        // Never include half a repository if the second counter or a later page failed.
        total += subtotal;
      } catch (error) {
        console.warn("cnb.inbox.count.repository.failed", { projectId, repositoryId: repo.id });
        failures.push({ title: repo.path, error: error instanceof Error ? error.message : String(error) });
      }
    }));
  }
  console.info("cnb.inbox.count", { repositories: candidates.length, total, failures: failures.length, scope });
  return { total, failures };
}
