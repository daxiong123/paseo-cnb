import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { RpcOutput } from "@getpaseo/plugin";
import { useRpc, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { workspaceContext } from "../shared/cnb";
import { createPull, currentPull } from "../shared/pulls";
import { localizeState, tintColor } from "./inbox-helpers";
import { ActionButton, monoFont, PullError, PullInput, SectionCard, StatusPill } from "./pull-ui";

type Context = RpcOutput<typeof workspaceContext>;

export function CurrentPullPanel({ host, workspaceId, theme, repository, repositoryContext, open }: PluginWorkspacePanelProps & {
  repository: string;
  repositoryContext: Context;
  open: (id: string) => void;
}) {
  const read = useRpc(currentPull);
  const key = ["cnb", host.id, workspaceId] as const;
  const cache = useQueryClient();
  const [creating, setCreating] = useState(false);
  const query = useQuery({
    queryKey: [...key, "current-pull", repository],
    queryFn: () => read({ workspaceId, repository }),
    retry: false,
    refetchOnMount: "always",
  });
  const current = query.isSuccess ? query.data : undefined;
  const branch = current?.branch;
  const colors = theme.colors;

  return (
    <View style={{ gap: 8 }}>
      <SectionCard theme={theme}>
        <View style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          paddingHorizontal: 12,
          paddingVertical: 9,
          backgroundColor: colors.surface1,
          flexWrap: "wrap",
        }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 120 }}>
            <Icon name="GitBranch" size={13} color={colors.foregroundMuted} />
            <Text numberOfLines={1} style={{
              color: colors.foreground,
              fontSize: 12.5,
              fontWeight: "600",
              fontFamily: branch ? monoFont : undefined,
              flexShrink: 1,
            }}>
              {branch ?? "当前分支 PR"}
            </Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            {current?.canCreate && !current.pulls.length && branch && (
              <ActionButton
                theme={theme}
                variant={creating ? "default" : "primary"}
                icon={creating ? "X" : "GitPullRequestCreate"}
                label={creating ? "取消" : "新建 PR"}
                onPress={() => setCreating(!creating)}
              />
            )}
            <ActionButton
              theme={theme}
              icon="RefreshCw"
              label={query.isFetching ? "读取中" : "刷新"}
              disabled={query.isFetching}
              onPress={() => { void query.refetch(); }}
            />
          </View>
        </View>

        {current?.pulls.map((pr) => (
          <Pressable
            key={pr.number}
            accessibilityRole="button"
            accessibilityLabel={`查看 PR #${pr.number} ${pr.title}`}
            onPress={() => open(pr.number)}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              paddingHorizontal: 12,
              paddingVertical: 10,
              borderTopWidth: 1,
              borderTopColor: colors.border,
              backgroundColor: pressed ? colors.surface2 : colors.surface0,
            })}
          >
            <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8, flex: 1, minWidth: 0 }}>
              <View style={{ marginTop: 2 }}>
                <Icon name="GitPullRequest" size={14} color={pr.draft ? colors.foregroundMuted : colors.accent} />
              </View>
              <View style={{ flex: 1, gap: 3 }}>
                <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 13, fontWeight: "500" }}>
                  {pr.title}
                </Text>
                <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 5 }}>
                  <Text style={{ color: colors.foregroundMuted, fontSize: 11.5, fontFamily: monoFont }}>
                    #{pr.number}
                  </Text>
                  <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>·</Text>
                  <Text style={{ color: colors.foregroundMuted, fontSize: 11.5, fontFamily: monoFont }}>
                    → {pr.base.branch}
                  </Text>
                  <StatusPill
                    theme={theme}
                    label={pr.draft ? "草稿" : localizeState(pr.state)}
                    tone={pr.state === "open" ? "success" : "muted"}
                  />
                </View>
              </View>
            </View>
            <Icon name="ChevronRight" size={14} color={colors.foregroundMuted} />
          </Pressable>
        ))}

        {current?.reviewSha && current.pulls[0]?.head.sha !== current.reviewSha && (
          <View style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderTopWidth: 1,
            borderTopColor: colors.border,
            backgroundColor: tintColor(colors.statusWarning, 0.09) ?? colors.surface1,
          }}>
            <Icon name="AlertTriangle" size={13} color={colors.statusWarning} />
            <Text style={{ color: colors.foreground, fontSize: 12, flex: 1 }}>
              此评审工作区检出 {current.reviewSha.slice(0, 12)}，PR 已有新提交。
            </Text>
          </View>
        )}

        {current && !current.canCreate && !current.pulls.length && (
          <View style={{ paddingHorizontal: 12, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
              切换到已配对 CNB 仓库的分支以查看或创建 PR。
            </Text>
          </View>
        )}
      </SectionCard>

      <PullError theme={theme} error={query.error?.message} retry={() => { void query.refetch(); }} />

      {creating && current?.canCreate && !query.error && !current.pulls.length && branch && (
        <CreateForm
          key={branch}
          workspaceId={workspaceId}
          theme={theme}
          repository={repository}
          branch={branch}
          context={repositoryContext}
          issue={current.issue}
          onCancel={() => setCreating(false)}
          onCreated={async (number) => {
            setCreating(false);
            await cache.invalidateQueries({ queryKey: key });
            open(number);
          }}
        />
      )}
    </View>
  );
}

function CreateForm({ theme, workspaceId, repository, branch, context, issue, onCancel, onCreated }: {
  theme: PluginWorkspacePanelProps["theme"];
  workspaceId: string;
  repository: string;
  branch: string;
  context: Context;
  issue: RpcOutput<typeof currentPull>["issue"];
  onCancel: () => void;
  onCreated: (number: string) => Promise<void>;
}) {
  const create = useRpc(createPull);
  const [base, setBase] = useState(context.branches.find((name) => name !== branch && ["main", "master"].includes(name)) ?? "");
  const [title, setTitle] = useState((issue?.title || branch).slice(0, 255));
  const [body, setBody] = useState(issue ? `关联 ISSUE ${issue.url}\n\n` : "");
  const mutation = useMutation({
    mutationFn: () => create({ workspaceId, repository, branch, base: base.trim(), title, body }),
    onSuccess: (pr) => onCreated(pr.number),
  });
  const colors = theme.colors;

  return (
    <SectionCard theme={theme} padding={12}>
      <View style={{ gap: 8 }}>
        <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
          请先将分支 {branch} 推送到 {repository}，再填写目标分支与 PR 说明。
        </Text>
        <PullInput
          theme={theme}
          accessibilityLabel="目标分支"
          placeholder="目标分支，例如 main"
          value={base}
          maxLength={512}
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={setBase}
        />
        <PullInput
          theme={theme}
          accessibilityLabel="PR 标题"
          placeholder="PR 标题"
          value={title}
          maxLength={255}
          onChangeText={setTitle}
        />
        <PullInput
          theme={theme}
          accessibilityLabel="PR 描述"
          placeholder="PR 描述"
          multiline
          value={body}
          maxLength={20000}
          onChangeText={setBody}
        />
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <Text style={{ color: colors.foregroundMuted, fontSize: 11.5, fontFamily: monoFont }}>
            {branch} → {base.trim() || "目标分支"}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <ActionButton theme={theme} label="取消" disabled={mutation.isPending} onPress={onCancel} />
            <ActionButton
              theme={theme}
              variant="primary"
              icon="Check"
              label={mutation.isPending ? "正在创建" : "确认创建 PR"}
              disabled={mutation.isPending || !title.trim() || !base.trim() || base.trim() === branch}
              onPress={() => mutation.mutate()}
            />
          </View>
        </View>
        <PullError theme={theme} error={mutation.error?.message} />
      </View>
    </SectionCard>
  );
}
