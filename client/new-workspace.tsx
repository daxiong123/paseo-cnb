import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { RpcOutput } from "@getpaseo/plugin";
import { useQuery } from "@tanstack/react-query";
import {
  useComposer, useNewWorkspace, useRpc, useSettings, type PluginClientContext, type PluginComposer,
} from "@getpaseo/plugin/client";
import { Action, Combobox, Select } from "@getpaseo/plugin/client/ui";
import {
  hasCnbRemote, issueRemoval, issueSelection, issueSelectionKey, newWorkspaceAttachment, newWorkspaceIssues, preferences,
} from "../shared/cnb";
import { hasIssuePrompt, referenceKey } from "../shared/issue-prompt";
import { EditedIssueReference } from "./issue-prompt";
import { workspaceDraft, type DraftState } from "./new-workspace-draft";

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
        return () => {
          activeFields--;
          // A project change remounts the field in the same commit. The replacement
          // must still be able to remove the previous project's automatic reference.
          void Promise.resolve().then(() => { if (!activeFields) references.release(); });
        };
      }, []);
      const composer = useSyncExternalStore(subscribe, () => {
        const draft = drafts.size === 1 ? drafts.values().next().value : null;
        return draft?.hostId === host.id ? draft.composer : null;
      });
      return <NewWorkspaceIssue composer={composer} references={references} compact={layout.compact} />;
    },
  });
}

function NewWorkspaceIssue({ composer, references, compact }: {
  composer: PluginComposer | null;
  references: ReturnType<typeof workspaceDraft>;
  compact: boolean;
}) {
  const setup = useNewWorkspace();
  const settings = useSettings(preferences);
  const checkRemote = useRpc(hasCnbRemote);
  const search = useRpc(newWorkspaceIssues);
  const snapshot = useRpc(newWorkspaceAttachment);
  const [pending, setPending] = useState<RpcOutput<typeof newWorkspaceAttachment> | null>(null);
  const [state, setState] = useState<DraftState | "edited" | "error">("ready");
  const selectionRequest = useRef(0);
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
  const selection = raw == null || cleanup ? null : issueSelection.parse(raw);
  const selectedId = selection && selection.projectId === projectId ? referenceKey(selection.repository.id, selection.number) : null;
  useLayoutEffect(() => () => { selectionRequest.current++; }, [projectId]);
  useEffect(() => {
    if (state === "edited") console.warn("cnb.new-workspace.removal-conflict", { projectId, number: cleanup?.number });
  }, [state, projectId, cleanup?.number]);
  useLayoutEffect(() => {
    // During a project change Paseo briefly exposes the new project alongside
    // the old selection and a metadata setter still bound to the old project.
    if (selection && selection.projectId !== projectId) return;
    const failed = (phase: string, error: unknown) => {
      console.error("cnb.new-workspace.prompt.failed", { projectId, selectedId, phase, reason: error instanceof Error ? error.name : "unknown" });
      setState("error");
    };
    try {
      const previous = references.removal();
      if (!selectedId && projectId && previous && !cleanup) {
        // Switching projects resets setup metadata. Guard the request before
        // trying to remove anything, even if the user edited the old excerpt.
        void setup.setMetadata({ [issueSelectionKey]: previous }).catch((error) => failed("mark-removal", error));
        setState("clearing");
        return;
      }
      const next = references.sync(composer, selectedId, pending);
      const removal = references.removal();
      if (cleanup && composer && !removal) {
        if (hasIssuePrompt(composer.prompt, cleanup)) {
          setState("edited");
          return;
        }
        void setup.setMetadata({ [issueSelectionKey]: null }).catch((error) => failed("clear-selection", error));
      }
      setState(next);
      if (next === "ready" && selectedId && pending) setPending(null);
    } catch (error) {
      if (error instanceof EditedIssueReference) setState("edited");
      else failed("sync", error);
    }
  }, [references, composer, selectedId, projectId, pending, raw]);

  if (!projectId || (selection && selection.projectId !== projectId)) return null;
  if (selection) {
    const hint = state === "error" ? " · 写入失败，请核对草稿"
      : state === "pending" ? " · 打开模型菜单写入"
      : state === "missing" ? " · 缺少引用，请重选" : "";
    const label = `ISSUE #${selection.number}${hint}`;
    async function clear() {
      selectionRequest.current++;
      await setup.setMetadata({ [issueSelectionKey]: references.removal() });
      setPending(null);
    }
    if (compact) {
      return <Select title="CNB ISSUE" icon="CircleDot" value="selected"
        options={[{ value: "selected", label }, { value: "clear", label: "清除选择" }]}
        onValueChange={({ value }) => value === "clear" ? clear() : undefined} />;
    }
    return <Action icon="X" title={label} onPress={clear} />;
  }
  if (cleanup || state === "clearing" || state === "edited" || state === "error") {
    const label = state === "edited" ? "引用已编辑，请手动移除"
      : state === "error" ? "清除失败，请核对草稿" : "打开模型菜单移除旧引用";
    return <Select title="CNB ISSUE" icon="CircleDot" value="pending"
      options={[{ value: "pending", label }, { value: "keep", label: "保留草稿文字，仅取消关联" }]}
      onValueChange={async ({ value }) => {
        if (value !== "keep") return;
        references.release();
        await setup.setMetadata({ [issueSelectionKey]: null });
        setState("ready");
      }} />;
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
        const attempt = ++selectionRequest.current;
        const reference = await snapshot(item.selection);
        if (attempt !== selectionRequest.current) return;
        await setup.setMetadata({ [issueSelectionKey]: item.selection });
        if (attempt === selectionRequest.current) setPending(reference);
      }}
    />
  );
}
