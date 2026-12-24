import { useEffect, useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { Platform, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import {
  useComposer, useNewWorkspace, useRpc, useSettings, type PluginClientContext, type PluginComposer,
} from "@getpaseo/plugin/client";
import { Action, Combobox, Select, useToast } from "@getpaseo/plugin/client/ui";
import {
  hasCnbRemote, issueLoading, issueRemoval, issueSelection, issueSelectionKey, newWorkspaceAttachment, newWorkspaceIssues, preferences,
} from "../shared/cnb";
import { hasIssuePrompt, referenceKey } from "../shared/issue-prompt";
import { EditedIssueReference } from "./issue-prompt";
import { workspaceDraft, type DraftState } from "./new-workspace-draft";
import { workspaceWebDraft } from "./workspace-editor";

// Setup fields and composer controls use separate host contexts. Keep the connection
// local to this installation and expose only a single, unambiguous new-workspace draft.
export function registerNewWorkspaceIssue(client: PluginClientContext) {
  const references = workspaceDraft();
  let activeFields = 0;
  const drafts = new Map<symbol, { hostId: string; composer: PluginComposer }>();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  client.addComposerItem({
    id: "cnb-workspace-draft",
    Component: function WorkspaceDraft({ host }) {
      const composer = useComposer();
      useLayoutEffect(() => {
        if (composer.context !== "new-workspace") return;
        const key = Symbol();
        drafts.set(key, { hostId: host.id, composer });
        notify();
        return () => { drafts.delete(key); notify(); };
      }, [composer, host.id]);
      return null;
    },
  });
  client.addNewWorkspaceItem({
    id: "cnb-issue",
    Component: function WorkspaceField({ host, layout }) {
      useLayoutEffect(() => {
        activeFields++;
        notify();
        return () => {
          activeFields--;
          notify();
          // A project change remounts the field in the same commit. The replacement
          // must still be able to remove the previous project's automatic reference.
          void Promise.resolve().then(() => { if (!activeFields) references.release(); });
        };
      }, []);
      const composer = useSyncExternalStore(subscribe, () => {
        if (activeFields > 1) return null;
        if (drafts.size === 0) return undefined;
        const draft = drafts.size === 1 ? drafts.values().next().value : null;
        return draft?.hostId === host.id ? draft.composer : null;
      });
      return <NewWorkspaceIssue composer={composer} references={references} compact={layout.compact} />;
    },
  });
}

function NewWorkspaceIssue({ composer, references, compact }: {
  composer: PluginComposer | null | undefined;
  references: ReturnType<typeof workspaceDraft>;
  compact: boolean;
}) {
  const setup = useNewWorkspace();
  const settings = useSettings(preferences);
  const checkRemote = useRpc(hasCnbRemote);
  const search = useRpc(newWorkspaceIssues);
  const snapshot = useRpc(newWorkspaceAttachment);
  const anchor = useRef<View>(null);
  const [revision, changed] = useReducer((n: number) => n + 1, 0);
  const toast = useToast();
  const [state, setState] = useState<DraftState | "edited" | "error">("ready");
  const projectId = setup.project?.id;
  const ready = !!projectId && settings.status === "ready";
  const paired = ready && !!settings.values.projects[projectId];
  const remote = useQuery({
    queryKey: [hasCnbRemote.name, setup.host.id, "project", projectId, paired],
    enabled: ready && !paired,
    queryFn: () => checkRemote({ projectId: projectId! }),
    retry: false, gcTime: 0, refetchOnMount: "always", refetchOnWindowFocus: "always",
  });
  useEffect(() => {
    if (remote.isError) console.warn("cnb.new-workspace.remote-check.failed", { hostId: setup.host.id, projectId });
  }, [remote.isError, setup.host.id, projectId]);

  const raw = setup.metadata[issueSelectionKey];
  const cleanup = issueRemoval.safeParse(raw).data;
  const loading = issueLoading.safeParse(raw).data;
  const selection = raw == null || cleanup ? null : loading ?? issueSelection.parse(raw);
  const selectedId = selection && selection.projectId === projectId ? referenceKey(selection.repository.id, selection.number) : null;
  // Start the read only after the creation guard has been published. Clearing
  // or switching project detaches the read from the active setup.
  const details = useQuery({
    queryKey: [newWorkspaceAttachment.name, setup.host.id, projectId, loading],
    enabled: !!loading && !!selectedId,
    queryFn: () => snapshot(loading!),
    retry: false, gcTime: 0, refetchOnMount: "always", refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const pending = loading && details.isSuccess && !details.isFetching ? details.data : null;
  useEffect(() => {
    if (details.isError && loading) {
      console.error("cnb.new-workspace.snapshot.failed", { projectId, selectedId });
      toast.error(`ISSUE #${loading.number} 加载失败，${details.error.message}`);
    }
  }, [details.error, projectId, selectedId]);
  useEffect(() => {
    if (state === "edited") console.warn("cnb.new-workspace.removal-conflict", { projectId, number: cleanup?.number });
  }, [state, projectId, cleanup?.number]);
  useLayoutEffect(() => {
    // During a project change Paseo briefly exposes the new project alongside
    // the old selection and a metadata setter still bound to the old project.
    if (selection && selection.projectId !== projectId) return;
    if (loading && !pending) {
      setState("pending");
      return;
    }
    const failed = (phase: string, error: unknown) => {
      console.error("cnb.new-workspace.prompt.failed", { projectId, selectedId, phase, reason: error instanceof Error ? error.name : "unknown" });
      setState("error");
    };
    let unsubscribe: (() => void) | undefined;
    try {
      const previous = references.removal();
      if (!selectedId && projectId && previous && !cleanup) {
        // Switching projects resets setup metadata. Guard the request before
        // trying to remove anything, even if the user edited the old excerpt.
        void setup.setMetadata({ [issueSelectionKey]: previous }).catch((error) => failed("mark-removal", error));
        setState("clearing");
        return;
      }
      // null means multiple or mismatched SDK composers. Never guess in that case.
      const web = composer === undefined && (selection || cleanup) ? workspaceWebDraft(Platform.OS, anchor.current) : null;
      const draft = composer ?? web;
      if (!draft && pending) {
        console.warn("cnb.new-workspace.draft-unavailable", { projectId, selectedId, platform: Platform.OS, ambiguous: composer === null });
      }
      unsubscribe = web?.subscribe(changed);
      const next = references.sync(draft, selectedId, pending);
      const removal = references.removal();
      if (cleanup && draft && !removal) {
        if (hasIssuePrompt(draft.prompt, cleanup)) {
          setState("edited");
          return unsubscribe;
        }
        void setup.setMetadata({ [issueSelectionKey]: null }).catch((error) => failed("clear-selection", error));
      }
      setState(next);
      if (next === "ready" && pending && selection && draft && hasIssuePrompt(draft.prompt, pending)) {
        void setup.setMetadata({ [issueSelectionKey]: selection }).catch((error) => failed("confirm-selection", error));
      }
    } catch (error) {
      if (error instanceof EditedIssueReference) setState("edited");
      else failed("sync", error);
    }
    return unsubscribe;
  }, [references, composer, selectedId, projectId, pending, raw, revision, compact]);

  if (!projectId || (selection && selection.projectId !== projectId)) return null;
  const marker = <View ref={anchor} collapsable={false} style={{ display: "none" }} />;
  if (selection) {
    const hint = details.isError ? " · 加载失败，请清除后重选"
      : state === "error" ? " · 写入失败，请核对草稿"
      : state === "missing" ? " · 缺少引用，请重选"
      : pending && !composer && state === "pending" ? " · 打开模型菜单写入"
      : loading ? " · 正在带入…" : "";
    const label = `ISSUE #${selection.number}${hint}`;
    async function clear() {
      await setup.setMetadata({ [issueSelectionKey]: references.removal() });
    }
    if (compact) {
      return <>{marker}<Select title="CNB ISSUE" icon="CircleDot" value="selected"
        options={[{ value: "selected", label }, { value: "clear", label: "清除选择" }]}
        onValueChange={({ value }) => value === "clear" ? clear() : undefined} /></>;
    }
    return <>{marker}<Action icon="X" title={label} onPress={clear} /></>;
  }
  if (cleanup || state === "clearing" || state === "edited" || state === "error") {
    const label = state === "edited" ? "引用已编辑，请手动移除"
      : state === "error" ? "清除失败，请核对草稿" : "打开模型菜单移除旧引用";
    return <>{marker}<Select title="CNB ISSUE" icon="CircleDot" value="pending"
      options={[{ value: "pending", label }, { value: "keep", label: "保留草稿文字，仅取消关联" }]}
      onValueChange={async ({ value }) => {
        if (value !== "keep") return;
        references.release();
        await setup.setMetadata({ [issueSelectionKey]: null });
        setState("ready");
      }} /></>;
  }
  if (!ready || !(paired || (remote.isSuccess && remote.data))) return null;
  return (
    <Combobox
      title={compact ? "CNB ISSUE" : "选择 ISSUE"}
      icon="CircleDot"
      value={compact ? { id: "none", label: "选择 ISSUE" } : null}
      search={async ({ query }) => {
        const { items, repository, username } = await search({ projectId, query });
        return items.map(({ number, title, linked }) => ({
          id: referenceKey(repository.id, number),
          label: `#${number} ${title}`,
          description: linked ? "已关联工作区" : undefined,
          linked,
          selection: { projectId, repository, username, number },
        }));
      }}
      onSelect={async ({ item }) => {
        if (item.linked) throw new Error("此 ISSUE 已关联工作区，请从 CNB 待办打开已有工作区");
        await setup.setMetadata({ [issueSelectionKey]: { ...item.selection, loading: true } });
      }}
    />
  );
}
