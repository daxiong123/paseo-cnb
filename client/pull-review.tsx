import { useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { RpcInput } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { diffLines, pullFile, pullFiles, pullReview } from "../shared/pulls";
import { newRequestId } from "../shared/cnb";
import { tintColor } from "./inbox-helpers";
import { ActionButton, monoFont, PullError, PullInput, SectionCard, SegmentedTabs, StatusPill, type Theme } from "./pull-ui";

type Review = RpcInput<typeof pullReview>;
type Snapshot = RpcInput<typeof pullFiles>;
type Location = Omit<Review["comments"][number], "body"> & { revision: string };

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

export function PullReview({ snapshot, queryKey, theme, isOpen, visible, refresh }: {
  snapshot: Snapshot;
  queryKey: readonly unknown[];
  theme: Theme;
  isOpen: boolean;
  visible: boolean;
  refresh(): Promise<void>;
}) {
  const readFiles = useRpc(pullFiles);
  const readFile = useRpc(pullFile);
  const submit = useRpc(pullReview);
  const [path, setPath] = useState("");
  const [location, setLocation] = useState<Location | null>(null);
  const [lineBody, setLineBody] = useState("");
  const [comments, setComments] = useState<(Location & { body: string })[]>([]);
  const [event, setEvent] = useState<Review["event"]>("comment");
  const [body, setBody] = useState("");
  const revision = `${snapshot.head}:${snapshot.base}`;
  const [summaryRevision, setSummaryRevision] = useState(revision);
  const [lineLimit, setLineLimit] = useState(160);
  const attempt = useRef<{ signature: string; id: string } | null>(null);

  const files = useQuery({
    queryKey: [...queryKey, "files"],
    queryFn: () => readFiles(snapshot),
    enabled: visible,
    retry: false,
  });
  const file = useQuery({
    queryKey: [...queryKey, "file", path],
    queryFn: () => readFile({ ...snapshot, path }),
    enabled: visible && Boolean(path),
    retry: false,
  });
  const patch = file.isSuccess ? file.data.patch : "";
  const lines = useMemo(() => patch ? diffLines(patch) : [], [patch]);
  const review = useMutation({
    mutationFn: submit,
    onSuccess: () => {
      attempt.current = null;
      setBody("");
      setComments([]);
      setEvent("comment");
      setLocation(null);
      setLineBody("");
      return refresh();
    },
  });

  const colors = theme.colors;
  function selectFile(nextPath: string) {
    setPath(nextPath);
    setLineLimit(160);
    setLocation(null);
  }
  if (!visible) return null;

  const staleLines = comments.some((comment) => comment.revision !== revision);
  const staleSummary = Boolean(event !== "comment" || body.trim()) && summaryRevision !== revision;
  const canSubmit = isOpen && !review.isPending && !lineBody.trim() && !staleLines && !staleSummary
    && (event === "approve" || comments.length > 0 || Boolean(body.trim()));

  function submitDraft() {
    if (!canSubmit) return;
    const payload = { ...snapshot, event, body, comments: comments.map(({ revision: _, ...comment }) => comment) };
    const signature = JSON.stringify(payload);
    if (attempt.current?.signature !== signature) attempt.current = { signature, id: newRequestId() };
    review.mutate({ ...payload, requestId: attempt.current.id });
  }

  return (
    <View style={{ gap: 12 }}>
      {/* Changed Files Strip */}
      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>
            变更文件{files.isSuccess ? ` (${files.data.length})` : ""}
          </Text>
          {files.isFetching && <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>加载中…</Text>}
        </View>
        <PullError theme={theme} error={files.error?.message} retry={() => { void files.refetch(); }} />
        {files.isSuccess && files.data.length === 0 && (
          <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>此 PR 暂无变更文件。</Text>
        )}
        {files.isSuccess && files.data.length > 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ flexDirection: "row", gap: 6 }}
          >
            {files.data.map((entry) => {
              const active = path === entry.path;
              const meta = fileStatusMeta(entry.status, colors);
              return (
                <Pressable
                  key={entry.path}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  disabled={review.isPending}
                  onPress={() => selectFile(entry.path)}
                  style={({ pressed }) => ({
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: active ? colors.accent : colors.border,
                    backgroundColor: active
                      ? (tintColor(colors.accent, 0.1) ?? colors.surface2)
                      : pressed
                        ? colors.surface2
                        : colors.surface1,
                  })}
                >
                  <Text style={{ color: meta.color, fontSize: 11, fontWeight: "700", fontFamily: monoFont }}>
                    {meta.badge}
                  </Text>
                  <Text style={{
                    color: active ? colors.foreground : colors.foregroundMuted,
                    fontSize: 12,
                    fontFamily: monoFont,
                    fontWeight: active ? "600" : "400",
                  }}>
                    {entry.path}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}
      </View>

      <PullError theme={theme} error={file.error?.message} retry={() => { void file.refetch(); }} />
      {file.isFetching && <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>正在读取文件差异…</Text>}
      {file.isSuccess && !lines.length && (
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
      )}

      {/* Colored Diff Viewer */}
      {lines.length > 0 && (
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
              {path}
            </Text>
            <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>
              {isOpen ? "点击代码行添加行内评论" : `${lines.length} 行`}
            </Text>
          </View>
          {lines.slice(0, lineLimit).map((line, index) => {
            const side = line.right !== null ? "right" : "left";
            const number = line[side];
            const selected = location?.revision === revision && location.path === path && location.line === number && location.side === side;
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

            return (
              <Pressable
                key={index}
                accessibilityRole={number !== null && isOpen ? "button" : undefined}
                accessibilityLabel={number !== null && isOpen ? `评论第 ${number} 行 ${line.text}` : undefined}
                disabled={number === null || !isOpen || review.isPending}
                onPress={() => { if (number !== null) setLocation({ path, side, line: number, revision }); }}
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
            );
          })}
          {lineLimit < lines.length && (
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
                已显示 {lineLimit} / {lines.length} 行
              </Text>
              <ActionButton theme={theme} label="显示更多" onPress={() => setLineLimit(lineLimit + 160)} />
            </View>
          )}
        </SectionCard>
      )}
      {file.isSuccess && file.data.truncated && (
        <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
          差异过长，仅显示开头的完整行，可在 CNB 查看完整差异。
        </Text>
      )}

      {/* Stale Revision Warning */}
      {(staleLines || staleSummary || (location && location.revision !== revision)) && (
        <View
          accessibilityRole="alert"
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingHorizontal: 12,
            paddingVertical: 10,
            borderRadius: 9,
            borderWidth: 1,
            borderColor: tintColor(colors.statusWarning, 0.3) ?? colors.statusWarning,
            backgroundColor: tintColor(colors.statusWarning, 0.09) ?? colors.surface1,
          }}
        >
          <Icon name="AlertTriangle" size={14} color={colors.statusWarning} />
          <Text style={{ color: colors.foreground, fontSize: 12.5, flex: 1 }}>
            PR 版本已变化，请复核总结并为旧版本的逐行评论重新选择位置。
          </Text>
        </View>
      )}

      {/* Inline Comment Editor */}
      {(location || lineBody) && (
        <SectionCard theme={theme} padding={12}>
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <Text style={{ color: colors.foreground, fontSize: 12.5, fontWeight: "600" }}>
                {location && location.revision === revision
                  ? `${location.path} · ${location.side === "left" ? "旧版本" : "新版本"}第 ${location.line} 行`
                  : "请在当前差异中选择评论行"}
              </Text>
              <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>
                待提交 {comments.length}/20
              </Text>
            </View>
            <PullInput
              theme={theme}
              accessibilityLabel="逐行评论"
              placeholder="输入针对该行的评审意见…"
              value={lineBody}
              onChangeText={setLineBody}
              multiline
              maxLength={5000}
              editable={isOpen && !review.isPending}
            />
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <ActionButton
                theme={theme}
                variant="primary"
                icon="Plus"
                label="加入评审"
                disabled={!isOpen || !location || location.revision !== revision || !lineBody.trim() || comments.length >= 20 || review.isPending}
                onPress={() => {
                  if (location?.revision !== revision) return;
                  setComments([...comments, { ...location, body: lineBody }]);
                  setLocation(null);
                  setLineBody("");
                }}
              />
              <ActionButton
                theme={theme}
                label="取消编辑"
                disabled={review.isPending}
                onPress={() => { setLocation(null); setLineBody(""); }}
              />
            </View>
          </View>
        </SectionCard>
      )}

      {/* Review Summary & Submit Card */}
      {(isOpen || comments.length > 0 || Boolean(body)) && (
        <SectionCard theme={theme} padding={14}>
          <View style={{ gap: 10 }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
              <Text style={{ color: colors.foreground, fontSize: 13.5, fontWeight: "600" }}>提交评审</Text>
              <SegmentedTabs
                theme={theme}
                value={event}
                options={decisions}
                disabled={!isOpen || review.isPending}
                onChange={(value) => { setEvent(value); setSummaryRevision(revision); }}
              />
            </View>

            {comments.length > 0 && (
              <View style={{ gap: 6 }}>
                <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                  已暂存 {comments.length} 条逐行评论
                </Text>
                {comments.map((comment, index) => (
                  <View
                    key={index}
                    style={{
                      padding: 10,
                      borderRadius: 8,
                      backgroundColor: colors.surface1,
                      borderWidth: 1,
                      borderColor: colors.border,
                      gap: 6,
                    }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                      <Text style={{ color: colors.foregroundMuted, fontSize: 11.5, fontFamily: monoFont, flex: 1 }}>
                        {comment.path}:{comment.line}
                      </Text>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        {comment.revision !== revision && (
                          <ActionButton
                            theme={theme}
                            label="重选行"
                            disabled={!isOpen || review.isPending || Boolean(lineBody.trim())}
                            onPress={() => {
                              selectFile(comment.path);
                              setLocation(comment);
                              setLineBody(comment.body);
                              setComments(comments.filter((_, item) => item !== index));
                            }}
                          />
                        )}
                        <ActionButton
                          theme={theme}
                          icon="Trash2"
                          label="移除"
                          disabled={review.isPending}
                          onPress={() => setComments(comments.filter((_, item) => item !== index))}
                        />
                      </View>
                    </View>
                    <Text style={{ color: colors.foreground, fontSize: 12.5 }}>{comment.body}</Text>
                  </View>
                ))}
              </View>
            )}

            <PullInput
              theme={theme}
              accessibilityLabel="评审总结"
              placeholder="输入总体评审意见（批准时可留空）…"
              multiline
              maxLength={20000}
              value={body}
              onChangeText={(value) => { setBody(value); setSummaryRevision(revision); }}
              editable={isOpen && !review.isPending}
            />

            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
              {staleSummary ? (
                <ActionButton
                  theme={theme}
                  label={`已复核总结 (${snapshot.head.slice(0, 8)})`}
                  disabled={!isOpen || review.isPending}
                  onPress={() => setSummaryRevision(revision)}
                />
              ) : (
                <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>
                  提交至 CNB · {snapshot.head.slice(0, 8)}
                </Text>
              )}
              <ActionButton
                theme={theme}
                variant="primary"
                icon="Check"
                label={review.isPending ? "提交中" : "提交评审"}
                disabled={!canSubmit}
                onPress={submitDraft}
              />
            </View>
          </View>
        </SectionCard>
      )}

      {review.isSuccess && (
        <View style={{ alignSelf: "flex-start" }}>
          <StatusPill theme={theme} label="评审已提交到 CNB" tone="success" dot />
        </View>
      )}
      <PullError theme={theme} error={review.error?.message} />
    </View>
  );
}
