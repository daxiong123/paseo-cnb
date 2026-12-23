import type { ReactNode } from "react";
import { Platform, Pressable, ScrollView, Text, TextInput, View, type TextInputProps } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { formatRelativeTime, localizeState, tintColor } from "./inbox-helpers";

export type Theme = PluginSurfaceProps["theme"];
export const monoFont = Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" });

export function PullInput({ theme, style, ...props }: TextInputProps & { theme: Theme }) {
  return <TextInput
    {...props}
    placeholderTextColor={theme.colors.foregroundMuted}
    style={[{
      color: theme.colors.foreground,
      backgroundColor: theme.colors.surface0,
      borderColor: theme.colors.border,
      borderWidth: 1,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 8,
      fontSize: 13,
      minHeight: props.multiline ? 76 : 36,
      textAlignVertical: props.multiline ? "top" : "center",
    }, style]}
  />;
}

export function ActionButton({ theme, label, icon, trailingIcon, variant = "default", disabled, onPress, accessibilityLabel }: {
  theme: Theme;
  label: string;
  icon?: string;
  trailingIcon?: string;
  variant?: "default" | "primary" | "danger";
  disabled?: boolean;
  onPress(): void;
  accessibilityLabel?: string;
}) {
  const colors = theme.colors;
  const isPrimary = variant === "primary";
  const isDanger = variant === "danger";
  const textColor = isPrimary ? colors.accentForeground : isDanger ? colors.statusDanger : colors.foreground;
  const borderColor = isPrimary
    ? colors.accent
    : isDanger
      ? (tintColor(colors.statusDanger, 0.35) ?? colors.statusDanger)
      : colors.border;
  const baseBg = isPrimary
    ? colors.accent
    : isDanger
      ? (tintColor(colors.statusDanger, 0.08) ?? colors.surface0)
      : colors.surface0;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 5,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 7,
        borderWidth: 1,
        borderColor,
        backgroundColor: pressed ? (isPrimary ? colors.accent : colors.surface2) : baseBg,
        opacity: disabled ? 0.45 : pressed && isPrimary ? 0.85 : 1,
      })}
    >
      {icon ? <Icon name={icon} size={13} color={textColor} /> : null}
      <Text style={{ color: textColor, fontSize: 12, fontWeight: "500" }}>{label}</Text>
      {trailingIcon ? <Icon name={trailingIcon} size={13} color={textColor} /> : null}
    </Pressable>
  );
}

export function StatusPill({ theme, label, tone = "muted", dot = false, icon }: {
  theme: Theme;
  label: string;
  tone?: "muted" | "success" | "warning" | "danger" | "accent";
  dot?: boolean;
  icon?: string;
}) {
  const colors = theme.colors;
  const toneColor = tone === "success" ? colors.statusSuccess
    : tone === "warning" ? colors.statusWarning
    : tone === "danger" ? colors.statusDanger
    : tone === "accent" ? colors.accent
    : colors.foregroundMuted;
  const bg = tone === "muted" ? colors.surface1 : (tintColor(toneColor, 0.12) ?? colors.surface1);
  const border = tone === "muted" ? colors.border : (tintColor(toneColor, 0.28) ?? colors.border);
  return (
    <View style={{
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: bg,
      borderWidth: 1,
      borderColor: border,
    }}>
      {dot ? <View style={{ width: 5.5, height: 5.5, borderRadius: 3, backgroundColor: toneColor }} /> : null}
      {icon ? <Icon name={icon} size={11} color={toneColor} /> : null}
      <Text style={{ color: tone === "muted" ? colors.foregroundMuted : toneColor, fontSize: 11, fontWeight: "500" }}>
        {label}
      </Text>
    </View>
  );
}

export function SegmentedTabs<Value extends string>({ theme, value, options, onChange, disabled, fullWidth }: {
  theme: Theme;
  value: Value;
  options: readonly { value: Value; label: string }[];
  onChange(value: Value): void;
  disabled?: boolean;
  fullWidth?: boolean;
}) {
  const colors = theme.colors;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0 }}
      contentContainerStyle={{
        flexDirection: "row",
        alignItems: "center",
        gap: 2,
        padding: 3,
        borderRadius: 9,
        backgroundColor: colors.surface1,
        borderWidth: 1,
        borderColor: colors.border,
        flexGrow: fullWidth ? 1 : 0,
      }}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: active, disabled }}
            disabled={disabled}
            onPress={() => onChange(option.value)}
            style={({ pressed }) => ({
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: 6,
              borderWidth: 1,
              borderColor: active ? colors.border : "transparent",
              backgroundColor: active ? colors.surface0 : pressed ? colors.surface2 : "transparent",
              flex: fullWidth ? 1 : undefined,
              alignItems: "center",
              opacity: disabled ? 0.55 : 1,
            })}
          >
            <Text style={{
              color: active ? colors.foreground : colors.foregroundMuted,
              fontSize: 12.5,
              fontWeight: active ? "600" : "500",
            }}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export function SectionCard({ theme, children, padding }: { theme: Theme; children: ReactNode; padding?: number }) {
  return (
    <View style={{
      borderRadius: 10,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface0,
      overflow: "hidden",
      ...(padding !== undefined ? { padding } : {}),
    }}>
      {children}
    </View>
  );
}

export function PullError({ theme, error, retry }: { theme: Theme; error?: string | null; retry?: () => void }) {
  if (!error) return null;
  const colors = theme.colors;
  return (
    <View
      accessibilityRole="alert"
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 9,
        borderWidth: 1,
        borderColor: tintColor(colors.statusDanger, 0.28) ?? colors.statusDanger,
        backgroundColor: tintColor(colors.statusDanger, 0.08) ?? colors.surface1,
        flexWrap: "wrap",
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8, flex: 1, minWidth: 160 }}>
        <View style={{ marginTop: 1 }}>
          <Icon name="AlertCircle" size={14} color={colors.statusDanger} />
        </View>
        <Text selectable style={{ color: colors.statusDanger, fontSize: 12.5, lineHeight: 18, flex: 1 }}>
          {error}
        </Text>
      </View>
      {retry ? <ActionButton theme={theme} label="重试" onPress={retry} /> : null}
    </View>
  );
}

export type TriageItem = {
  number: string;
  title: string;
  state: string;
  author?: string;
  updatedAt?: string;
  labels?: readonly { name: string; color?: string }[];
  commentCount?: number;
  draft?: boolean;
};

export function TriageRow({ item, resource, theme, compact, first, external, onPress }: {
  item: TriageItem;
  resource: "issues" | "pulls";
  theme: Theme;
  compact?: boolean;
  first: boolean;
  external?: boolean;
  onPress(): void;
}) {
  const colors = theme.colors;
  const isPull = resource === "pulls";
  const iconColor = isPull
    ? (item.draft ? colors.foregroundMuted : colors.accent)
    : (item.state.toLowerCase() === "open" ? colors.statusSuccess : colors.foregroundMuted);
  const visibleLabels = (item.labels ?? []).slice(0, 3);
  const extraLabels = Math.max(0, (item.labels ?? []).length - visibleLabels.length);
  const relativeTime = formatRelativeTime(item.updatedAt);
  const authorInitial = item.author ? (Array.from(item.author)[0]?.toUpperCase() ?? "?") : "";
  const stateLabel = localizeState(item.state);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`#${item.number} ${item.title}${external ? "，在 CNB 打开" : ""}`}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 10,
        paddingHorizontal: compact ? 11 : 13,
        paddingVertical: 10,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: colors.border,
        backgroundColor: pressed ? colors.surface2 : colors.surface0,
      })}
    >
      <View style={{ width: 18, height: 20, alignItems: "center", justifyContent: "center" }}>
        <Icon name={isPull ? "GitPullRequest" : "CircleDot"} size={15} color={iconColor} />
      </View>

      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
          <Text style={{
            color: colors.foreground,
            fontSize: 13.5,
            fontWeight: "500",
            lineHeight: 19,
            flexShrink: 1,
          }}>
            {item.title}
          </Text>
          {item.draft && (
            <View style={{
              paddingHorizontal: 6,
              paddingVertical: 1.5,
              borderRadius: 5,
              backgroundColor: colors.surface1,
              borderWidth: 1,
              borderColor: colors.border,
            }}>
              <Text style={{ color: colors.foregroundMuted, fontSize: 10.5, fontWeight: "500" }}>草稿</Text>
            </View>
          )}
          {visibleLabels.map((label, labelIndex) => {
            const bg = tintColor(label.color, 0.13) ?? colors.surface1;
            const border = tintColor(label.color, 0.3) ?? colors.border;
            const dot = label.color ?? colors.foregroundMuted;
            return (
              <View
                key={`${label.name}-${labelIndex}`}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  paddingHorizontal: 7,
                  paddingVertical: 2,
                  borderRadius: 999,
                  backgroundColor: bg,
                  borderWidth: 1,
                  borderColor: border,
                }}
              >
                <View style={{ width: 5.5, height: 5.5, borderRadius: 3, backgroundColor: dot }} />
                <Text style={{ color: colors.foreground, fontSize: 11, fontWeight: "500" }}>{label.name}</Text>
              </View>
            );
          })}
          {extraLabels > 0 && (
            <View style={{
              paddingHorizontal: 6,
              paddingVertical: 1.5,
              borderRadius: 999,
              backgroundColor: colors.surface1,
              borderWidth: 1,
              borderColor: colors.border,
            }}>
              <Text style={{ color: colors.foregroundMuted, fontSize: 10.5 }}>+{extraLabels}</Text>
            </View>
          )}
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 5 }}>
          <Text style={{ color: colors.foregroundMuted, fontSize: 11.5, fontFamily: monoFont }}>
            #{item.number}
          </Text>
          {item.author && (
            <>
              <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>·</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                <View style={{
                  width: 15,
                  height: 15,
                  borderRadius: 8,
                  backgroundColor: colors.surface2,
                  borderWidth: 1,
                  borderColor: colors.border,
                  alignItems: "center",
                  justifyContent: "center",
                }}>
                  <Text style={{ color: colors.foregroundMuted, fontSize: 9, fontWeight: "600" }}>
                    {authorInitial}
                  </Text>
                </View>
                <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{item.author}</Text>
              </View>
            </>
          )}
          {relativeTime && (
            <>
              <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>·</Text>
              <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>更新于 {relativeTime}</Text>
            </>
          )}
          {!item.author && !relativeTime && (
            <>
              <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>·</Text>
              <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{stateLabel}</Text>
            </>
          )}
        </View>
      </View>

      <View style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        alignSelf: "center",
        paddingLeft: 4,
      }}>
        {(item.commentCount ?? 0) > 0 && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
            <Icon name="MessageSquare" size={12} color={colors.foregroundMuted} />
            <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>{item.commentCount}</Text>
          </View>
        )}
        {external ? (
          <View style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 3,
            paddingHorizontal: 6,
            paddingVertical: 2,
            borderRadius: 5,
            borderWidth: 1,
            borderColor: colors.border,
          }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>CNB</Text>
            <Icon name="ExternalLink" size={11} color={colors.foregroundMuted} />
          </View>
        ) : (
          <Icon name="ChevronRight" size={14} color={colors.foregroundMuted} />
        )}
      </View>
    </Pressable>
  );
}
