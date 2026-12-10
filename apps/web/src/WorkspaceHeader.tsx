import { useEffect, useState } from "react";
import type { MeResponse, WorkspaceRole } from "@mycrm/shared";
import type { ProposalsApi } from "./api";

const ROLE_LABELS: Record<WorkspaceRole, string> = { admin: "Admin", member: "Member", viewer: "Viewer" };

export function WorkspaceHeader({
  me,
  onSignOut,
  proposals,
  inboxVersion = 0,
}: {
  me: MeResponse;
  onSignOut: () => Promise<void>;
  proposals?: ProposalsApi;
  inboxVersion?: number;
}) {
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState<number | null>(null);
  const canReview = me.role === "admin" || me.role === "member";
  useEffect(() => {
    if (!canReview || !proposals) return;
    let live = true;
    void proposals.list({ limit: 100 }).then((r) => {
      if (live) setPending(r.kind === "ok" ? r.rows.length : null);
    });
    return () => {
      live = false;
    };
  }, [canReview, proposals, inboxVersion]);
  const inboxLabel = pending === null || pending === 0 ? "Inbox" : pending >= 100 ? "Inbox (99+)" : `Inbox (${pending})`;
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
        <a href="/ask">Ask</a>
        <a href="/contacts">Contacts</a>
        <a href="/companies">Companies</a>
        <a href="/deals">Deals</a>
        <a href="/meetings">Meetings</a>
        <a href="/pipeline">Pipeline</a>
        <a href="/tasks">Tasks</a>
        <a href="/views">Views</a>
        <a href="/settings/connections">Connections</a>
        {canReview && <a href="/settings/agent-tokens">Agent tokens</a>}
        <a href="/settings/autonomy">Autonomy</a>
        {canReview && <a href="/settings/plan">Plan</a>}
        {canReview && <a href="/settings/import">Import</a>}
        {me.role === "admin" && <a href="/settings/hubspot">HubSpot</a>}
        {canReview && <a href="/inbox">{inboxLabel}</a>}
        {(me.role === "admin" || me.role === "member") && <a href="/exclusions">Exclusions</a>}
        <a href="/merge-suggestions">Merge suggestions</a>
        {me.role === "admin" && <a href="/setup/pipeline">Pipeline setup</a>}
        {me.role === "admin" && <a href="/settings/fields">Fields</a>}
        {me.role === "admin" && <a href="/settings/playbook">Playbook</a>}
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
