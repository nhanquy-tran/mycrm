import { describe, expect, it } from "vitest";
import { createApiClient, createInvitationsApi } from "../../apps/web/src/api";
import { enabled, useContract } from "./kit";

describe.skipIf(!enabled)("contract: workspaces", () => {
  const kit = useContract();

  it("WSP-39 api.me returns the signed-in person, workspace and role", async () => {
    const ws = await kit.newWorkspace();
    const admin = await kit.as(ws, "admin");
    const r = await createApiClient(admin.fetch).me();
    expect(r).toEqual({
      kind: "ok",
      me: { user: { id: admin.user, email: `${admin.user}@t.test`, displayName: "Contract Person" }, workspace: { id: ws, name: "Contract" }, role: "admin" },
    });
  });

  it("WSP-39 api.me maps a missing session to unauthenticated", async () => {
    expect(await createApiClient(kit.anonymous().fetch).me()).toEqual({ kind: "unauthenticated" });
  });

  it("WSP-39 api.signOut ends the session and clears the cookie", async () => {
    const ws = await kit.newWorkspace();
    const member = await kit.as(ws, "member");
    const client = createApiClient(member.fetch);
    expect(await client.signOut()).toBe(true);
    expect(member.signedIn()).toBe(false);
    const sessions = await kit.owner("select revoked_at from sessions where user_id = $1", [member.user]);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.revoked_at).not.toBeNull();
    expect(await client.me()).toEqual({ kind: "unauthenticated" });
  });

  it("WSP-86 api.auditEvents returns the workspace's events with the filters applied", async () => {
    const ws = await kit.newWorkspace();
    const admin = await kit.as(ws, "admin");
    await createInvitationsApi(admin.fetch).createInvitation("audit@example.com", "member");
    const r = await createApiClient(admin.fetch).auditEvents({ actorKind: "person", table: "invitations" });
    if (r.kind !== "ok") throw new Error(`expected ok, got ${r.kind}`);
    expect(r.events).toHaveLength(1);
    expect(r.events[0]).toMatchObject({ actorKind: "person", actorId: admin.user, operation: "insert", table: "invitations" });
    expect(r.nextCursor).toBeNull();
  });

  it("WSP-93 api.auditEvents maps a member's 403 to forbidden", async () => {
    const ws = await kit.newWorkspace();
    const member = await kit.as(ws, "member");
    expect(await createApiClient(member.fetch).auditEvents({})).toEqual({ kind: "forbidden" });
  });

  it("WSP-47 invitations.createInvitation stores a pending invitation and returns its link", async () => {
    const ws = await kit.newWorkspace();
    const admin = await kit.as(ws, "admin");
    const r = await createInvitationsApi(admin.fetch).createInvitation("New@Example.com", "viewer");
    if (r.kind !== "ok") throw new Error(r.message);
    expect(r.value).toMatchObject({ email: "new@example.com", role: "viewer" });
    expect(r.value.link).toMatch(new RegExp(`/invite/${ws}/[A-Za-z0-9_-]{43}$`));
    const rows = await kit.owner("select email, role, revoked_at from invitations where id = $1", [r.value.id]);
    expect(rows).toEqual([{ email: "new@example.com", role: "viewer", revoked_at: null }]);
  });

  it("WSP-47 invitations.createInvitation maps a bad email to the 400 message", async () => {
    const ws = await kit.newWorkspace();
    const admin = await kit.as(ws, "admin");
    expect(await createInvitationsApi(admin.fetch).createInvitation("not-an-email", "member")).toEqual({
      kind: "error",
      message: "Enter a valid email address and role.",
    });
  });

  it("WSP-47 invitations.listInvitations returns the pending invitations", async () => {
    const ws = await kit.newWorkspace();
    const admin = await kit.as(ws, "admin");
    const api = createInvitationsApi(admin.fetch);
    await api.createInvitation("one@example.com", "member");
    const r = await api.listInvitations();
    if (r.kind !== "ok") throw new Error(r.message);
    expect(r.value).toEqual([expect.objectContaining({ email: "one@example.com", role: "member" })]);
  });

  it("WSP-47 invitations.listInvitations maps a member's 403 to the admin message", async () => {
    const ws = await kit.newWorkspace();
    const member = await kit.as(ws, "member");
    expect(await createInvitationsApi(member.fetch).listInvitations()).toEqual({
      kind: "error",
      message: "Only admins can manage invitations.",
    });
  });

  it("WSP-47 invitations.revokeInvitation revokes it and a second revoke is not found", async () => {
    const ws = await kit.newWorkspace();
    const admin = await kit.as(ws, "admin");
    const api = createInvitationsApi(admin.fetch);
    const made = await api.createInvitation("gone@example.com", "member");
    if (made.kind !== "ok") throw new Error(made.message);
    expect(await api.revokeInvitation(made.value.id)).toEqual({ kind: "ok", value: null });
    const rows = await kit.owner("select revoked_at from invitations where id = $1", [made.value.id]);
    expect(rows[0]?.revoked_at).not.toBeNull();
    expect(await api.revokeInvitation(made.value.id)).toEqual({ kind: "error", message: "That invitation no longer exists." });
  });
});
