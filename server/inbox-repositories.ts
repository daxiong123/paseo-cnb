import type { RpcOutput } from "@getpaseo/plugin";
import type { pullInbox } from "../shared/pulls.ts";
import { resolveManualRepository, type cnb, type Repository } from "./cnb.ts";
import { cnbRemotes, selectGitRepository, workspacePages, type Paseo } from "./workspaces.ts";

// The composer supplies a query but no workspace. Use the same verified repositories as the inbox.
export async function inboxRepositories(paseo: Paseo, projects: Record<string, Repository>, client: Pick<ReturnType<typeof cnb>, "repo">, preferredWorkspaceId?: string) {
  const workspaces = new Map<string, string>();
  for await (const entries of workspacePages(paseo)) {
    for (const workspace of entries) {
      if (!workspace.archivingAt && (workspace.id === preferredWorkspaceId || !workspaces.has(workspace.projectId))) workspaces.set(workspace.projectId, workspace.id);
    }
  }
  const candidates = new Map<string, { repo: Repository; projectId: string; workspaceId: string | null }>();
  const catalog = await paseo.projects.list();
  const knownProjects = new Map(catalog.projects.map((project) => [project.projectId, project]));
  function include(repo: Repository, projectId: string, workspaceId: string | null) {
    const existing = candidates.get(repo.id);
    if (!existing || workspaceId === preferredWorkspaceId || (!existing.workspaceId && (workspaceId || !knownProjects.has(existing.projectId)))) {
      candidates.set(repo.id, { repo, projectId, workspaceId });
    }
  }
  const discoveryIssues: RpcOutput<typeof pullInbox>["discoveryIssues"] = [];
  const projectIds = new Set([...Object.keys(projects), ...knownProjects.keys()]);
  const discovered = await Promise.all([...projectIds].map(async (projectId) => {
    const project = knownProjects.get(projectId);
    const manual = projects[projectId];
    const workspaceId = workspaces.get(projectId) ?? null;
    try {
      const repo = manual ? await resolveManualRepository(manual, client.repo)
        : project && await selectGitRepository(await cnbRemotes(project), client.repo);
      return repo ? { repo, projectId, workspaceId } : null;
    } catch (error) {
      console.warn("cnb.inbox.discovery.failed", { projectId });
      discoveryIssues.push({
        projectId, title: project?.projectDisplayName ?? manual?.path ?? projectId, workspaceId, error: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  }));
  for (const candidate of discovered) if (candidate) include(candidate.repo, candidate.projectId, candidate.workspaceId);
  return { candidates: [...candidates.values()], discoveryIssues };
}

// Match only repositories already verified by the inbox. Never probe or auto-pair a
// repository supplied by a chat message. A workspace hint is only a tie breaker.
export function matchCnbLink(repository: string, catalog: Awaited<ReturnType<typeof inboxRepositories>>) {
  const matches = catalog.candidates.filter(({ repo }) => repo.path === repository);
  if (matches.length > 1) throw new Error("多个仓库使用相同的 CNB 路径，请核对仓库配对");
  const [target] = matches;
  return {
    match: target ? { projectId: target.projectId, repositoryId: target.repo.id, workspaceId: target.workspaceId } : null,
    discoveryFailures: catalog.discoveryIssues.length,
  };
}
