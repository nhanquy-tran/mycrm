import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createAgentTokensApi, createExclusionsApi } from "../../apps/web/src/api";
import { createPlanApi } from "../../apps/web/src/planApi";
import { enabled, useContract } from "./kit";

describe.skipIf(!enabled)("contract: agent tokens", () => {
  const kit = useContract();

  it("AGT-09 agentTokens.create returns the secret once and stores only its hash", async () => {
    const ws = await kit.newWorkspace();
    const member = await kit.as(ws, "member");
    const r = await createAgentTokensApi(member.fetch).create({ name: "CI bot", scopes: ["read", "draft"], expiresInDays: 30 });
    if (r.kind !== "ok") throw new Error(JSON.stringify(r));
    expect(r.value).toMatchObject({ name: "CI bot", scopes: ["read", "draft"], revokedAt: null });
    expect(r.value.secret.startsWith(r.value.prefix)).toBe(true);
    const rows = await kit.owner("select user_id, token_hash from agent_tokens where id = $1", [r.value.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.user_id).toBe(member.user);
    expect(rows[0]?.token_hash).not.toBe(r.value.secret);
  });

  it("AGT-02 agentTokens.create maps a validation 400 to the input message", async () => {
    const ws = await kit.newWorkspace();
    const member = await kit.as(ws, "member");
    expect(await createAgentTokensApi(member.fetch).create({ name: "", scopes: ["read"], expiresInDays: 30 })).toEqual({
      kind: "error",
      message: "Check the name, scopes and expiry and try again.",
    });
  });

  it("AGT-09 agentTokens.create maps a viewer's 403 to the role message", async () => {
    const ws = await kit.newWorkspace();
    const viewer = await kit.as(ws, "viewer");
    expect(await createAgentTokensApi(viewer.fetch).create({ name: "No", scopes: ["read"], expiresInDays: 30 })).toEqual({
      kind: "error",
      message: "Only members can manage agent tokens.",
    });
  });

  it("AGT-09 agentTokens.list returns the caller's tokens without secrets", async () => {
    const ws = await kit.newWorkspace();
    const member = await kit.as(ws, "member");
    const api = createAgentTokensApi(member.fetch);
    const made = await api.create({ name: "Listed", scopes: ["read"], expiresInDays: 7 });
    if (made.kind !== "ok") throw new Error("create failed");
    const listed = await api.list();
    expect(listed).toEqual({ kind: "ok", value: [expect.objectContaining({ id: made.value.id, name: "Listed", prefix: made.value.prefix })] });
    expect(JSON.stringify(listed)).not.toContain(made.value.secret);
  });

  it("AGT-09 agentTokens.list maps a missing session to unauthenticated", async () => {
    expect(await createAgentTokensApi(kit.anonymous().fetch).list()).toEqual({ kind: "unauthenticated" });
  });

  it("AGT-09 agentTokens.revoke revokes the token and maps an unknown id to the gone message", async () => {
    const ws = await kit.newWorkspace();
    const member = await kit.as(ws, "member");
    const api = createAgentTokensApi(member.fetch);
    const made = await api.create({ name: "Revoked", scopes: ["read"], expiresInDays: 7 });
    if (made.kind !== "ok") throw new Error("create failed");
    expect(await api.revoke(made.value.id)).toEqual({ kind: "ok", value: null });
    const rows = await kit.owner("select revoked_at from agent_tokens where id = $1", [made.value.id]);
    expect(rows[0]?.revoked_at).not.toBeNull();
    expect(await api.revoke(randomUUID())).toEqual({ kind: "error", message: "That token no longer exists." });
  });
});

describe.skipIf(!enabled)("contract: capture exclusions", () => {
  const kit = useContract();

  it("CAP-14 exclusions.add stores the rule lowercased", async () => {
    const ws = await kit.newWorkspace();
    const member = await kit.as(ws, "member");
    const r = await createExclusionsApi(member.fetch).add({ kind: "domain", value: "Bank.Example" });
    if (r.kind !== "ok") throw new Error(r.message);
    expect(r.value).toMatchObject({ kind: "domain", value: "bank.example" });
    expect(await kit.owner("select kind, value from capture_exclusions where id = $1 and workspace_id = $2", [r.value.id, ws])).toEqual([
      { kind: "domain", value: "bank.example" },
    ]);
  });

  it("CAP-12 exclusions.add maps a duplicate's 409 and a bad value's 400 to their messages", async () => {
    const ws = await kit.newWorkspace();
    const member = await kit.as(ws, "member");
    const api = createExclusionsApi(member.fetch);
    await api.add({ kind: "address", value: "boss@example.com" });
    expect(await api.add({ kind: "address", value: "boss@example.com" })).toEqual({ kind: "error", message: "This rule already exists." });
    expect(await api.add({ kind: "address", value: "not an address" })).toEqual({ kind: "error", message: "Check the value and try again." });
  });

  it("CAP-13 exclusions.list returns the workspace's rules", async () => {
    const ws = await kit.newWorkspace();
    const member = await kit.as(ws, "member");
    const api = createExclusionsApi(member.fetch);
    const made = await api.add({ kind: "label", value: "private" });
    if (made.kind !== "ok") throw new Error(made.message);
    expect(await api.list()).toEqual({ kind: "ok", value: [made.value] });
  });

  it("CAP-15 exclusions.remove deletes the rule and maps a second remove to the gone message", async () => {
    const ws = await kit.newWorkspace();
    const member = await kit.as(ws, "member");
    const api = createExclusionsApi(member.fetch);
    const made = await api.add({ kind: "domain", value: "gone.example" });
    if (made.kind !== "ok") throw new Error(made.message);
    expect(await api.remove(made.value.id)).toEqual({ kind: "ok", value: null });
    expect(await kit.owner("select id from capture_exclusions where id = $1", [made.value.id])).toEqual([]);
    expect(await api.remove(made.value.id)).toEqual({ kind: "error", message: "That rule no longer exists." });
  });
});

describe.skipIf(!enabled)("contract: plan", () => {
  const kit = useContract();

  it("PLN-48 plan.get returns the plan, entitlements and usage", async () => {
    const ws = await kit.newWorkspace();
    const member = await kit.as(ws, "member");
    const r = await createPlanApi(member.fetch).get();
    if (r.kind !== "ok") throw new Error(r.kind);
    expect(r.usage.plan).toBe("free");
    expect(r.usage.usage.people.count).toBe(1);
  });

  it("PLN-46 plan.get maps a viewer's 403 to forbidden", async () => {
    const ws = await kit.newWorkspace();
    const viewer = await kit.as(ws, "viewer");
    expect(await createPlanApi(viewer.fetch).get()).toEqual({ kind: "forbidden" });
  });
});
