import { useEffect, useState, type FormEvent } from "react";
import type { InvitationView, WorkspaceRole } from "@mycrm/shared";
import type { InvitationsApi } from "./api";

const ROLES: WorkspaceRole[] = ["admin", "member", "viewer"];

export function MembersPage({ role, invitations }: { role: WorkspaceRole; invitations: InvitationsApi }) {
  const isAdmin = role === "admin";
  const [pending, setPending] = useState<InvitationView[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<WorkspaceRole>("member");
  const [createError, setCreateError] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!isAdmin) return;
    let live = true;
    void invitations.listInvitations().then((r) => {
      if (!live) return;
      if (r.kind === "ok") setPending(r.value);
      else setListError(r.message);
    });
    return () => {
      live = false;
    };
  }, [isAdmin, invitations]);

  if (!isAdmin) {
    return (
      <section className="page">
        <h1>Members</h1>
        <p className="muted">Only admins can manage members.</p>
      </section>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setLink(null);
    setCopied(false);
    const r = await invitations.createInvitation(email.trim(), inviteRole);
    if (r.kind === "error") {
      setCreateError(r.message);
      return;
    }
    const created = r.value;
    setLink(created.link);
    setEmail("");
    setPending((rows) => [
      {
        id: created.id,
        email: created.email,
        role: created.role,
        createdAt: new Date().toISOString(),
        expiresAt: created.expiresAt,
      },
      ...rows.filter((x) => x.email !== created.email),
    ]);
  };

  const revoke = async (id: string) => {
    setRowErrors((errs) => Object.fromEntries(Object.entries(errs).filter(([k]) => k !== id)));
    const r = await invitations.revokeInvitation(id);
    if (r.kind === "ok") setPending((rows) => rows.filter((x) => x.id !== id));
    else setRowErrors((errs) => ({ ...errs, [id]: r.message }));
  };

  const copy = async () => {
    if (link === null) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section className="page">
      <h1>Members</h1>
      <form onSubmit={(e) => void submit(e)}>
        <label>
          Email
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          Role
          <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value as WorkspaceRole)}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="button">
          Invite
        </button>
      </form>
      {createError !== null && (
        <p className="alert" role="alert">
          {createError}
        </p>
      )}
      {link !== null && (
        <div>
          <p className="muted">Copy this link now. It is shown only once.</p>
          <input type="text" readOnly value={link} aria-label="Invitation link" />
          <button type="button" className="button secondary" onClick={() => void copy()}>
            Copy
          </button>
          {copied && <span className="muted"> Copied</span>}
        </div>
      )}
      <h2>Pending invitations</h2>
      {listError !== null ? (
        <p className="alert" role="alert">
          {listError}
        </p>
      ) : (
        <ul>
          {pending.map((inv) => (
            <li key={inv.id}>
              <span>{inv.email}</span> <span className="muted">{inv.role}</span>
              <button type="button" className="button secondary" onClick={() => void revoke(inv.id)}>
                Revoke
              </button>
              {rowErrors[inv.id] !== undefined && (
                <p className="alert" role="alert">
                  {rowErrors[inv.id]}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
