import { Fragment, useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { RpcInput } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, SettingsSelect } from "@getpaseo/plugin/client/ui";
import { diffLines, pullFile, pullFiles, pullReview } from "../shared/pulls";
import { newRequestId } from "../shared/cnb";
import { tintColor } from "./inbox-helpers";
import {
  ActionButton, FieldLabel, monoFont, Notice, PullError, PullInput, SectionCard, SegmentedTabs, SpinnerText,
  StatusPill, type Theme,
} from "./pull-ui";

type Review = RpcInput<typeof pullReview>;
type Snapshot = RpcInput<typeof pullFiles>;
export type ReviewSide = "left" | "right";
export type ReviewEvent = Review["event"];

export type ReviewComment = {
  path: string;
  side: ReviewSide;
  line: number;
  revision: string;
  body: string;
};

export type ReviewLocation = {
  path: string;
  side: ReviewSide;
  line: number;
  revision: string;
};

export type ReviewDraft = {
  path: string;
  event: ReviewEvent;
  body: string;
  summaryRevision: string;
  comments: ReviewComment[];
  location: ReviewLocation | null;
  lineBody: string;
  lineLimit: number;
  moving?: number;
  attempt?: { signature: string; id: string; pending: boolean; error?: string };
};

export function emptyReviewDraft(revision = ""): ReviewDraft {
  return {
    path: "",
    event: "comment",
    body: "",
    summaryRevision: revision,
    comments: [],
    location: null,
    lineBody: "",
    lineLimit: 160,
  };
}

const decisions = [
  { value: "comment", label: "评论" },
  { value: "approve", label: "批准" },
  { value: "request_changes", label: "请求修改" },
] as const;

function fileStatusMeta(status: string, colors: Theme["colors"]) {
  const s = status.toLowerCase();
  if (s.startsWith("add") || s === "a") return { badge: "A", color: colors.statusSuccess };
  if (s.startsWith("del") || s.startsWith("rem") || s === "d") return { badge: "D", color: colors.statusDanger };
  if (s.startsWith("ren") || s === "r") return { badge: "R", color: colors.statusWarning };
  return { badge: "M", color: colors.accent };
}

function directoryOf(path: string) {
  const index = path.lastIndexOf("/");
  return index === -1 ? "" : path.slice(0, index);
}

const reviewedFiles = new Map<string, Record<string, boolean>>();

function reviewedScope(snapshot: Snapshot) {
  return `${snapshot.username ?? ""}:${snapshot.repository}:${snapshot.number}:${snapshot.head}:${snapshot.base}`;
}

export function PullReview({ snapshot, queryKey, theme, isOpen, visible, compact, refresh, draft, onDraftChange }: {
  snapshot: Snapshot;
  queryKey: readonly unknown[];
  theme: Theme;
  isOpen: boolean;
  visible: boolean;
  compact?: boolean;
  refresh(): Promise<void>;
  draft?: ReviewDraft;
  onDraftChange?(draft: ReviewDraft | null): void;
}) {
  const readFiles = useRpc(pullFiles);
  const readFile = useRpc(pullFile);
  const submit = useRpc(pullReview);
  const revision = `${snapshot.head}:${snapshot.base}`;
  const controlled = Boolean(onDraftChange);
  const [internal, setInternal] = useState<ReviewDraft>(() => emptyReviewDraft(revision));
  const current = controlled ? (draft ?? emptyReviewDraft(revision)) : internal;
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>({});
  const [fileFilter, setFileFilter] = useState("");
  const [width, setWidth] = useState(0);
  const narrow = compact || width < 600;
  const moveHint = current.moving !== undefined;
  const scope = reviewedScope(snapshot);
  const [reviewed, setReviewed] = useState<Record<string, boolean>>(() => ({ ...(reviewedFiles.get(scope) ?? {}) }));
  useEffect(() => {
    setReviewed({ ...(reviewedFiles.get(scope) ?? {}) });
  }, [scope]);
  function toggleReviewed(path: string) {
    const next = { ...reviewed };
    if (next[path]) delete next[path];
    else next[path] = true;
    reviewedFiles.set(scope, next);
    if (reviewedFiles.size > 50) {
      const oldest = reviewedFiles.keys().next().value;
      if (oldest && oldest !== scope) reviewedFiles.delete(oldest);
    }
    setReviewed(next);
  }

  function update(patch: Partial<ReviewDraft>) {
    const next = { ...current, ...patch };
    if (controlled) onDraftChange?.(next);
    else setInternal(next);
  }
  function reset() {
    if (controlled) onDraftChange?.(null);
    else setInternal(emptyReviewDraft(revision));
  }

  const files = useQuery({
    queryKey: [...queryKey, "files"],
    queryFn: () => readFiles(snapshot),
    enabled: visible,
    retry: false,
  });
  const fileList = files.isSuccess ? files.data : [];
  const selectedPath = fileList.some((entry) => entry.path === current.path) ? current.path : fileList[0]?.path ?? "";
  const file = useQuery({
    queryKey: [...queryKey, "file", selectedPath],
    queryFn: () => readFile({ ...snapshot, path: selectedPath }),
    enabled: visible && Boolean(selectedPath),
    retry: false,
  });
  const patch = file.isSuccess && files.isSuccess ? file.data.patch : "";
  const lines = useMemo(() => patch ? diffLines(patch) : [], [patch]);
  const review = useMutation({
    mutationFn: submit,
    onError(error, payload) {
      const { requestId, ...request } = payload;
      update({ attempt: { signature: JSON.stringify(request), id: requestId, pending: false, error: error.message } });
    },
    onSuccess: () => {
      reset();
      return refresh();
    },
  });

  const busy = Boolean(current.attempt?.pending || review.isPending);
  const colors = theme.colors;
  if (!visible) return null;

  const staleLines = current.comments.some((comment) => comment.revision !== revision);
  const staleLocation = Boolean(current.location && current.location.revision !== revision);
  const staleSummary = Boolean(current.event !== "comment" || current.body.trim()) && current.summaryRevision !== revision;
  const canSubmit = isOpen && !busy && !moveHint && !current.lineBody.trim() && !staleLines && !staleSummary
    && files.isSuccess && !file.isError
    && !staleLocation
    && (current.event === "approve" || current.comments.length > 0 || Boolean(current.body.trim()));

  function selectPath(nextPath: string) {
    update({ path: nextPath, lineLimit: 160, location: current.lineBody ? current.location : null });
  }
  function submitDraft() {
    if (!canSubmit) return;
    const payload = {
      ...snapshot,
      event: current.event,
      body: current.body,
      comments: current.comments.map(({ revision: _revision, ...comment }) => comment),
    };
    const signature = JSON.stringify(payload);
    const id = current.attempt?.signature === signature ? current.attempt.id : newRequestId();
    update({ attempt: { signature, id, pending: true } });
    review.mutate({ ...payload, requestId: id });
  }
  function removeComment(index: number) {
    if (moveHint || busy) return;
    update({ comments: current.comments.filter((_, item) => item !== index) });
  }
  function startMove(index: number, edit = false) {
    const comment = current.comments[index];
    if (!comment || busy || moveHint || current.lineBody.trim()) return;
    // Keep the original until the replacement is confirmed, including when the old file is gone.
    update({
      moving: index,
      path: fileList.some((candidate) => candidate.path === comment.path) ? comment.path : selectedPath,
      location: edit ? comment : null,
      lineBody: comment.body,
    });
  }
  function cancelEdit() {
    update({ lineBody: "", location: null, moving: undefined });
  }
  function addComment() {
    const location = current.location;
    if (!location || location.revision !== revision || !current.lineBody.trim()) return;
    if (!moveHint && current.comments.length >= 20) return;
    const comments = [...current.comments];
    comments[current.moving ?? comments.length] = { ...location, body: current.lineBody.trim() };
    update({ comments, location: null, lineBody: "", moving: undefined });
  }

  const filter = fileFilter.trim().toLowerCase();
  const listedFiles = filter ? fileList.filter((entry) => entry.path.toLowerCase().includes(filter)) : fileList;
  const directories = [...new Set(listedFiles.map((entry) => directoryOf(entry.path)))];
  const reviewedCount = fileList.filter((entry) => reviewed[entry.path]).length;
  const selectedReviewed = Boolean(reviewed[selectedPath]);

  function renderInlineEditor() {
    const location = current.location;
    if (!location || location.revision !== revision) return null;
    return (
      <View style={{
        paddingHorizontal: 10,
        paddingVertical: 8,
        gap: 7,
        backgroundColor: colors.surface1,
        borderTopWidth: 1,
        borderTopColor: colors.border,
        borderBottomWidth: 1,
        borderBottomColor: colors.border,
        borderLeftWidth: 2,
        borderLeftColor: colors.accent,
      }}>
        <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: "600" }}>
          {location.side === "left" ? "旧版本" : "新版本"}第 {location.line} 行 · 行内意见
        </Text>
        <PullInput
          theme={theme}
          accessibilityLabel="逐行评论"
          placeholder="说明这一行需要注意的问题…"
          value={current.lineBody}
          onChangeText={(value) => update({ lineBody: value })}
          multiline
          maxLength={5000}
          editable={isOpen && !busy}
        />
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
          <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>
            已暂存 {current.comments.length}/20 条
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            {current.lineBody.trim() ? <ActionButton theme={theme} small subtle label="改选行"
              disabled={busy} onPress={() => update({ location: null })} /> : null}
            <ActionButton
              theme={theme}
              small
              subtle
              label="取消"
              disabled={busy}
              onPress={cancelEdit}
            />
            <ActionButton
              theme={theme}
              small
              variant="primary"
              icon="Plus"
              label={moveHint ? "保存重选位置" : "加入评审"}
              disabled={!isOpen || !current.lineBody.trim() || (!moveHint && current.comments.length >= 20) || busy}
              onPress={addComment}
            />
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={{ gap: 12 }} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <View style={{ flexDirection: narrow ? "column" : "row", alignItems: "stretch", gap: 10 }}>
        <View style={{ gap: 8, width: narrow ? undefined : Math.min(220, Math.round(width * 0.26)) }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
            <Text style={{ color: colors.foreground, fontSize: 13.5, fontWeight: "600" }}>
              变更文件{files.isSuccess ? ` (${fileList.length})` : ""}
            </Text>
            {files.isSuccess && fileList.length > 0 ? (
              <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>
                已审阅 {reviewedCount}/{fileList.length}
              </Text>
            ) : null}
            {files.isFetching ? <SpinnerText theme={theme} text="加载中…" /> : null}
          </View>
          <PullError theme={theme} error={files.error?.message} retry={() => { void files.refetch(); }} />
          {files.isSuccess && fileList.length === 0 ? (
            <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>此 PR 暂无变更文件。</Text>
          ) : null}
          {files.isSuccess && fileList.length > 0 ? (
            <PullInput
              theme={theme}
              accessibilityLabel="过滤变更文件"
              placeholder="过滤文件路径…"
              value={fileFilter}
              onChangeText={setFileFilter}
              style={{ minHeight: 30, paddingVertical: 4 }}
            />
          ) : null}
          {files.isSuccess && fileList.length > 0 && listedFiles.length === 0 ? (
            <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>没有匹配的文件。</Text>
          ) : null}

          {files.isSuccess && listedFiles.length > 0 && narrow ? (
            <View style={{ borderRadius: 8, borderWidth: 1, borderColor: colors.border, overflow: "hidden" }}>
              <SettingsSelect
                label="变更文件"
                value={selectedPath}
                onValueChange={selectPath}
                disabled={busy}
                options={listedFiles.map((entry) => {
                  const meta = fileStatusMeta(entry.status, colors);
                  const mark = reviewed[entry.path] ? "✓ " : "";
                  return { value: entry.path, label: `${mark}${meta.badge} ${entry.path} (+${entry.additions} -${entry.deletions})` };
                })}
              />
            </View>
          ) : null}

          {files.isSuccess && listedFiles.length > 0 && !narrow ? (
            <SectionCard theme={theme}>
              {directories.map((directory) => {
                const entries = listedFiles.filter((entry) => directoryOf(entry.path) === directory);
                const collapsed = Boolean(collapsedDirs[directory]);
                return (
                  <Fragment key={directory || "(root)"}>
                    {directory ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ expanded: !collapsed }}
                        accessibilityLabel={`${collapsed ? "展开" : "折叠"}目录 ${directory}`}
                        onPress={() => setCollapsedDirs((state) => ({ ...state, [directory]: !state[directory] }))}
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 6,
                          paddingHorizontal: 10,
                          paddingVertical: 7,
                          backgroundColor: colors.surface1,
                          borderTopWidth: 1,
                          borderTopColor: colors.border,
                        }}
                      >
                        <Icon name={collapsed ? "ChevronRight" : "ChevronDown"} size={12} color={colors.foregroundMuted} />
                        <Icon name="FolderGit2" size={13} color={colors.foregroundMuted} />
                        <Text style={{ color: colors.foregroundMuted, fontSize: 12, fontFamily: monoFont, flex: 1 }}>{directory}</Text>
                      </Pressable>
                    ) : null}
                    {collapsed ? null : entries.map((entry) => {
                      const active = selectedPath === entry.path;
                      const meta = fileStatusMeta(entry.status, colors);
                      const commentCount = current.comments.filter((comment) => comment.path === entry.path).length;
                      const checked = Boolean(reviewed[entry.path]);
                      return (
                        <View
                          key={entry.path}
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            borderTopWidth: 1,
                            borderTopColor: colors.border,
                            backgroundColor: active ? colors.surface1 : colors.surface0,
                          }}
                        >
                          <Pressable
                            accessibilityRole="button"
                            accessibilityState={{ selected: active }}
                            disabled={busy}
                            onPress={() => selectPath(entry.path)}
                            style={({ pressed }) => ({
                              flex: 1,
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 7,
                              paddingHorizontal: 11,
                              paddingVertical: 7,
                              backgroundColor: pressed ? colors.surface2 : "transparent",
                            })}
                          >
                            <Text style={{ color: meta.color, fontSize: 11, fontWeight: "700", fontFamily: monoFont, width: 12 }}>
                              {meta.badge}
                            </Text>
                            <Text numberOfLines={1} style={{
                              color: active ? colors.foreground : colors.foregroundMuted,
                              fontSize: 12,
                              fontFamily: monoFont,
                              fontWeight: active ? "600" : "400",
                              flex: 1,
                            }}>
                              {directory ? entry.path.slice(directory.length + 1) : entry.path}
                            </Text>
                            <Text style={{ color: colors.statusSuccess, fontSize: 10.5, fontFamily: monoFont }}>
                              +{entry.additions}
                            </Text>
                            <Text style={{ color: colors.statusDanger, fontSize: 10.5, fontFamily: monoFont }}>
                              -{entry.deletions}
                            </Text>
                            {commentCount > 0 ? (
                              <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
                                <Icon name="MessageSquare" size={11} color={colors.foregroundMuted} />
                                <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>{commentCount}</Text>
                              </View>
                            ) : null}
                          </Pressable>
                          <Pressable
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked }}
                            accessibilityLabel={`${checked ? "取消已审阅" : "标记已审阅"} ${entry.path}`}
                            onPress={() => toggleReviewed(entry.path)}
                            hitSlop={4}
                            style={{ paddingHorizontal: 9, paddingVertical: 8 }}
                          >
                            <Icon name={checked ? "CheckCircle2" : "Circle"} size={14}
                              color={checked ? colors.statusSuccess : colors.foregroundMuted} />
                          </Pressable>
                        </View>
                      );
                    })}
                  </Fragment>
                );
              })}
            </SectionCard>
          ) : null}
        </View>

        <View style={{ gap: 8, minWidth: 0, flex: narrow ? undefined : 1 }}>
          <PullError theme={theme} error={file.error?.message} retry={() => { void file.refetch(); }} />
          {file.isFetching && !file.data ? <SpinnerText theme={theme} text="正在读取文件差异…" /> : null}
          {file.isSuccess && !lines.length ? (
            <View style={{
              paddingHorizontal: 14,
              paddingVertical: 12,
              borderRadius: 9,
              borderWidth: 1,
              borderStyle: "dashed",
              borderColor: colors.border,
            }}>
              <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>CNB 未返回此文件的文本差异。</Text>
            </View>
          ) : null}

          {lines.length > 0 ? (
            <SectionCard theme={theme}>
              <View style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                paddingHorizontal: 12,
                paddingVertical: 8,
                backgroundColor: colors.surface1,
                borderBottomWidth: 1,
                borderBottomColor: colors.border,
              }}>
                <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 12, fontFamily: monoFont, flex: 1 }}>
                  {selectedPath}
                </Text>
                <ActionButton
                  theme={theme}
                  small
                  subtle
                  icon={selectedReviewed ? "CheckCircle2" : "Circle"}
                  label={selectedReviewed ? "已审阅" : "标记已审阅"}
                  onPress={() => toggleReviewed(selectedPath)}
                />
                <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>
                  {isOpen ? "点击代码行添加行内评论" : `${lines.length} 行`}
                </Text>
              </View>
              {lines.slice(0, current.lineLimit).map((line, index) => {
                const side: ReviewSide = line.right !== null ? "right" : "left";
                const number = line[side];
                const location = current.location;
                const selected = Boolean(location && location.revision === revision && location.path === selectedPath
                  && location.line === number && location.side === side);
                const isAdd = line.right !== null && line.left === null && line.text.startsWith("+");
                const isDel = line.left !== null && line.right === null && line.text.startsWith("-");
                const isHunk = line.text.startsWith("@@");
                const rowBg = selected
                  ? (tintColor(colors.accent, 0.16) ?? colors.surface2)
                  : isAdd
                    ? (tintColor(colors.statusSuccess, 0.11) ?? colors.surface0)
                    : isDel
                      ? (tintColor(colors.statusDanger, 0.1) ?? colors.surface0)
                      : isHunk
                        ? colors.surface2
                        : colors.surface0;
                const textColor = isHunk || number === null ? colors.foregroundMuted : colors.foreground;
                const inlineComments = number === null ? [] : current.comments.filter((comment) =>
                  comment.revision === revision && comment.path === selectedPath && comment.line === number && comment.side === side);

                return (
                  <View key={index}>
                    <Pressable
                      accessibilityRole={number !== null && isOpen ? "button" : undefined}
                      accessibilityLabel={number !== null && isOpen ? `评论第 ${number} 行 ${line.text}` : undefined}
                      disabled={number === null || !isOpen || busy ||
                        Boolean(current.location && current.lineBody.trim() && !selected && !staleLocation)}
                      onPress={() => {
                        if (number === null) return;
                        update({ location: { path: selectedPath, side, line: number, revision } });
                      }}
                      style={{
                        backgroundColor: rowBg,
                        paddingHorizontal: 8,
                        paddingVertical: 3,
                        flexDirection: "row",
                        gap: 8,
                        borderLeftWidth: selected ? 3 : 0,
                        borderLeftColor: colors.accent,
                      }}
                    >
                      <Text style={{
                        color: colors.foregroundMuted,
                        width: 64,
                        fontFamily: monoFont,
                        fontSize: 11.5,
                        textAlign: "right",
                      }}>
                        {line.left ?? ""} {line.right ?? ""}
                      </Text>
                      <Text
                        selectable={!isOpen || number === null}
                        style={{
                          color: textColor,
                          fontFamily: monoFont,
                          fontSize: 12,
                          lineHeight: 17,
                          flex: 1,
                          flexShrink: 1,
                        }}
                      >
                        {line.text || " "}
                      </Text>
                    </Pressable>
                    {selected ? renderInlineEditor() : null}
                    {inlineComments.map((comment, commentIndex) => (
                      <View
                        key={`inline-${commentIndex}`}
                        style={{
                          paddingHorizontal: 12,
                          paddingVertical: 8,
                          gap: 5,
                          backgroundColor: colors.surface1,
                          borderTopWidth: 1,
                          borderTopColor: colors.border,
                          borderBottomWidth: 1,
                          borderBottomColor: colors.border,
                          borderLeftWidth: 2,
                          borderLeftColor: colors.accent,
                        }}
                      >
                        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                          <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>
                            待提交行内意见 · {side === "left" ? "旧版本" : "新版本"}第 {number} 行
                          </Text>
                          <View style={{ flexDirection: "row", gap: 4 }}>
                            <ActionButton theme={theme} small subtle label="编辑" disabled={busy || !isOpen || moveHint || Boolean(current.lineBody.trim())}
                              onPress={() => startMove(current.comments.indexOf(comment), true)} />
                            <ActionButton theme={theme} small subtle icon="Trash2" label="移除" disabled={busy || moveHint}
                              onPress={() => removeComment(current.comments.indexOf(comment))} />
                          </View>
                        </View>
                        <Text selectable style={{ color: colors.foreground, fontSize: 12.5, lineHeight: 18 }}>{comment.body}</Text>
                      </View>
                    ))}
                  </View>
                );
              })}
              {current.lineLimit < lines.length ? (
                <View style={{
                  padding: 10,
                  borderTopWidth: 1,
                  borderTopColor: colors.border,
                  backgroundColor: colors.surface1,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}>
                  <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                    已显示 {current.lineLimit} / {lines.length} 行
                  </Text>
                  <ActionButton
                    theme={theme}
                    small
                    label="显示更多"
                    onPress={() => update({ lineLimit: current.lineLimit + 160 })}
                  />
                </View>
              ) : null}
            </SectionCard>
          ) : null}
          {file.isSuccess && file.data.truncated ? (
            <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
              差异过长，仅显示开头的完整行，可在 CNB 查看完整差异。
            </Text>
          ) : null}
        </View>
      </View>

      {!current.location && (moveHint || Boolean(current.lineBody.trim())) ? (
        <Notice theme={theme} tone="info" message="请选择新的代码行，原意见会保留到保存时。"
          action={<ActionButton theme={theme} small label="取消重选" onPress={cancelEdit} />} />
      ) : null}

      {current.location && !staleLocation && current.location.path !== selectedPath && current.lineBody.trim() ? (
        <Notice theme={theme} tone="info" message={`${current.location.path} 第 ${current.location.line} 行还有未暂存的意见。`}
          action={<ActionButton theme={theme} small label="返回编辑" onPress={() => update({ path: current.location!.path })} />} />
      ) : null}

      {staleLocation ? (
        <Notice
          theme={theme}
          tone="warning"
          message="选中的代码行属于旧版本差异，请在新版本差异中重新选择评论位置。"
          action={(
            <ActionButton
              theme={theme}
              small
              label="取消选择"
              onPress={cancelEdit}
            />
          )}
        />
      ) : null}

      {(staleLines || staleSummary) ? (
        <Notice
          theme={theme}
          tone="warning"
          message="PR 版本已变化，请复核总结并为旧版本的逐行评论重新选择位置。"
        />
      ) : null}

      {isOpen || current.comments.length > 0 || Boolean(current.body) ? (
        <SectionCard theme={theme} padding={14}>
          <View style={{ gap: 10 }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
              <Text style={{ color: colors.foreground, fontSize: 13.5, fontWeight: "600" }}>提交评审</Text>
              <SegmentedTabs
                theme={theme}
                value={current.event}
                options={decisions}
                disabled={!isOpen || busy}
                onChange={(value) => update({ event: value, summaryRevision: staleSummary ? current.summaryRevision : revision })}
              />
            </View>

            {current.comments.length > 0 ? (
              <View style={{ gap: 6 }}>
                <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                  已暂存 {current.comments.length} 条逐行评论
                </Text>
                {current.comments.filter((comment) => comment.revision !== revision).map((comment, index) => (
                  <View
                    key={`${comment.path}:${comment.line}:${index}`}
                    style={{
                      padding: 10,
                      borderRadius: 8,
                      backgroundColor: colors.surface1,
                      borderWidth: 1,
                      borderColor: tintColor(colors.statusWarning, 0.3) ?? colors.border,
                      gap: 6,
                    }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                      <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 11.5, fontFamily: monoFont, flex: 1 }}>
                        {comment.path}:{comment.line} · 旧版本位置
                      </Text>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <ActionButton
                          theme={theme}
                          small
                          label="重选行"
                          disabled={!isOpen || busy || moveHint || Boolean(current.lineBody.trim())}
                          onPress={() => startMove(current.comments.indexOf(comment))}
                        />
                        <ActionButton
                          theme={theme}
                          small
                          subtle
                          icon="Trash2"
                          label="移除"
                          disabled={busy || moveHint}
                          onPress={() => removeComment(current.comments.indexOf(comment))}
                        />
                      </View>
                    </View>
                    <Text style={{ color: colors.foreground, fontSize: 12.5 }}>{comment.body}</Text>
                  </View>
                ))}
                {!staleLines ? (
                  <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>
                    当前版本的行内意见已显示在差异对应代码行下方。
                  </Text>
                ) : null}
              </View>
            ) : null}

            <View style={{ gap: 5 }}>
              <FieldLabel theme={theme} label="评审总结" />
              <PullInput
                theme={theme}
                accessibilityLabel="评审总结"
                placeholder="输入总体评审意见（批准时可留空）…"
                multiline
                maxLength={20000}
                value={current.body}
                onChangeText={(value) => update({ body: value, summaryRevision: staleSummary ? current.summaryRevision : revision })}
                editable={isOpen && !busy}
              />
            </View>

            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
              {staleSummary ? (
                <ActionButton
                  theme={theme}
                  small
                  label={`已复核总结 (${snapshot.head.slice(0, 8)})`}
                  disabled={!isOpen || busy}
                  onPress={() => update({ summaryRevision: revision })}
                />
              ) : (
                <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>
                  提交至 CNB · {snapshot.head.slice(0, 8)} → {snapshot.base.slice(0, 8)}
                </Text>
              )}
              <ActionButton
                theme={theme}
                variant="primary"
                icon="Check"
                label={busy ? "提交中" : "提交评审"}
                disabled={!canSubmit}
                onPress={submitDraft}
              />
            </View>
          </View>
        </SectionCard>
      ) : null}

      {review.isSuccess && current.comments.length === 0 && !current.body.trim() && current.event === "comment" ? (
        <View style={{ flexDirection: "row" }}>
          <StatusPill theme={theme} label="评审已提交到 CNB" tone="success" dot />
        </View>
      ) : null}
      <PullError theme={theme} error={current.attempt?.error} />
    </View>
  );
}
