import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { RpcOutput } from "@getpaseo/plugin";
import { openExternalUrl, useRpc, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { Icon, SettingsSelect } from "@getpaseo/plugin/client/ui";
import { repoOptions, workspaceContext } from "../shared/cnb";
import { createPull, currentPull } from "../shared/pulls";
import { localizeState } from "./inbox-helpers";
import { usePageRequest } from "./settings";
import {
  ActionButton, BranchChip, FieldLabel, monoFont, Notice, PullError, PullInput, SectionCard, SpinnerText, StatusPill,
} from "./pull-ui";

type Context = RpcOutput<typeof workspaceContext>;

export function CurrentPullPanel({ host, workspaceId, theme, repository, repositoryContext, open, openIssue }: PluginWorkspacePanelProps & {
  repository: string;
  repositoryContext: Context;
  open: (id: string) => void;
  openIssue: (id: string) => void;
}) {
  const read = useRpc(currentPull);
  const key = ["cnb", host.id, workspaceId] as const;
  const cache = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [externalError, setExternalError] = useState("");
  const colors = theme.colors;
  const query = useQuery({
    queryKey: [...key, "current-pull", repository],
    queryFn: () => read({ workspaceId, repository }),
    retry: false,
    refetchOnMount: "always",
  });
  const current = query.isSuccess ? query.data : undefined;
  const branch = current?.branch;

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
            {branch ? (
              <BranchChip theme={theme} label={branch} />
            ) : (
              <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 12.5, fontWeight: "500" }}>
                当前分支 PR
              </Text>
            )}
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            {current?.canCreate && !current.pulls.length && branch ? (
              <ActionButton
                theme={theme}
                small
                variant={creating ? "default" : "primary"}
                icon={creating ? "X" : "Plus"}
                label={creating ? "取消" : "新建 PR"}
                onPress={() => setCreating(!creating)}
              />
            ) : null}
          </View>
        </View>

        {current?.issue ? (
          <View style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderTopWidth: 1,
            borderTopColor: colors.border,
          }}>
            <Pressable accessibilityRole="button" accessibilityLabel={`打开关联 ISSUE #${current.issue.number}`}
              onPress={() => openIssue(current.issue!.number)} style={{ flexDirection: "row", flex: 1, gap: 6, alignItems: "center" }}>
              <Icon name="CircleDot" size={13} color={colors.statusSuccess} />
              <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 12, flex: 1 }}>
                <Text style={{ color: colors.foregroundMuted, fontFamily: monoFont }}>ISSUE #{current.issue.number} </Text>
                {current.issue.title}
              </Text>
            </Pressable>
            <ActionButton
              theme={theme}
              small
              subtle
              icon="ExternalLink"
              label="CNB"
              onPress={() => {
                setExternalError("");
                void openExternalUrl(current.issue!.url).catch((error: unknown) => setExternalError(
                  error instanceof Error ? error.message : String(error),
                ));
              }}
            />
          </View>
        ) : null}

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

        {current?.reviewSha && current.pulls[0]?.head.sha !== current.reviewSha ? (
          <View style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderTopWidth: 1,
            borderTopColor: colors.border,
            backgroundColor: colors.surface1,
          }}>
            <Icon name="AlertTriangle" size={13} color={colors.statusWarning} />
            <Text style={{ color: colors.foreground, fontSize: 12, flex: 1, lineHeight: 17 }}>
              此评审工作区检出 {current.reviewSha.slice(0, 12)}，PR 已有新提交。
            </Text>
          </View>
        ) : null}

        {current && !current.canCreate && !current.pulls.length ? (
          <View style={{ paddingHorizontal: 12, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
              切换到已配对 CNB 仓库的分支以查看或创建 PR。
            </Text>
          </View>
        ) : null}
      </SectionCard>

      {query.isFetching && !current && !query.error ? <SpinnerText theme={theme} text="正在读取当前分支 PR…" /> : null}
      <PullError theme={theme} error={query.error?.message} retry={() => { void query.refetch(); }} />
      <PullError theme={theme} error={externalError} />

      {creating && current?.canCreate && !query.error && !current.pulls.length && branch ? (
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
            await Promise.all([
              cache.invalidateQueries({ queryKey: key }),
              cache.invalidateQueries({ queryKey: ["cnb", host.id, "inbox"] }),
            ]);
            open(number);
          }}
        />
      ) : null}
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
  const readOptions = useRpc(repoOptions);
  const { username } = usePageRequest();
  const colors = theme.colors;
  const targets = context.branches.filter((name) => name !== branch);
  const repositoryId = context.repository?.id ?? "";
  const initialBody = issue ? `关联 ISSUE ${issue.url}\n\n` : "";
  const [base, setBase] = useState(() =>
    targets.find((name) => ["main", "master", "develop"].includes(name)) ?? "");
  const [title, setTitle] = useState((issue?.title || branch).slice(0, 255));
  const [body, setBody] = useState(initialBody);
  const [edited, setEdited] = useState(false);
  const [draft, setDraft] = useState(false);
  const [reviewers, setReviewers] = useState<string[]>([]);
  const [labels, setLabels] = useState<string[]>([]);
  const options = useQuery({
    queryKey: ["cnb", "pull-create-options", workspaceId, repositoryId, repository, base.trim(), username],
    queryFn: () => readOptions({
      scope: "workspace", workspaceId, repository, repositoryId, username, base: base.trim(),
    }),
    enabled: Boolean(repositoryId && base.trim()),
    retry: false,
  });
  const summary = options.data?.summary ?? "";
  useEffect(() => {
    if (!edited) setBody(`${initialBody}${summary}`);
  }, [edited, initialBody, summary]);
  const mutation = useMutation({
    mutationFn: () => create({
      workspaceId, repository, branch, base: base.trim(), title, body, draft, reviewers, labels,
    }),
    onSuccess: (pr) => onCreated(pr.number),
  });
  const invalid = mutation.isPending || !title.trim() || !base.trim() || base.trim() === branch;

  return (
    <SectionCard theme={theme} padding={12}>
      <View style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <BranchChip theme={theme} label={branch} />
          <Icon name="ChevronRight" size={13} color={colors.foregroundMuted} />
          <BranchChip theme={theme} label={base.trim() || "目标分支"} />
        </View>
        <Notice
          theme={theme}
          tone="warning"
          message={`请先将本地分支 ${branch} 的最新提交推送到 ${repository}。创建时会核对远端提交并复用已有的同源同目标 PR。`}
        />

        <View style={{ gap: 4 }}>
          <FieldLabel
            theme={theme}
            label="目标分支"
            hint={targets.length > 0
              ? "可输入仅存在于远端的合法目标分支（如 release/2），也可点下方本地候选"
              : "目标分支可以只在远端存在，例如 release/2；创建时会按合法分支名校验"}
          />
          <PullInput
            theme={theme}
            accessibilityLabel="目标分支"
            placeholder="目标分支，例如 main 或 release/2"
            value={base}
            maxLength={512}
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={setBase}
            editable={!mutation.isPending}
          />
          {targets.length > 0 ? (
            <View style={{ gap: 5 }}>
              <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>
                本地候选{targets.length > 12 ? `（前 12 个，共 ${targets.length} 个）` : ""}
              </Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  {targets.slice(0, 12).map((name) => (
                    <ActionButton
                      key={name}
                      theme={theme}
                      small
                      subtle={base.trim() !== name}
                      label={name}
                      disabled={mutation.isPending}
                      onPress={() => setBase(name)}
                    />
                  ))}
                </View>
              </ScrollView>
            </View>
          ) : null}
        </View>

        <View style={{ gap: 4 }}>
          <FieldLabel theme={theme} label="PR 标题" />
          <PullInput
            theme={theme}
            accessibilityLabel="PR 标题"
            placeholder="PR 标题"
            value={title}
            maxLength={255}
            onChangeText={setTitle}
            editable={!mutation.isPending}
          />
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <ActionButton
              theme={theme}
              small
              variant={draft ? "primary" : "default"}
              subtle={!draft}
              icon={draft ? "Check" : "Circle"}
              label={draft ? "草稿（WIP）已开启" : "存为草稿（WIP）"}
              disabled={mutation.isPending}
              onPress={() => setDraft(!draft)}
            />
            <Text style={{ color: colors.foregroundMuted, fontSize: 11.5, flex: 1, minWidth: 160 }}>
              草稿会在标题前加 [WIP]；可在 CNB 修改标题取消草稿。
            </Text>
          </View>
        </View>
        <View style={{ gap: 4 }}>
          <FieldLabel theme={theme} label="PR 说明" hint="已关联 ISSUE 时会预填引用链接，并附本地分支提交摘要" />
          <PullInput
            theme={theme}
            accessibilityLabel="PR 描述"
            placeholder="PR 描述"
            multiline
            value={body}
            maxLength={20000}
            onChangeText={(value) => { setEdited(true); setBody(value); }}
            editable={!mutation.isPending}
          />
        </View>
        {options.isFetching && !options.data ? (
          <SpinnerText theme={theme} text="正在读取仓库成员与标签…" />
        ) : null}
        <PullError theme={theme} error={options.error?.message} retry={() => { void options.refetch(); }} />
        {options.data ? (
          <View style={{ gap: 8 }}>
            <View style={{ gap: 4 }}>
              <FieldLabel theme={theme} label="评审人" hint="最多 16 人；从仓库成员中选择" />
              {reviewers.length > 0 ? (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  {reviewers.map((name) => (
                    <ActionButton key={name} theme={theme} small subtle icon="X" label={name}
                      disabled={mutation.isPending}
                      onPress={() => setReviewers((current) => current.filter((item) => item !== name))} />
                  ))}
                </View>
              ) : null}
              <View style={{ borderRadius: 8, borderWidth: 1, borderColor: colors.border, overflow: "hidden" }}>
                <SettingsSelect
                  label="添加评审人"
                  value=""
                  disabled={mutation.isPending || reviewers.length >= 16}
                  onValueChange={(value) => {
                    if (value && !reviewers.includes(value)) setReviewers((current) => [...current, value]);
                  }}
                  options={[
                    { value: "", label: reviewers.length >= 16 ? "已达 16 人上限" : "选择仓库成员" },
                    ...options.data.members.filter((member) => !reviewers.includes(member.username)).map((member) => ({
                      value: member.username,
                      label: member.nickname ? `${member.nickname} (@${member.username})` : `@${member.username}`,
                    })),
                  ]}
                />
              </View>
            </View>
            <View style={{ gap: 4 }}>
              <FieldLabel theme={theme} label="标签" hint="最多 10 个" />
              {labels.length > 0 ? (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  {labels.map((name) => (
                    <ActionButton key={name} theme={theme} small subtle icon="X" label={name}
                      disabled={mutation.isPending}
                      onPress={() => setLabels((current) => current.filter((item) => item !== name))} />
                  ))}
                </View>
              ) : null}
              <View style={{ borderRadius: 8, borderWidth: 1, borderColor: colors.border, overflow: "hidden" }}>
                <SettingsSelect
                  label="添加标签"
                  value=""
                  disabled={mutation.isPending || labels.length >= 10}
                  onValueChange={(value) => {
                    if (value && !labels.includes(value)) setLabels((current) => [...current, value]);
                  }}
                  options={[
                    { value: "", label: labels.length >= 10 ? "已达 10 个上限" : "选择仓库标签" },
                    ...options.data.labels.filter((label) => !labels.includes(label.name)).map((label) => ({
                      value: label.name, label: label.name,
                    })),
                  ]}
                />
              </View>
            </View>
          </View>
        ) : null}

        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 6 }}>
          <ActionButton theme={theme} small label="取消" disabled={mutation.isPending} onPress={onCancel} />
          <ActionButton
            theme={theme}
            small
            variant="primary"
            icon="Check"
            label={mutation.isPending ? "正在创建" : "确认创建 PR"}
            disabled={invalid}
            onPress={() => mutation.mutate()}
          />
        </View>
        <PullError theme={theme} error={mutation.error?.message} />
      </View>
    </SectionCard>
  );
}
