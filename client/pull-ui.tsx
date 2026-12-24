import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, Text, TextInput, View, type TextInputProps } from "react-native";
import { copyText, Icon } from "@getpaseo/plugin/client/ui";
import { openExternalUrl, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { formatRelativeTime, localizeState, tintColor } from "./inbox-helpers";

export type Theme = PluginSurfaceProps["theme"];
export const monoFont = Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" });

type Tone = "muted" | "success" | "warning" | "danger" | "accent";

function toneColor(theme: Theme, tone: Tone) {
  const colors = theme.colors;
  return tone === "success" ? colors.statusSuccess
    : tone === "warning" ? colors.statusWarning
    : tone === "danger" ? colors.statusDanger
    : tone === "accent" ? colors.accent
    : colors.foregroundMuted;
}

export function PullInput({ theme, style, ...props }: TextInputProps & { theme: Theme }) {
  const colors = theme.colors;
  return <TextInput
    {...props}
    placeholderTextColor={colors.foregroundMuted}
    style={[{
      color: colors.foreground,
      backgroundColor: colors.surface0,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 8,
      fontSize: 13,
      minHeight: props.multiline ? 78 : 34,
      textAlignVertical: props.multiline ? "top" : "center",
    }, style]}
  />;
}

export function FieldLabel({ theme, label, hint }: { theme: Theme; label: string; hint?: string }) {
  return (
    <View style={{ gap: 2 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: 12.5, fontWeight: "600" }}>{label}</Text>
      {hint ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5, lineHeight: 16 }}>{hint}</Text> : null}
    </View>
  );
}

export function ActionButton({ theme, label, icon, trailingIcon, variant = "default", disabled, small, subtle, fullWidth, onPress, accessibilityLabel }: {
  theme: Theme;
  label: string;
  icon?: string;
  trailingIcon?: string;
  variant?: "default" | "primary" | "danger";
  disabled?: boolean;
  small?: boolean;
  subtle?: boolean;
  fullWidth?: boolean;
  onPress(): void;
  accessibilityLabel?: string;
}) {
  const colors = theme.colors;
  const isPrimary = variant === "primary";
  const isDanger = variant === "danger";
  const textColor = isPrimary ? colors.surface0 : isDanger ? colors.statusDanger : subtle ? colors.foregroundMuted : colors.foreground;
  const borderColor = isPrimary
    ? colors.foreground
    : isDanger
      ? (tintColor(colors.statusDanger, 0.3) ?? colors.statusDanger)
      : subtle
        ? "transparent"
        : colors.border;
  const baseBg = isPrimary
    ? colors.foreground
    : isDanger
      ? (tintColor(colors.statusDanger, 0.08) ?? colors.surface0)
      : subtle
        ? "transparent"
        : colors.surface0;
  const pressedBg = isPrimary ? tintColor(colors.foreground, 0.86) ?? colors.foreground : isDanger
    ? (tintColor(colors.statusDanger, 0.16) ?? colors.surface2)
    : colors.surface2;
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
        paddingHorizontal: small ? 8 : 10,
        paddingVertical: small ? 4 : 5,
        minHeight: small ? 27 : 30,
        borderRadius: 7,
        borderWidth: 1,
        borderColor,
        backgroundColor: pressed ? pressedBg : baseBg,
        opacity: disabled ? 0.45 : 1,
        ...(fullWidth ? { alignSelf: "stretch" as const, flexGrow: 1 } : { flexGrow: 0 }),
      })}
    >
      {icon ? <Icon name={icon} size={small ? 12 : 13} color={textColor} /> : null}
      <Text style={{ color: textColor, fontSize: small ? 11.5 : 12.5, fontWeight: "500" }}>{label}</Text>
      {trailingIcon ? <Icon name={trailingIcon} size={small ? 12 : 13} color={textColor} /> : null}
    </Pressable>
  );
}

export function IconButton({ theme, icon, label, onPress, disabled, active, size = 28, iconSize = 16 }: {
  theme: Theme;
  icon: string;
  label: string;
  onPress(): void;
  disabled?: boolean;
  active?: boolean;
  size?: number;
  iconSize?: number;
}) {
  const colors = theme.colors;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active, disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: 7,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: pressed ? colors.surface2 : active ? colors.surface1 : "transparent",
        opacity: disabled ? 0.4 : 1,
      })}
    >
      <Icon name={icon} size={iconSize} color={active ? colors.foreground : colors.foregroundMuted} />
    </Pressable>
  );
}

// Standalone detail screens already expose an external link above the account gate.
export const HasBrowserAction = createContext(false);

export function DetailHeading({ theme, item, children }: {
  theme: Theme;
  item: { title: string; number: string; url: string };
  children?: ReactNode;
}) {
  const { colors } = theme;
  const hasBrowserAction = useContext(HasBrowserAction);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  async function handleLink(action: "copy" | "open") {
    setError("");
    try {
      if (action === "open") await openExternalUrl(item.url);
      else {
        await copyText(item.url);
        setCopied(true);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  return (
    <>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <Text accessibilityRole="header" accessibilityLabel={item.title}
          style={{ flex: 1, minWidth: 135, color: colors.foreground, fontWeight: "600", fontSize: 18, lineHeight: 25 }}>
          {item.title} <Text style={{ color: colors.foregroundMuted, fontWeight: "400" }}>#{item.number}</Text>
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          <IconButton theme={theme} icon={copied ? "Check" : "Link"} label={copied ? "已复制" : "复制链接"}
            onPress={() => { void handleLink("copy"); }} />
          {!hasBrowserAction ? (
            <ActionButton theme={theme} small label="CNB" accessibilityLabel="在 CNB 打开" trailingIcon="ExternalLink"
              onPress={() => { void handleLink("open"); }} />
          ) : null}
          {children}
        </View>
      </View>
      <PullError theme={theme} error={error} />
    </>
  );
}

export function StatusPill({ theme, label, tone = "muted", dot = false, icon }: {
  theme: Theme;
  label: string;
  tone?: Tone;
  dot?: boolean;
  icon?: string;
}) {
  const color = toneColor(theme, tone);
  const bg = tone === "muted" ? theme.colors.surface1 : (tintColor(color, 0.1) ?? theme.colors.surface1);
  const border = tone === "muted" ? theme.colors.border : (tintColor(color, 0.28) ?? theme.colors.border);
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
      {dot ? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} /> : null}
      {icon ? <Icon name={icon} size={11} color={color} /> : null}
      <Text style={{ color: tone === "muted" ? theme.colors.foregroundMuted : color, fontSize: 11, fontWeight: "500" }}>
        {label}
      </Text>
    </View>
  );
}

export function CountBadge({ theme, label }: { theme: Theme; label: string | number }) {
  return (
    <View style={{
      minWidth: 18,
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: 999,
      backgroundColor: theme.colors.surface2,
      alignItems: "center",
    }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "500" }}>{label}</Text>
    </View>
  );
}

export function LabelTag({ theme, label }: { theme: Theme; label: { name: string; color?: string } }) {
  const colors = theme.colors;
  const dot = label.color ?? colors.foregroundMuted;
  const bg = tintColor(label.color, 0.13) ?? colors.surface1;
  const border = tintColor(label.color, 0.3) ?? colors.border;
  return (
    <View style={{
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 7,
      paddingVertical: 1,
      borderRadius: 999,
      backgroundColor: bg,
      borderWidth: 1,
      borderColor: border,
      maxWidth: 170,
    }}>
      <View style={{ width: 5.5, height: 5.5, borderRadius: 3, backgroundColor: dot }} />
      <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 11, fontWeight: "500", flexShrink: 1 }}>
        {label.name}
      </Text>
    </View>
  );
}

export function Avatar({ theme, name, size = 20 }: { theme: Theme; name?: string; size?: number }) {
  const initial = name ? (Array.from(name)[0]?.toUpperCase() ?? "?") : "?";
  return (
    <View style={{
      width: size,
      height: size,
      borderRadius: size / 2,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface2,
      alignItems: "center",
      justifyContent: "center",
    }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: Math.max(9, Math.round(size * 0.44)), fontWeight: "600" }}>
        {initial}
      </Text>
    </View>
  );
}

export function BranchChip({ theme, label, icon = "GitBranch", maxWidth }: { theme: Theme; label: string; icon?: string; maxWidth?: number }) {
  const colors = theme.colors;
  return (
    <View style={{
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 7,
      paddingVertical: 3,
      borderRadius: 6,
      backgroundColor: colors.surface1,
      borderWidth: 1,
      borderColor: colors.border,
      maxWidth: maxWidth ?? "100%",
      flexShrink: 1,
    }}>
      <Icon name={icon} size={12} color={colors.foregroundMuted} />
      <Text selectable numberOfLines={1} style={{ color: colors.foreground, fontSize: 11.5, fontFamily: monoFont, flexShrink: 1 }}>
        {label}
      </Text>
    </View>
  );
}

export function SegmentedTabs<Value extends string>({ theme, value, options, onChange, disabled, fullWidth }: {
  theme: Theme;
  value: Value;
  options: readonly { value: Value; label: string; count?: number; icon?: string }[];
  onChange(value: Value): void;
  disabled?: boolean;
  fullWidth?: boolean;
}) {
  const colors = theme.colors;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0, width: fullWidth ? "100%" : undefined, maxWidth: "100%" }}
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
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 5,
              paddingHorizontal: fullWidth ? 6 : 10,
              paddingVertical: 5,
              minHeight: 28,
              borderRadius: 6,
              borderWidth: 1,
              borderColor: active ? colors.border : "transparent",
              backgroundColor: active ? colors.surface0 : pressed ? colors.surface2 : "transparent",
              flex: fullWidth ? 1 : undefined,
              opacity: disabled ? 0.55 : 1,
            })}
          >
            {option.icon ? <Icon name={option.icon} size={13} color={active ? colors.foreground : colors.foregroundMuted} /> : null}
            <Text numberOfLines={1} style={{
              color: active ? colors.foreground : colors.foregroundMuted,
              fontSize: 12.5,
              fontWeight: active ? "600" : "500",
            }}>
              {option.label}
            </Text>
            {option.count !== undefined ? (
              <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>{option.count}</Text>
            ) : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export function SectionCard({ theme, children, padding, style }: {
  theme: Theme;
  children: ReactNode;
  padding?: number;
  style?: object;
}) {
  return (
    <View style={{
      borderRadius: 10,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface0,
      overflow: "hidden",
      ...(padding !== undefined ? { padding } : {}),
      ...style,
    }}>
      {children}
    </View>
  );
}

export function Notice({ theme, tone = "info", title, message, action, style }: {
  theme: Theme;
  tone?: "danger" | "warning" | "success" | "info";
  title?: string;
  message: string;
  action?: ReactNode;
  style?: object;
}) {
  const colors = theme.colors;
  const color = tone === "danger" ? colors.statusDanger
    : tone === "warning" ? colors.statusWarning
    : tone === "success" ? colors.statusSuccess
    : colors.accent;
  const icon = tone === "danger" ? "AlertCircle" : tone === "warning" ? "AlertTriangle" : tone === "success" ? "CheckCircle2" : "Info";
  return (
    <View
      accessibilityRole={tone === "danger" || tone === "warning" ? "alert" : undefined}
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        justifyContent: "space-between",
        gap: 10,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 9,
        borderWidth: 1,
        borderColor: tintColor(color, 0.3) ?? color,
        backgroundColor: tintColor(color, 0.08) ?? colors.surface1,
        flexWrap: "wrap",
        ...style,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8, flex: 1, minWidth: 170 }}>
        <View style={{ marginTop: 1 }}>
          <Icon name={icon} size={14} color={color} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          {title ? <Text style={{ color: colors.foreground, fontSize: 12.5, fontWeight: "600" }}>{title}</Text> : null}
          <Text selectable style={{ color: title ? colors.foregroundMuted : colors.foreground, fontSize: 12.5, lineHeight: 18 }}>
            {message}
          </Text>
        </View>
      </View>
      {action}
    </View>
  );
}

export function PullError({ theme, error, retry }: { theme: Theme; error?: string | null; retry?: () => void }) {
  if (!error) return null;
  return (
    <Notice
      theme={theme}
      tone="danger"
      message={error}
      action={retry ? <ActionButton theme={theme} small label="重试" icon="RefreshCw" onPress={retry} /> : undefined}
    />
  );
}

export function EmptyState({ theme, icon, title, message, action }: {
  theme: Theme;
  icon: string;
  title: string;
  message?: string;
  action?: ReactNode;
}) {
  const colors = theme.colors;
  return (
    <View style={{
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingHorizontal: 18,
      paddingVertical: 30,
      borderRadius: 10,
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: colors.border,
    }}>
      <Icon name={icon} size={28} color={colors.foregroundMuted} />
      <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600", textAlign: "center" }}>{title}</Text>
      {message ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: 12.5, lineHeight: 18, textAlign: "center", maxWidth: 360 }}>
          {message}
        </Text>
      ) : null}
      {action ? <View style={{ marginTop: 2 }}>{action}</View> : null}
    </View>
  );
}

export function SearchField({ theme, value, onChangeText, placeholder, accessibilityLabel, onSubmitEditing, style }: {
  theme: Theme;
  value: string;
  onChangeText(value: string): void;
  placeholder: string;
  accessibilityLabel: string;
  onSubmitEditing?(): void;
  style?: object;
}) {
  const colors = theme.colors;
  return (
    <View style={{
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 9,
      height: 34,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface0,
      ...style,
    }}>
      <Icon name="Search" size={14} color={colors.foregroundMuted} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        onSubmitEditing={onSubmitEditing}
        placeholder={placeholder}
        placeholderTextColor={colors.foregroundMuted}
        accessibilityLabel={accessibilityLabel}
        autoCapitalize="none"
        autoCorrect={false}
        style={{ flex: 1, color: colors.foreground, fontSize: 12.5, paddingVertical: 0, minWidth: 0 }}
      />
      {value.length > 0 ? (
        <Pressable accessibilityRole="button" accessibilityLabel="清除搜索" onPress={() => onChangeText("")} hitSlop={6}>
          <Icon name="X" size={14} color={colors.foregroundMuted} />
        </Pressable>
      ) : null}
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

export function TriageRow({ item, resource, theme, compact, first, selected, external, onPress }: {
  item: TriageItem;
  resource: "issues" | "pulls";
  theme: Theme;
  compact?: boolean;
  first: boolean;
  selected?: boolean;
  external?: boolean;
  onPress(): void;
}) {
  const colors = theme.colors;
  const isPull = resource === "pulls";
  const iconColor = isPull
    ? (item.draft ? colors.foregroundMuted : colors.accent)
    : (item.state.toLowerCase() === "open" ? colors.statusSuccess : colors.foregroundMuted);
  const visibleLabels = item.labels ?? [];
  const extraLabels = Math.max(0, visibleLabels.length - 1);
  const relativeTime = formatRelativeTime(item.updatedAt);
  const stateLabel = localizeState(item.state);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(selected) }}
      accessibilityLabel={`#${item.number} ${item.title}${external ? "，在 CNB 打开" : ""}`}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 9,
        paddingHorizontal: compact ? 10 : 12,
        paddingVertical: 11,
        minHeight: 60,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: colors.border,
        borderLeftWidth: 2,
        borderLeftColor: selected ? colors.foreground : "transparent",
        backgroundColor: pressed ? colors.surface2 : selected ? colors.surface1 : colors.surface0,
      })}
    >
      <View style={{ marginTop: 2 }}>
        <Icon name={isPull ? "GitPullRequest" : "CircleDot"} size={15} color={iconColor} />
      </View>

      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
          <Text numberOfLines={compact ? 2 : 1} style={{
            color: colors.foreground,
            fontSize: 13.5,
            fontWeight: "500",
            lineHeight: 19,
            flexShrink: 1,
          }}>
            {item.title}
          </Text>
          {item.draft ? (
            <View style={{
              paddingHorizontal: 6,
              paddingVertical: 1,
              borderRadius: 5,
              backgroundColor: colors.surface1,
              borderWidth: 1,
              borderColor: colors.border,
            }}>
              <Text style={{ color: colors.foregroundMuted, fontSize: 10.5, fontWeight: "500" }}>草稿</Text>
            </View>
          ) : null}
          {visibleLabels.slice(0, 1).map((label, labelIndex) => (
            <LabelTag key={`${label.name}-${labelIndex}`} theme={theme} label={label} />
          ))}
          {extraLabels > 0 ? <CountBadge theme={theme} label={`+${extraLabels}`} /> : null}
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 5 }}>
          <Text style={{ color: colors.foregroundMuted, fontSize: 11.5, fontFamily: monoFont }}>
            #{item.number}
          </Text>
          {item.author ? (
            <>
              <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>·</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4, maxWidth: "60%" }}>
                <Avatar theme={theme} name={item.author} size={15} />
                <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 11.5, flexShrink: 1 }}>{item.author}</Text>
              </View>
            </>
          ) : null}
          {!item.author && !relativeTime ? (
            <>
              <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>·</Text>
              <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>{stateLabel}</Text>
            </>
          ) : null}
        </View>
        {relativeTime ? (
          <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>{compact ? relativeTime : `更新于 ${relativeTime}`}</Text>
        ) : null}
      </View>

      <View style={{ flexDirection: "row", alignItems: "center", gap: 7, alignSelf: "center", paddingLeft: 2 }}>
        {(item.commentCount ?? 0) > 0 ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
            <Icon name="MessageSquare" size={12} color={colors.foregroundMuted} />
            <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>{item.commentCount}</Text>
          </View>
        ) : null}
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
        ) : !compact ? (
          <Icon name="ChevronRight" size={14} color={selected ? colors.foreground : colors.foregroundMuted} />
        ) : null}
      </View>
    </Pressable>
  );
}

export function Divider({ theme }: { theme: Theme }) {
  return <View style={{ height: 1, backgroundColor: theme.colors.border }} />;
}

export function SpinnerText({ theme, text }: { theme: Theme; text: string }) {
  return <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.foregroundMuted, fontSize: 12.5 }}>{text}</Text>;
}
