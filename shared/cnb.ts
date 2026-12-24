import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const issueKey = "better-paseo-cnb.issue";
// Transient setup data. The creation hook replaces it with the normal workspace association.
export const issueSelectionKey = "better-paseo-cnb.issue-selection";
export const shareKey = "better-paseo-cnb.share-url";
export const slug = z.string().max(512).regex(/^[\w-][\w.-]*(?:\/[\w-][\w.-]*)+$/);
export const number = z.string().regex(/^[1-9]\d{0,19}$/);
export const resource = z.enum(["issues", "pulls"]);
const repositoryIdentity = z.object({ id: z.string().min(1), path: slug });
export const repository = repositoryIdentity.extend({ webUrl: z.url() })
  .refine((repo) => repo.webUrl === `https://cnb.cool/${repo.path}`, { path: ["webUrl"], message: "仓库链接与路径不一致" });
export const automation = z.object({
  repositoryId: z.string().min(1),
  since: z.number().int().positive(),
  commentsSince: z.number().int().positive().optional(),
  commentsUsername: z.string().min(1).optional(),
});
export const preferences = defineSettings({
  id: "repositories",
  scope: "host",
  version: 1,
  schema: z.object({
    preferPluginLinks: z.boolean().default(true),
    chatLinks: z.boolean().default(true),
    directChatLinks: z.boolean().default(false),
    relevantBadge: z.boolean().default(true),
    startProvider: z.string().min(1).max(512).optional(),
    startBases: z.record(z.string(), z.string().min(1).max(512)).default({}),
    projects: z.record(z.string(), repository).default({}),
    automation: z.record(z.string(), automation).default({}),
  }),
});
const workspaceId = z.string().min(1);
const workspace = z.object({ workspaceId });
const entry = z.object({ number, title: z.string(), state: z.string(), url: z.url() });
export const itemLabel = z.object({
  name: z.string().min(1).max(100),
  color: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
});
const itemMeta = {
  author: z.string().min(1).max(200).optional(),
  updatedAt: z.string().min(1).max(64).optional(),
  labels: z.array(itemLabel).max(20).optional(),
  commentCount: z.number().int().nonnegative().optional(),
};
export const listEntry = entry.extend({
  ...itemMeta,
  draft: z.boolean().optional(),
});
const linked = z.object({ id: workspaceId, title: z.string() });
export const shareUrl = z.url().refine((value) => /^https:\/\/[\w.-]+(?::\d+)?(?:\/[^\s()[\]?#<>]*)?$/.test(value), {
  message: "请填写团队可访问的 HTTPS 链接，链接中不应包含账号、查询参数或片段",
});
export const association = z.object({
  repositoryId: z.string().min(1),
  path: slug,
  number,
  branch: z.string().optional(),
  operation: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});
export const requestId = z.string().regex(/^[a-zA-Z0-9_-]{16,100}$/);

export function newRequestId(): string {
  return [Date.now(), Math.floor(Math.random() * 2 ** 32), Math.floor(Math.random() * 2 ** 32)]
    .map((part) => part.toString(36).padStart(7, "0")).join("-");
}

export const connection = defineRpc({
  name: "cnb.cli-connection",
  input: z.object({}).strict(),
  output: z.object({ username: z.string(), cliVersion: z.string() }),
});

export const workspaceContext = defineRpc({
  name: "cnb.workspace",
  input: workspace,
  output: z.object({
    projectId: z.string(),
    remotes: z.array(slug),
    branch: z.string().nullable(),
    branches: z.array(z.string()),
    issue: association.nullable(),
    shareUrl: shareUrl.nullable(),
    repository: repository.nullable(),
    repositoryError: z.string().nullable(),
  }),
});

export const inspectRepository = defineRpc({
  name: "cnb.repository",
  input: workspace.extend({ url: z.string().trim().max(1024) }),
  output: repository,
});

export const listItems = defineRpc({
  name: "cnb.list",
  input: workspace.extend({
    resource,
    repository: slug,
    repositoryId: z.string().min(1).optional(),
    username: z.string().min(1).optional(),
    page: z.number().int().min(1),
    keyword: z.string().trim().max(255),
  }),
  output: z.object({ items: z.array(listEntry), more: z.boolean() }),
});

export const getItem = defineRpc({
  name: "cnb.item",
  input: workspace.extend({
    resource: z.literal("issues"), number, repository: slug, repositoryId: z.string().min(1).optional(),
    username: z.string().min(1).optional(),
  }),
  output: entry.extend({
    ...itemMeta, body: z.string(), assignees: z.array(z.string().min(1)),
    workspace: linked.nullable(), related: z.array(linked),
  }),
});

const projectIssue = z.object({ projectId: z.string().min(1), repository: slug, repositoryId: z.string().min(1), number });
export const inboxIssue = defineRpc({
  name: "cnb.inbox-issue",
  input: projectIssue.extend({ username: z.string().min(1).optional() }),
  output: entry.extend({
    ...itemMeta,
    body: z.string(),
    repositoryId: z.string().min(1),
    workspace: linked.nullable(),
    related: z.array(linked),
    linkedBranch: z.string().nullable(),
    branches: z.array(z.string()),
    base: z.string().nullable(),
    workspaceError: z.string().nullable(),
    assignees: z.array(z.string().min(1)),
  }),
});

export const issueComment = z.object({
  id: z.string().min(1).max(200),
  author: z.string().min(1).max(200),
  body: z.string(),
  createdAt: z.string().max(64).optional(),
});
const issueCommentTarget = {
  repository: slug,
  repositoryId: z.string().min(1),
  number,
};
const commentsPage = { ...issueCommentTarget, username: z.string().min(1).optional(), page: z.number().int().min(1) };
const commentSubmission = {
  ...issueCommentTarget, requestId, username: z.string().min(1),
  body: z.string().trim().min(1).max(20_000),
};
export const issueComments = defineRpc({
  name: "cnb.issue-comments",
  input: z.discriminatedUnion("scope", [
    z.object({ scope: z.literal("project"), projectId: z.string().min(1), ...commentsPage }),
    z.object({ scope: z.literal("workspace"), workspaceId: z.string().min(1), ...commentsPage }),
  ]),
  output: z.object({ items: z.array(issueComment), more: z.boolean() }),
});
export const postIssueComment = defineRpc({
  name: "cnb.issue-comment",
  input: z.discriminatedUnion("scope", [
    z.object({ scope: z.literal("project"), projectId: z.string().min(1), ...commentSubmission }),
    z.object({ scope: z.literal("workspace"), workspaceId: z.string().min(1), ...commentSubmission }),
  ]),
  output: z.object({ comment: issueComment }),
});

export const createIssueWorkspace = defineRpc({
  name: "cnb.issue-workspace",
  input: projectIssue.extend({
    base: z.string().min(1).max(512),
    requestId,
    provider: z.string().min(1).max(512).optional(),
    thinkingOptionId: z.string().min(1).max(128).optional(),
    modeId: z.string().min(1).max(128).optional(),
    providerOptions: z.record(z.string(), z.unknown()).optional(),
  }),
  output: z.object({ workspace: linked, agentId: z.string().optional() }),
});

export const changeShareUrl = defineRpc({
  name: "cnb.share-url",
  input: workspace.extend({ url: shareUrl.nullable(), repositoryId: z.string().min(1) }),
  output: z.object({ url: shareUrl.nullable() }),
});

const time = z.number().int().nonnegative();
export const activityEntry = z.object({
  id: z.string(),
  type: z.string(),
  date: time,
  target: z.object({ resource, number }).nullable(),
  workspaces: z.array(linked),
});
export const activity = defineRpc({
  name: "cnb.activity",
  input: workspace.extend({ action: z.enum(["status", "sync", "retry"]), repositoryId: z.string().min(1) }),
  output: z.object({
    nextHour: time.nullable(),
    lastSync: time.nullable(),
    error: z.string().nullable(),
    recent: z.array(activityEntry),
    comments: z.object({ pending: time, sent: time, uncertain: time }),
  }),
});

export const autoSync = defineRpc({
  name: "cnb.auto-sync",
  input: z.object({}),
  output: z.object({}),
});

export const issueAction = defineRpc({
  name: "cnb.issue-action",
  input: z.discriminatedUnion("action", [
    workspace.extend({ action: z.literal("link"), number, repositoryId: z.string().min(1) }),
    workspace.extend({ action: z.literal("unlink"), number, repositoryId: z.string().min(1) }),
    workspace.extend({
      action: z.literal("start"),
      linkedOnly: z.boolean().optional(),
      requestId,
      number,
      repositoryId: z.string().min(1),
      base: z.string().min(1).max(512),
      provider: z.string().min(1).max(512),
      thinkingOptionId: z.string().min(1).max(128).optional(),
      modeId: z.string().min(1).max(128).optional(),
      providerOptions: z.record(z.string(), z.unknown()).optional(),
    }),
  ]),
  output: z.object({ workspace: linked, agentId: z.string().optional() }),
});

const repositoryScope = {
  repository: slug, repositoryId: z.string().min(1), username: z.string().min(1),
};
export const repoOptions = defineRpc({
  name: "cnb.repo-options",
  input: z.discriminatedUnion("scope", [
    z.object({ scope: z.literal("project"), projectId: z.string().min(1), ...repositoryScope }),
    z.object({ scope: z.literal("workspace"), workspaceId: z.string().min(1), base: z.string().min(1).max(512).optional(), ...repositoryScope }),
  ]),
  output: z.object({
    labels: z.array(itemLabel),
    members: z.array(z.object({ username: z.string().min(1).max(200), nickname: z.string().min(1).max(200).optional() })),
    summary: z.string(),
  }),
});

export const issueUpdate = defineRpc({
  name: "cnb.issue-update",
  input: z.object({
    scope: z.enum(["project", "workspace"]),
    projectId: z.string().min(1).optional(),
    workspaceId: z.string().min(1).optional(),
    ...repositoryScope,
    number,
    action: z.enum(["claim", "unclaim", "close", "open", "labels"]),
    labels: z.array(z.string().min(1).max(100)).max(10).optional(),
  }).refine((value) => value.scope === "project" ? Boolean(value.projectId) : Boolean(value.workspaceId), {
    message: "需要项目或工作区作用域",
  }).refine((value) => value.action !== "labels" || value.labels !== undefined, {
    message: "请选择标签",
  }),
  output: entry.extend({ ...itemMeta, body: z.string(), assignees: z.array(z.string().min(1)) }),
});

export const issueReference = z.object({
  repository: repositoryIdentity,
  number,
  title: z.string(),
  url: z.url(),
  body: z.string(),
  truncated: z.boolean(),
});
export type IssueReference = z.infer<typeof issueReference>;

const attachmentQuery = z.string().trim().max(2048);
const attachmentScope = workspace.extend({ username: z.string().min(1) });
const project = z.object({ projectId: z.string().min(1) });

export const hasCnbRemote = defineRpc({
  name: "cnb.has-remote",
  input: z.union([workspace.strict(), project.strict()]),
  output: z.boolean(),
});

// A narrow screen can temporarily unmount the only editable draft. Remember
// a pending removal without storing the draft or the ISSUE body in metadata.
export const issueRemoval = issueReference.pick({ number: true, url: true })
  .extend({ clearing: z.literal(true) }).strict();

export const issueSelection = project.extend({
  username: z.string().min(1),
  repository: repositoryIdentity,
  number,
}).strict();

// Only setup metadata can carry this guard. The snapshot RPC requires a plain selection.
export const issueLoading = issueSelection.extend({ loading: z.literal(true) })
  .transform(({ loading: _, ...selection }) => selection);

export const newWorkspaceIssues = defineRpc({
  name: "cnb.new-workspace-issues",
  input: project.extend({ query: attachmentQuery }).strict(),
  output: z.object({
    username: z.string().min(1),
    repository: repositoryIdentity,
    items: z.array(entry.pick({ number: true, title: true }).extend({ linked: z.boolean() })),
  }),
});

export const newWorkspaceAttachment = defineRpc({
  name: "cnb.new-workspace-attachment",
  input: issueSelection,
  output: issueReference,
});

export const searchIssues = defineRpc({
  name: "cnb.attachment",
  input: z.object({ query: attachmentQuery, username: z.string().min(1) }),
  output: z.object({ items: z.array(issueReference) }),
});

export const attachmentPage = defineRpc({
  name: "cnb.attachment-page",
  input: attachmentScope.extend({
    query: attachmentQuery, page: z.number().int().positive(), expected: repositoryIdentity.optional(),
  }).refine(({ page, expected }) => page === 1 || !!expected, { message: "加载更多前请确认当前仓库" }),
  output: z.object({
    repository: repositoryIdentity, linkedNumber: number.nullable(), items: z.array(listEntry), more: z.boolean(),
  }),
});

export const attachmentItem = defineRpc({
  name: "cnb.attachment-item",
  input: attachmentScope.extend({ expected: repositoryIdentity, number }),
  output: issueReference,
});

// Never pass prompt text, URLs or arbitrary error strings to this diagnostic.
const traceId = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
export const draftStatus = defineRpc({
  name: "cnb.issue-draft-status",
  input: z.object({
    workspaceId: traceId, agentId: traceId, repositoryId: traceId, number, requestId,
    stage: z.enum(["confirmed", "unconfirmed", "changed", "cleared", "removed", "failed",
      "blocked-loading", "blocked-missing", "dismissed"]),
    editor: z.enum(["matched", "mismatch", "unavailable"]),
  }).strict(),
  output: z.null(),
});
