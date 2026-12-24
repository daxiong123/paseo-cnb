export type ProviderThinkingOption = {
  id: string;
  label: string;
  description?: string;
};

export type ProviderMode = {
  id: string;
  label: string;
  description?: string;
};

type SnapshotModel = {
  id: string;
  label: string;
  description?: string;
  isSelectable?: boolean;
  thinkingOptions?: readonly { id: string; label: string; description?: string }[];
  defaultThinkingOptionId?: string;
  thinkingSet?: number;
};

export type ProviderSnapshotEntry = {
  provider: string;
  label?: string;
  enabled?: boolean;
  status: string;
  modes?: readonly ProviderMode[];
  defaultModeId?: string | null;
  models?: readonly SnapshotModel[];
};

export type ProviderSnapshotLike = {
  entries: readonly ProviderSnapshotEntry[];
  compactSnapshot?: {
    entries: readonly ProviderSnapshotEntry[];
    thinkingSets?: readonly {
      options?: readonly { id: string; label: string; description?: string }[];
      defaultOptionId?: string;
    }[];
  } | undefined;
};

export type ProviderChoice = {
  value: string;
  label: string;
  modelLabel: string;
  provider: string;
  providerLabel: string;
  description?: string;
  thinkingOptions: readonly ProviderThinkingOption[];
  defaultThinkingOptionId?: string;
  modes: readonly ProviderMode[];
  defaultModeId?: string;
};

export function readProviderCatalog(snapshot: ProviderSnapshotLike) {
  // Plugin contexts can receive the wire-form snapshot: entries is empty and the
  // providers live under compactSnapshot.entries. Read both shapes.
  const entries = snapshot.entries.length > 0
    ? snapshot.entries
    : snapshot.compactSnapshot?.entries ?? [];
  const thinkingSets = snapshot.compactSnapshot?.thinkingSets ?? [];
  const options: ProviderChoice[] = entries.flatMap((entry) => entry.enabled !== false
    ? (entry.models ?? []).filter((model) => model.isSelectable !== false).map((model) => {
      const providerLabel = entry.label ?? entry.provider;
      const thinkingSet = model.thinkingSet !== undefined ? thinkingSets[model.thinkingSet] : undefined;
      const rawThinking = model.thinkingOptions ?? thinkingSet?.options ?? [];
      const thinkingOptions = rawThinking.map((option) => ({
        id: option.id,
        label: option.label,
        ...(option.description ? { description: option.description } : {}),
      }));
      const modes = (entry.modes ?? []).map((mode) => ({
        id: mode.id,
        label: mode.label,
        ...(mode.description ? { description: mode.description } : {}),
      }));
      const defaultModeId = entry.defaultModeId ?? modes[0]?.id;
      const defaultThinkingOptionId = model.defaultThinkingOptionId
        ?? thinkingSet?.defaultOptionId
        ?? thinkingOptions[0]?.id;
      return {
        value: `${entry.provider}/${model.id}`,
        label: `${providerLabel} · ${model.label}`,
        modelLabel: model.label,
        provider: entry.provider,
        providerLabel,
        ...(model.description ? { description: model.description } : {}),
        thinkingOptions,
        ...(defaultThinkingOptionId ? { defaultThinkingOptionId } : {}),
        modes,
        ...(defaultModeId ? { defaultModeId } : {}),
      };
    })
    : []);
  return { entries, options };
}
