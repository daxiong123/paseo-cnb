import { createContext, useContext, useState, type ReactNode } from "react";

type CommentDraft = {
  body: string;
  attempt?: { id: string; body: string };
  pending?: boolean;
  error?: string;
};

type DraftScope = {
  username: string;
  drafts: Record<string, CommentDraft>;
  save(key: string, draft: CommentDraft | null): void;
};

const Scope = createContext<DraftScope | null>(null);

// This provider is mounted inside the verified host/account boundary, outside individual details.
export function IssueDrafts({ username, children }: { username: string; children: ReactNode }) {
  const [drafts, setDrafts] = useState<DraftScope["drafts"]>({});
  function save(key: string, draft: CommentDraft | null) {
    setDrafts((old) => {
      const next = { ...old };
      if (draft) next[key] = draft;
      else delete next[key];
      return next;
    });
  }
  return <Scope.Provider value={{ username, drafts, save }}>{children}</Scope.Provider>;
}

export function useIssueDraft(repositoryId: string, number: string) {
  const scope = useContext(Scope);
  if (!scope) throw new Error("ISSUE 讨论需要已确认的 CNB 账号");
  const key = JSON.stringify([repositoryId, number]);
  return {
    username: scope.username,
    draft: scope.drafts[key] ?? { body: "" },
    save: (draft: CommentDraft | null) => scope.save(key, draft),
  };
}
