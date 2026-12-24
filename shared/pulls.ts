import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { association, itemLabel, listEntry, number, requestId, resource, slug } from "./cnb.ts";

export const pullKey = "better-paseo-cnb.pull";
export const sha = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
export const pullLink = association.extend({ reviewSha: sha.optional() });
export const branchName = z.string().min(1).max(512);
export const buildId = z.string().max(200).regex(/^[\w-]+$/);
export const side = z.enum(["left", "right"]);
export const entry = z.object({ number, title: z.string(), state: z.string(), url: z.url() });
export const revision = z.object({ branch: branchName, sha, path: slug });
export const pull = entry.extend({
  head: revision,
  base: revision,
  blockedOn: z.string(),
  mergeableState: z.string(),
  draft: z.boolean(),
  reviewers: z.array(z.object({
    username: z.string().min(1), nickname: z.string().min(1).optional(), state: z.string(),
  })),
  labels: z.array(itemLabel),
});
const workspace = z.object({ workspaceId: z.string().min(1) });
// Legacy clients omit the identity fields. New detail views pin every follow-up
// operation to the same account and repository, including after a reconnect.
const targetShape = {
  workspaceId: z.string().min(1).optional(),
  projectId: z.string().min(1).optional(),
  number, repository: slug, repositoryId: z.string().min(1).optional(), username: z.string().min(1).optional(),
};
const target = z.object(targetShape)
  .refine((value) => value.workspaceId !== undefined || (value.projectId !== undefined && value.repositoryId !== undefined), {
    message: "需要工作区，或项目与仓库身份",
  });
const snapshot = z.object({ ...targetShape, head: sha, base: sha })
  .refine((value) => value.workspaceId !== undefined || (value.projectId !== undefined && value.repositoryId !== undefined), {
    message: "需要工作区，或项目与仓库身份",
  });
const page = z.number().int().min(1);
const feedback = z.object({
  id: z.string(), author: z.string(), body: z.string(), state: z.string().optional(),
  path: z.string().optional(), line: z.number().int().positive().optional(), side: side.optional(),
  commit: sha.optional(), npc: z.array(z.object({ name: z.string(), state: z.string() })),
});
const filePath = z.string().min(1).max(4096);
export const file = z.object({ path: filePath, status: z.string(), patch: z.string(), truncated: z.boolean() });
const check = z.object({ name: z.string(), description: z.string(), state: z.string() });
const checkGroup = z.object({ state: z.string(), checks: z.array(check) });
const build = z.object({ id: buildId, title: z.string(), state: z.string(), event: z.string() });
const buildPage = z.object({ builds: z.array(build), moreBuilds: z.boolean() });
const stage = z.object({ id: buildId, pipeline: buildId, name: z.string(), state: z.string() });
const draft = z.object({
  text: z.string(),
  agents: z.array(z.object({ id: z.string(), title: z.string(), preferred: z.boolean() })),
});

export const currentPull = defineRpc({
  name: "cnb.current-pull",
  input: workspace.extend({ repository: slug }),
  output: z.object({
    branch: branchName.nullable(), pulls: z.array(pull),
    issue: z.object({ number, title: z.string(), url: z.url() }).nullable(),
    canCreate: z.boolean(), reviewSha: sha.optional(),
  }),
});
export const createPull = defineRpc({
  name: "cnb.create-pull",
  input: workspace.extend({
    branch: branchName, base: branchName, title: z.string().trim().min(1).max(255),
    body: z.string().max(20_000), repository: slug,
    draft: z.boolean().optional(),
    reviewers: z.array(z.string().min(1).max(200)).max(16).optional(),
    labels: z.array(z.string().min(1).max(100)).max(10).optional(),
  }),
  output: pull,
});
export const pullOverview = defineRpc({
  name: "cnb.pull-overview",
  input: target,
  output: pull.extend({ body: z.string(), workspaces: z.array(z.object({ id: z.string(), title: z.string() })) }),
});
export const pullChecks = defineRpc({
  name: "cnb.pull-checks",
  input: snapshot,
  output: checkGroup.extend({
    checkError: z.string().nullable(),
    merge: checkGroup.extend({ sha, currentBase: z.boolean() }).nullable(),
    mergeError: z.string().nullable(),
    ...buildPage.shape,
    buildError: z.string().nullable(),
  }),
});
export const pullBuilds = defineRpc({
  name: "cnb.pull-builds",
  input: snapshot.safeExtend({ page, username: z.string().min(1) }),
  output: buildPage,
});
export const pullStages = defineRpc({
  name: "cnb.pull-stages",
  input: snapshot.safeExtend({ build: buildId }),
  output: z.array(stage),
});
export const pullFeedback = defineRpc({
  name: "cnb.pull-feedback",
  input: snapshot.safeExtend({ page }),
  output: z.object({ items: z.array(feedback), more: z.boolean() }),
});
export const pullFiles = defineRpc({
  name: "cnb.pull-files",
  input: snapshot,
  output: z.array(z.object({
    path: filePath, status: z.string(),
    additions: z.number().int().nonnegative(), deletions: z.number().int().nonnegative(),
  })),
});
export const pullFile = defineRpc({
  name: "cnb.pull-file",
  input: snapshot.safeExtend({ path: filePath }),
  output: file,
});
export const pullDraft = defineRpc({
  name: "cnb.pull-draft",
  input: z.discriminatedUnion("kind", [
    snapshot.safeExtend({ kind: z.literal("check"), checkSha: sha.optional(), index: z.number().int().nonnegative(), name: z.string() }),
    snapshot.safeExtend({ kind: z.literal("stage"), build: buildId, pipeline: buildId, stage: buildId }),
    snapshot.safeExtend({ kind: z.literal("feedback"), page, id: z.string().min(1).max(250) }),
  ]),
  output: draft,
});
export const pullReview = defineRpc({
  name: "cnb.pull-review",
  input: snapshot.safeExtend({
    requestId,
    event: z.enum(["comment", "approve", "request_changes"]),
    body: z.string().trim().max(20_000),
    comments: z.array(z.object({
      path: filePath, side, line: z.number().int().positive(), body: z.string().trim().min(1).max(5000),
    })).max(20),
  }).refine(({ event, body, comments }) => event === "approve" || body || comments.length, {
    message: "请输入评审意见或添加逐行评论",
  }),
  output: z.object({}),
});
export const pullComment = defineRpc({
  name: "cnb.pull-comment",
  input: z.object({
    ...targetShape, username: z.string().min(1),
    requestId, body: z.string().trim().min(1).max(20_000),
  }).refine((value) => value.workspaceId !== undefined || (value.projectId !== undefined && value.repositoryId !== undefined), {
    message: "需要工作区，或项目与仓库身份",
  }),
  output: z.object({ id: z.string(), author: z.string(), body: z.string() }),
});
export const openPullWorktree = defineRpc({
  name: "cnb.pull-worktree",
  input: snapshot,
  output: z.object({ id: z.string(), title: z.string() }),
});
export const requestNpc = defineRpc({
  name: "cnb.pull-npc",
  input: snapshot,
  output: z.object({ id: z.string() }),
});
export const inboxKind = z.enum(["all", "issues", "pulls", "review", "authored", "assigned"]);
export const inboxLabel = itemLabel;
export const inboxItem = listEntry.extend({ resource });
export const inboxPageSize = 20;
export const inboxCount = defineRpc({
  name: "cnb.inbox-count",
  input: z.object({ username: z.string().min(1), scope: z.enum(["all", "relevant"]).optional() }).strict(),
  output: z.object({
    // A verified subtotal when any project could not be counted.
    total: z.number().int().nonnegative(),
    failures: z.array(z.object({ title: z.string(), error: z.string() })),
  }),
});
const inboxPage = z.object({
  items: z.array(inboxItem), more: z.boolean(),
  // Fingerprint the upstream rows before filtering out completed reviews.
  pageKey: z.string().optional(),
});
export const pullInboxPage = defineRpc({
  name: "cnb.inbox-page",
  input: z.object({
    projectId: z.string().min(1), repository: slug, repositoryId: z.string().min(1),
    username: z.string().min(1), kind: inboxKind, page,
  }),
  output: inboxPage,
});
export const pullInbox = defineRpc({
  name: "cnb.inbox",
  input: z.object({ kind: inboxKind, page }),
  output: z.object({
    username: z.string(),
    discoveryIssues: z.array(z.object({
      projectId: z.string(), title: z.string(), workspaceId: z.string().nullable(), error: z.string(),
    })),
    repositories: z.array(inboxPage.extend({
      id: z.string().min(1), path: slug, projectId: z.string().min(1), workspaceId: z.string().nullable(), error: z.string().nullable(),
    })),
  }),
});

export function failed(state: string) {
  return ["error", "failure", "failed", "timed_out"].includes(state.toLowerCase());
}

export function patchStats(patch: string) {
  let additions = 0;
  let deletions = 0;
  for (const line of patch.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) additions++;
    else if (line.startsWith("-") && !line.startsWith("---")) deletions++;
  }
  return { additions, deletions };
}

export function diffLines(patch: string) {
  let left = 0;
  let right = 0;
  let leftRemaining = 0;
  let rightRemaining = 0;
  return patch.split("\n").map((text) => {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text);
    if (header) {
      left = Number(header[1]);
      leftRemaining = Number(header[2] ?? 1);
      right = Number(header[3]);
      rightRemaining = Number(header[4] ?? 1);
    }
    if (text.startsWith("-") && leftRemaining > 0) {
      leftRemaining--;
      return { text, left: left++, right: null };
    }
    if (text.startsWith("+") && rightRemaining > 0) {
      rightRemaining--;
      return { text, left: null, right: right++ };
    }
    if (text.startsWith(" ") && leftRemaining > 0 && rightRemaining > 0) {
      leftRemaining--;
      rightRemaining--;
      return { text, left: left++, right: right++ };
    }
    return { text, left: null, right: null };
  });
}
