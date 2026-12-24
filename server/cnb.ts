import { URL } from "node:url";
import { z } from "zod";
import { number, slug, type resource } from "../shared/cnb.ts";
import { parseCnbLink } from "../shared/links.ts";
import { inboxEntry, inboxRow, pullApi } from "./pull-api.ts";

type Resource = z.infer<typeof resource>;
export type Repository = {
  id: string; path: string; webUrl: string;
  // Only requested during inbox counting. Stored pairings never supply these values.
  openCounts?: { issues?: number; pulls?: number };
};

export async function resolveManualRepository(saved: Repository, load: (path: string) => Promise<Repository>) {
  const current = await load(saved.path);
  if (current.id !== saved.id) {
    console.warn("cnb.repository.identity-changed", { path: saved.path, expectedId: saved.id, currentId: current.id });
    throw new Error("手动选择的路径已指向其他 CNB 仓库，请恢复从 Git 识别或重新选择仓库");
  }
  return current;
}

// Older clients do not send a username for existing read RPCs. Paginated clients
// pin all pages to the account verified by the host, even if both accounts have access.
export async function requirePageAccount(client: Pick<ReturnType<typeof cnb>, "account">, expected: string | undefined) {
  if (expected !== undefined && (await client.account()).username !== expected) {
    console.warn("cnb.page.account-changed");
    throw new Error("CNB 账号已变化，请重新读取列表");
  }
}

const account = z.object({ username: z.string().min(1) });
const repo = z.object({ id: z.string().min(1), path: slug, web_url: z.url() });
const openCount = z.number().int().nonnegative().optional();
const countedRepo = repo.extend({ open_issue_count: openCount, open_pull_request_count: openCount });
const detail = inboxRow.extend({
  body: z.string().nullish(),
  assignees: z.array(z.object({ username: z.string().min(1), nickname: z.string().nullish() })).nullish(),
});
const repoLabel = z.object({ name: z.string().nullish(), color: z.string().nullish() });
const member = z.object({ username: z.string().min(1).max(200), nickname: z.string().max(200).nullish() });
const errorResponse = z.object({ message: z.string().optional(), error: z.string().optional() });
const comment = z.object({
  id: z.string().min(1).max(200), body: z.string(),
  author: z.object({ username: z.string().min(1), nickname: z.string().nullish() }),
  created_at: z.string().min(1).max(64).nullish(),
});

export class CnbHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type Send = <T>(path: string, schema: z.ZodType<T>, options?: {
  body?: string;
  events?: boolean;
  empty?: boolean;
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
}) => Promise<T>;

function parseEventJson(raw: string): unknown {
  const parse = JSON.parse as (source: string, reviver: (key: string, value: unknown, context?: { source?: string }) => unknown) => unknown;
  return parse(raw, (_key, value, context) => {
    if (typeof value !== "number" || !Number.isInteger(value) || Number.isSafeInteger(value)) return value;
    if (!context?.source || !/^\d+$/.test(context.source)) throw new Error("CNB 动态包含无法精确读取的整数");
    return context.source;
  });
}

const cnbOrigins = new Set(["https://cnb.cool", "https://git.cnb.cool"]);
const cnbHosts = new Set(["cnb.cool", "git.cnb.cool"]);

export function repoPath(value: string, gitRemote = false): string {
  const url = URL.parse(value);
  if (!url || (!gitRemote && (url.username || url.password)) || !cnbOrigins.has(url.origin) || url.search || url.hash) {
    throw new Error("请输入 cnb.cool 仓库的 HTTPS 链接");
  }
  return slug.parse(url.pathname.slice(1).replace(/\/$/, "").replace(/\.git$/, ""));
}

export function remoteRepoPath(value: string): string | null {
  const trimmed = value.trim();
  const url = URL.parse(trimmed);
  if (url) {
    if (cnbOrigins.has(url.origin)) return repoPath(trimmed, true);
    if (url.protocol === "ssh:" && cnbHosts.has(url.hostname) && !url.search && !url.hash) {
      const candidate = url.pathname.slice(1).replace(/\/$/, "").replace(/\.git$/, "");
      return slug.safeParse(candidate).success ? candidate : null;
    }
    return null;
  }
  const scp = /^(?:[^@/\s]+@)?(cnb\.cool|git\.cnb\.cool):([^\s?#]+)$/.exec(trimmed);
  if (!scp) return null;
  const candidate = scp[2].replace(/^\//, "").replace(/\/$/, "").replace(/\.git$/, "");
  return slug.safeParse(candidate).success ? candidate : null;
}

export function parseIssueUrl(value: string): { path: string; number: string } | null {
  const link = parseCnbLink(value);
  return link?.resource === "issues" ? { path: link.repository, number: link.number } : null;
}

export function issueExcerpt(issue: {title: string; url: string; body: string}) {
  const body = Array.from(issue.body).slice(0, 6000).join("");
  return { title: issue.title, url: issue.url, body, truncated: body.length < issue.body.length };
}

export function issueText(issue: {title: string; url: string; body: string}): string {
  return JSON.stringify(issueExcerpt(issue));
}

export function cnb(token: string, request = fetch) {
  const send: Send = async (path, schema, options) => {
    const start = Date.now();
    let status: number | undefined;
    let requestId: string | undefined;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      let response: Response;
      let storage = false;
      try {
        response = await request(`https://api.cnb.cool${path}`, {
          headers: {
            authorization: `Bearer ${token}`, accept: "application/json",
            ...(options?.body ? { "content-type": "application/json" } : {}),
          },
          method: options?.method ?? (options?.body ? "POST" : "GET"),
          body: options?.body,
          redirect: options?.events ? "manual" : "error",
          signal: controller.signal,
        });
      } catch {
        if (controller.signal.aborted) {
          throw new Error("CNB 请求超时，请重试");
        }
        throw new Error("连接 CNB 失败，请检查 daemon 的网络后重试");
      }
      status = response.status;
      requestId = response.headers.get("x-request-id")?.replaceAll(token, "[已遮罩]");
      if (options?.events && [301, 302, 303, 307, 308].includes(response.status)) {
        const destination = URL.parse(response.headers.get("location") ?? "");
        if (!destination || destination.protocol !== "https:" || destination.username || destination.password
          || destination.port || !/(^|\.)(cnb\.cool|myqcloud\.com|tencentcos\.cn)$/.test(destination.hostname)) {
          throw new Error("CNB 动态返回了不受支持的存储地址");
        }
        await response.body?.cancel();
        storage = true;
        try {
          response = await request(destination.href, { redirect: "error", signal: controller.signal });
        } catch {
          throw new Error("无法下载 CNB 仓库动态，请检查 daemon 网络后重试");
        }
      }
      status = response.status;
      requestId ??= response.headers.get("x-request-id")?.replaceAll(token, "[已遮罩]");
      const raw = await response.text();
      if (options?.events && (status === 204 || (storage && status === 404 && /<Code>NoSuchKey<\/Code>/.test(raw)))) {
        console.info("cnb.events.empty", { endpoint: path, status });
        return schema.parse([]);
      }
      if (!response.ok) {
        let reason = "";
        if (response.headers.get("content-type")?.includes("json")) {
          try {
            const parsed = errorResponse.safeParse(JSON.parse(raw));
            if (parsed.success) reason = parsed.data.message ?? parsed.data.error ?? "";
          } catch {
            reason = "错误响应不是有效的 JSON";
          }
        }
        const hint = status === 401 ? "CNB 登录已失效或当前接口拒绝访问，请在 daemon 所在机器检查 cnb-cli 登录"
          : status === 403 ? "令牌或 CNB 账号权限不足"
          : status === 404 ? "资源不存在或账号不可访问"
          : "CNB 请求失败";
        const safe = reason.replaceAll(token, "[已遮罩]").slice(0, 400);
        throw new CnbHttpError(status, `${hint}（HTTP ${status}）${safe ? `：${safe}` : ""}${requestId ? ` · ${requestId}` : ""}`);
      }
      let payload: unknown;
      try {
        payload = options?.empty && !raw.trim() ? {} : options?.events ? parseEventJson(raw) : JSON.parse(raw);
      } catch {
        throw new Error("CNB 返回了无效的 JSON");
      }
      const parsed = schema.safeParse(payload);
      if (!parsed.success) {
        const fields = parsed.error.issues.map((issue) => issue.path.join(".")).slice(0, 5);
        throw new Error(`CNB 响应字段不符合接口契约：${fields.filter(Boolean).join("、") || "响应结构"}`);
      }
      console.info("cnb.request", { endpoint: path.split("?")[0], status, requestId, ms: Date.now() - start });
      return parsed.data;
    } catch (error) {
      console.error("cnb.request.failed", { endpoint: path.split("?")[0], status, requestId, ms: Date.now() - start });
      if (controller.signal.aborted) throw new Error("CNB 请求超时，请重试");
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  };

  async function readRepo(path: string, counts: boolean) {
    const data = await send<z.infer<typeof countedRepo>>(`/${slug.parse(path)}`, counts ? countedRepo : repo);
    if (URL.parse(data.web_url)?.origin !== "https://cnb.cool" || repoPath(data.web_url) !== data.path) {
      throw new Error("CNB 返回的仓库链接与仓库路径不一致");
    }
    return data;
  }

  async function readPages<T>(path: string, schema: z.ZodType<T[]>): Promise<T[]> {
    const items: T[] = [];
    for (let page = 1; page <= 10; page++) {
      const batch = await send(`${path}?page=${page}&page_size=100`, schema);
      items.push(...batch);
      if (batch.length < 100) return items;
    }
    throw new Error("CNB 列表分页超过核对范围，请稍后重试");
  }

  async function updateIssue(repo: Repository, id: string, request: {
    path: string; body: unknown; method: "POST" | "PUT" | "PATCH" | "DELETE";
  }) {
    const result = await send<z.infer<typeof detail>>(`/${repo.path}/-/${request.path}`, detail, {
      method: request.method, body: JSON.stringify(request.body),
    });
    if (result.number !== id) throw new Error("CNB 返回了不同编号的 ISSUE");
    return result;
  }

  async function repository(path: string, counts: boolean): Promise<Repository> {
    let data = await readRepo(path, counts);
    if (data.path !== path) {
      const canonical = await readRepo(data.path, counts);
      if (canonical.id !== data.id || canonical.path !== data.path) {
        console.warn("cnb.repository.alias-mismatch", { requested: path, canonical: data.path, returned: canonical.path });
        throw new Error(`CNB 无法确认两个路径指向同一仓库（${path} → ${data.path}）`);
      }
      console.info("cnb.repository.alias-resolved", { requested: path, canonical: data.path });
      data = canonical;
    }
    return {
      id: data.id, path: data.path, webUrl: `https://cnb.cool/${data.path}`,
      ...(counts ? { openCounts: { issues: data.open_issue_count, pulls: data.open_pull_request_count } } : {}),
    };
  }

  return {
    ...pullApi(send, token),
    account: () => send("/user", account),
    repo: (path: string) => repository(path, false),
    repoWithCounts: (path: string) => repository(path, true),
    async list(repo: Repository, resource: Resource, page: number, keyword: string, options?: { recentOpen: boolean }) {
      const query = new URLSearchParams({ page: String(page), page_size: "20" });
      if (options?.recentOpen) {
        query.set("state", "open");
        query.set("order_by", "-updated_at");
      }
      if (resource === "issues" && keyword) query.set("keyword", keyword);
      const items = await send(`/${repo.path}/-/${resource}?${query}`, z.array(inboxRow));
      return { items: items.map((item) => inboxEntry(repo, resource, item)), more: items.length === 20 };
    },
    async item(repo: Repository, resource: Resource, id: string) {
      const item = await send(`/${repo.path}/-/${resource}/${number.parse(id)}`, detail);
      if (item.number !== id) throw new Error("CNB 返回了不同编号的资源");
      return {
        ...inboxEntry(repo, resource, item), body: item.body ?? "",
        assignees: (item.assignees ?? []).map((assignee) => assignee.username),
      };
    },
    repoLabels: (repo: Repository) => readPages(`/${repo.path}/-/labels`, z.array(repoLabel)),
    repoMembers: (repo: Repository) => readPages(`/${repo.path}/-/members`, z.array(member)),
    setIssueState(repo: Repository, id: string, state: "open" | "closed") {
      return updateIssue(repo, id, {
        path: `issues/${number.parse(id)}`, method: "PATCH",
        body: { state, state_reason: state === "closed" ? "completed" : "reopened" },
      });
    },
    addIssueAssignees(repo: Repository, id: string, assignees: string[]) {
      return updateIssue(repo, id, { path: `issues/${number.parse(id)}/assignees`, method: "POST", body: { assignees } });
    },
    removeIssueAssignees(repo: Repository, id: string, assignees: string[]) {
      return updateIssue(repo, id, { path: `issues/${number.parse(id)}/assignees`, method: "DELETE", body: { assignees } });
    },
    async setIssueLabels(repo: Repository, id: string, labels: string[]) {
      await send(`/${repo.path}/-/issues/${number.parse(id)}/labels`, z.unknown(), {
        method: "PUT", body: JSON.stringify({ labels }),
      });
    },
    events(repo: Repository, bucket: string) {
      if (!/^\d{4}-\d{2}-\d{2}-\d{1,2}$/.test(bucket)) throw new Error("CNB 动态时间区间无效");
      return send(`/events/${slug.parse(repo.path)}/-/${bucket}`, z.array(z.unknown()), { events: true });
    },
    comments(repo: Repository, resource: Resource, id: string, page: number) {
      return send(`/${repo.path}/-/${resource}/${number.parse(id)}/comments?page=${page}&page_size=100`, z.array(comment));
    },
    postComment(repo: Repository, resource: Resource, id: string, body: string) {
      return send(`/${repo.path}/-/${resource}/${number.parse(id)}/comments`, comment, { body: JSON.stringify({ body }) });
    },
  };
}
