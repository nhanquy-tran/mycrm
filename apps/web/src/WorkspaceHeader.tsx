import { useState } from "react";
import type { MeResponse, WorkspaceRole } from "@mycrm/shared";
import type { ProposalsApi } from "./api";

const ROLE_LABELS: Record<WorkspaceRole, string> = { admin: "Admin", member: "Member", viewer: "Viewer" };

export function WorkspaceHeader({
  me,
  onSignOut,
}: {
  me: MeResponse;
  onSignOut: () => Promise<void>;
  proposals?: ProposalsApi;
  inboxVersion?: number;
}) {
  const [failed, setFailed] = useState(false);
  const signOut = async () => {
    setFailed(false);
    try {
      await onSignOut();
    } catch {
      setFailed(true);
    }
  };
  return (
    <>
      <header className="shell-header">
        <strong>{me.workspace.name}</strong>
        <span className="muted">
          {me.user.displayName ?? me.user.email} · {ROLE_LABELS[me.role]}
        </span>
        <a href="/">Brief</a>
        <a href="/contacts">Contacts</a>
        <a href="/companies">Companies</a>
        <a href="/deals">Deals</a>
        <a href="/pipeline">Pipeline</a>
        <a href="/tasks">Tasks</a>
        <a href="/views">Views</a>
        <a href="/settings/connections">Connections</a>
        <a href="/settings/autonomy">Autonomy</a>
        {(me.role === "admin" || me.role === "member") && <a href="/exclusions">Exclusions</a>}
        <a href="/merge-suggestions">Merge suggestions</a>
        {me.role === "admin" && <a href="/setup/pipeline">Pipeline setup</a>}
        {me.role === "admin" && <a href="/settings/fields">Fields</a>}
        {me.role === "admin" && <a href="/members">Members</a>}
        {me.role === "admin" && <a href="/audit">Audit log</a>}
        <button type="button" className="button secondary" onClick={() => void signOut()}>
          Sign out
        </button>
      </header>
      {failed && (
        <p className="alert" role="alert">
          Sign-out failed. Please try again.
        </p>
      )}
    </>
  );
}
