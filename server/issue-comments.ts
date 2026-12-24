import type { cnb } from "./cnb.ts";

type Client = ReturnType<typeof cnb>;
type Repository = Parameters<Client["comments"]>[0];

const markerPattern = /\s*<!-- better-paseo-cnb:comment:[a-zA-Z0-9_-]{16,100} -->\s*$/;
const pageLimit = 20;

export function issueCommentMarker(requestId: string) {
  return `<!-- better-paseo-cnb:comment:${requestId} -->`;
}

export function stripIssueCommentMarker(body: string) {
  return body.replace(markerPattern, "");
}

export function normalizeIssueComment(item: {
  id: string;
  body: string;
  author: { username: string; nickname?: string | null };
  created_at?: string | null;
}) {
  const author = Array.from(item.author.nickname?.trim() || item.author.username).slice(0, 200).join("");
  return {
    id: item.id,
    author,
    body: stripIssueCommentMarker(item.body),
    ...(item.created_at ? { createdAt: item.created_at } : {}),
  };
}

// The caller serializes writes by repository ID and ISSUE. Check visible remote records on retries.
export async function postIssueComment(
  client: Client, repo: Repository, number: string, body: string, requestId: string, expectedUsername: string,
) {
  const marker = issueCommentMarker(requestId);
  const { username } = await client.account();
  if (username !== expectedUsername) {
    console.warn("cnb.issue.comment.account-changed", { repositoryId: repo.id, number, requestId });
    throw new Error("CNB 账号已变化，请刷新后确认发布身份");
  }
  for (let page = 1; page <= pageLimit; page++) {
    const items = await client.comments(repo, "issues", number, page);
    const existing = items.find((item) => item.author.username === username && item.body.trimEnd().endsWith(marker));
    if (existing) {
      if (stripIssueCommentMarker(existing.body).trim() !== body.trim()) {
        throw new Error("请求标识已有其他评论内容，请先核对 CNB 原页");
      }
      console.info("cnb.issue.comment.reused", { repo: repo.path, number, requestId });
      return { comment: normalizeIssueComment(existing) };
    }
    if (items.length < 100) break;
    if (page === pageLimit) throw new Error("此 ISSUE 的评论分页过多，无法核对上次评论，请稍后重试");
  }
  await client.item(repo, "issues", number);
  const current = await client.repo(repo.path);
  if (current.id !== repo.id || current.path !== repo.path) {
    console.warn("cnb.issue.comment.repository-changed", { repositoryId: repo.id, number, requestId });
    throw new Error("CNB 仓库已变化，请重新打开 ISSUE");
  }
  console.info("cnb.issue.comment.publishing", { repositoryId: repo.id, number, requestId });
  const posted = await client.postComment(repo, "issues", number, `${body}\n\n${marker}`);
  if (posted.author.username !== username || !posted.body.trimEnd().endsWith(marker)) {
    console.warn("cnb.issue.comment.uncertain", { repositoryId: repo.id, number, requestId });
    throw new Error("无法确认评论结果，请先打开 CNB 核对，避免重复发送");
  }
  console.info("cnb.issue.comment", { repo: repo.path, number, requestId });
  return { comment: normalizeIssueComment(posted) };
}
