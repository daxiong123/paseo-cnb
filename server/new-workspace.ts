import type { RpcInput } from "@getpaseo/plugin";
import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { issueKey, issueLoading, issueRemoval, issueSelection, issueSelectionKey, newWorkspaceAttachment, newWorkspaceIssues } from "../shared/cnb.ts";
import { hasIssuePrompt } from "../shared/issue-prompt.ts";
import { issueAttachment, readAttachmentPage } from "./attachments.ts";
import { requirePageAccount, type cnb, type Repository } from "./cnb.ts";
import { findIssue, issueMetadata, workspacePages } from "./workspaces.ts";

type ProjectTarget = (projectId: string, context: PluginHandlerContext) => Promise<{
  repo: Repository;
  client: Pick<ReturnType<typeof cnb>, "account" | "item" | "list">;
}>;

export function registerNewWorkspace(server: PluginServerContext, target: ProjectTarget) {
  server.handle(newWorkspaceIssues, async ({ projectId, query }, context) => {
    try {
      const { repo, client } = await target(projectId, context);
      const [{ username }, { items }] = await Promise.all([
        client.account(), readAttachmentPage(client, repo, query, 1),
      ]);
      const linked = new Set<string>();
      for await (const page of workspacePages(context.paseo, projectId)) {
        for (const workspace of page) {
          if (workspace.archivingAt) continue;
          const issue = issueMetadata(workspace);
          if (issue?.repositoryId === repo.id) linked.add(issue.number);
        }
      }
      const open = items.filter((item) => item.state === "open");
      console.info("cnb.new-workspace.list", { projectId, repositoryId: repo.id, count: open.length });
      return {
        username, repository: { id: repo.id, path: repo.path },
        items: open.map(({ number, title }) => ({ number, title, linked: linked.has(number) })),
      };
    } catch (error) {
      console.error("cnb.new-workspace.list.failed", { projectId });
      throw error;
    }
  });

  async function verify(input: RpcInput<typeof newWorkspaceAttachment>, context: PluginHandlerContext) {
    const { projectId, username, repository, number } = input;
    const { repo, client } = await target(projectId, context);
    if (repo.id !== repository.id || repo.path !== repository.path) {
      throw new Error("项目的 CNB 仓库已变化，请重新选择 ISSUE");
    }
    await requirePageAccount(client, username);
    const [issue, existing] = await Promise.all([
      client.item(repo, "issues", number),
      findIssue(context.paseo, projectId, repo.id, number),
    ]);
    if (issue.state !== "open") throw new Error("ISSUE 已关闭，请重新选择 ISSUE");
    if (existing) throw new Error("此 ISSUE 已关联工作区，请从 CNB 待办打开已有工作区");
    return { repo, issue };
  }

  server.handle(newWorkspaceAttachment, async (input, context) => {
    const trace = { projectId: input.projectId, repositoryId: input.repository.id, number: input.number };
    try {
      const { repo, issue } = await verify(input, context);
      console.info("cnb.new-workspace.snapshot", trace);
      return issueAttachment(repo, issue);
    } catch (error) {
      console.error("cnb.new-workspace.snapshot.failed", trace);
      throw error;
    }
  });

  server.addHook("workspace.create.before", async ({ request }, context) => {
    // Only handle an explicit selection from the New workspace form.
    const raw = request.metadata?.[issueSelectionKey];
    if (raw == null) return;
    const loading = issueLoading.safeParse(raw).data;
    if (loading) {
      const { projectId, repository, number } = loading;
      console.warn("cnb.new-workspace.loading", { projectId, repositoryId: repository.id, number });
      throw new Error(`正在带入 ISSUE #${number}，请等引用出现在草稿中后重试，或清除选择`);
    }
    const removal = issueRemoval.safeParse(raw);
    if (removal.success) {
      if (hasIssuePrompt(request.agent?.initialPrompt ?? "", removal.data)) {
        console.warn("cnb.new-workspace.removal-pending", { number: removal.data.number });
        throw new Error("旧的 ISSUE 引用尚未移除，请等待清除完成，或在输入框中手动删除引用");
      }
      const metadata = { ...request.metadata };
      delete metadata[issueSelectionKey];
      return { ...request, metadata };
    }
    const selection = issueSelection.parse(raw);
    const { projectId, repository, number } = selection;
    const trace = { projectId, repositoryId: repository.id, number };
    try {
      if (request.source.projectId !== projectId || request.metadata?.[issueKey] != null) {
        throw new Error("工作区的项目或 ISSUE 关联已变化，请重新选择 ISSUE");
      }
      const { repo, issue } = await verify(selection, context);
      // Paseo 0.22.3 launches the caller's original agent input even if this
      // hook returns a different one. Never silently create a contextless Agent.
      if (request.agent && !hasIssuePrompt(request.agent.initialPrompt ?? "", issue)) {
        console.warn("cnb.new-workspace.prompt-missing", trace);
        throw new Error(`首条消息缺少 ISSUE #${number} 的引用。请清除选择后重新选择 ISSUE`);
      }
      const metadata = { ...request.metadata };
      delete metadata[issueSelectionKey];
      metadata[issueKey] = { repositoryId: repo.id, path: repo.path, number };
      console.info("cnb.new-workspace.prepared", { ...trace, withAgent: !!request.agent });
      return { ...request, metadata };
    } catch (error) {
      console.error("cnb.new-workspace.prepare.failed", trace);
      throw error;
    }
  });
}
