import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createHubspotApi } from "../../apps/web/src/hubspotApi";
import { createImportApi } from "../../apps/web/src/importApi";
import { enabled, external, useContract } from "./kit";

const CSV = "First Name,Email\nAna,ana@acme.test\n,nobody@acme.test";

describe.skipIf(!enabled)("contract: import", () => {
  const kit = useContract();

  const admin = async () => {
    const ws = await kit.newWorkspace();
    const a = await kit.as(ws, "admin");
    return { ws, a, api: createImportApi(a.fetch) };
  };

  it("IMP-47 import.dryRun stores a previewed batch and writes no records", async () => {
    const { ws, api } = await admin();
    const r = await api.dryRun({ object: "contacts", csv: CSV, template: "hubspot" });
    if (r.kind !== "ok") throw new Error(r.code);
    expect(r.value).toMatchObject({ object: "contacts", status: "previewed", counts: { rows: 2, create: 1, update: 0, error: 1 } });
    expect(r.value.preview.create).toEqual([{ row: 1, fields: expect.objectContaining({ first_name: "Ana" }) }]);
    expect(await kit.owner("select status from import_batches where id = $1 and workspace_id = $2", [r.value.id, ws])).toEqual([
      { status: "previewed" },
    ]);
    expect(await kit.owner("select id from contacts where workspace_id = $1", [ws])).toEqual([]);
  });

  it("IMP-47 import.dryRun maps a refused file to its error code", async () => {
    const { api } = await admin();
    expect(await api.dryRun({ object: "contacts", csv: "", template: "hubspot" })).toMatchObject({ kind: "error", code: "empty" });
  });

  it("IMP-47 import.apply creates the previewed rows", async () => {
    const { ws, api } = await admin();
    const preview = await api.dryRun({ object: "contacts", csv: CSV, template: "hubspot" });
    if (preview.kind !== "ok") throw new Error(preview.code);
    const r = await api.apply(preview.value.id);
    expect(r).toEqual({ kind: "ok", value: { id: preview.value.id, status: "committed", counts: { applied: 1, skipped: 0, failed: 0 } } });
    expect(await kit.owner("select first_name, email from contacts where workspace_id = $1", [ws])).toEqual([
      { first_name: "Ana", email: "ana@acme.test" },
    ]);
  });

  it("IMP-45 import.apply maps an unknown batch's 404 to not_found", async () => {
    const { api } = await admin();
    expect(await api.apply(randomUUID())).toMatchObject({ kind: "error", code: "not_found" });
  });

  it("IMP-47 import.undo removes what the batch created", async () => {
    const { ws, api } = await admin();
    const preview = await api.dryRun({ object: "contacts", csv: CSV, template: "hubspot" });
    if (preview.kind !== "ok") throw new Error(preview.code);
    await api.apply(preview.value.id);
    const r = await api.undo(preview.value.id);
    if (r.kind !== "ok") throw new Error(r.code);
    expect(r.value).toMatchObject({ id: preview.value.id, status: "undone", counts: { deleted: 1, restored: 0, kept: 0, missing: 0 } });
    expect(await kit.owner("select id from contacts where workspace_id = $1", [ws])).toEqual([]);
    expect(await api.undo(preview.value.id)).toMatchObject({ kind: "error", code: "already_undone" });
  });

  it("IMP-44 import.undo maps a member's 403 to forbidden", async () => {
    const ws = await kit.newWorkspace();
    const member = await kit.as(ws, "member");
    expect(await createImportApi(member.fetch).undo(randomUUID())).toMatchObject({ kind: "error", code: "forbidden" });
  });
});

describe.skipIf(!enabled)("contract: hubspot connection", () => {
  const kit = useContract();

  const admin = async () => {
    const ws = await kit.newWorkspace();
    const a = await kit.as(ws, "admin");
    return { ws, a, api: createHubspotApi(a.fetch) };
  };

  it("IMP-81 hubspot.connect verifies the token, stores it encrypted and returns the connection", async () => {
    const { ws, a, api } = await admin();
    const r = await api.connect("pat-eu1-contract");
    if (r.kind !== "ok") throw new Error(r.code);
    expect(r.value).toMatchObject({ connected: true, hubId: "4242", scopes: ["crm.objects.contacts.read", "crm.objects.deals.read"], status: "active" });
    expect(external.calls).toEqual(["https://api.hubapi.com/oauth/v2/private-apps/get/access-token-info"]);
    const rows = await kit.owner("select hub_id, connected_by, token_ciphertext from hubspot_connections where workspace_id = $1", [ws]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ hub_id: "4242", connected_by: a.user });
    expect(rows[0]?.token_ciphertext).not.toContain("pat-eu1-contract");
  });

  it("IMP-81 hubspot.connect maps a member's 403 to forbidden and a blank token to invalid_body", async () => {
    const { ws, api } = await admin();
    expect(await api.connect("with space")).toMatchObject({ kind: "error", code: "invalid_body" });
    const member = await kit.as(ws, "member");
    expect(await createHubspotApi(member.fetch).connect("pat-eu1-contract")).toMatchObject({ kind: "error", code: "forbidden" });
    expect(await kit.owner("select hub_id from hubspot_connections where workspace_id = $1", [ws])).toEqual([]);
  });

  it("IMP-81 hubspot.status returns not connected, then the connection", async () => {
    const { api } = await admin();
    expect(await api.status()).toEqual({ kind: "ok", value: { connected: false } });
    await api.connect("pat-eu1-contract");
    expect(await api.status()).toMatchObject({ kind: "ok", value: { connected: true, hubId: "4242" } });
  });

  it("IMP-80 hubspot.syncStatus returns one entry per object", async () => {
    const { api } = await admin();
    const r = await api.syncStatus();
    if (r.kind !== "ok") throw new Error(r.code);
    expect(r.value.map((e) => [e.objectType, e.linked, e.lastSyncedAt])).toEqual([
      ["contacts", 0, null],
      ["companies", 0, null],
      ["deals", 0, null],
    ]);
  });

  it("IMP-87 hubspot.disconnect removes the connection and maps a second disconnect to not_connected", async () => {
    const { ws, api } = await admin();
    await api.connect("pat-eu1-contract");
    expect(await api.disconnect()).toEqual({ kind: "ok", value: { disconnected: true, revokedAtProvider: false } });
    expect(await kit.owner("select hub_id from hubspot_connections where workspace_id = $1", [ws])).toEqual([]);
    expect(await api.disconnect()).toMatchObject({ kind: "error", code: "not_connected" });
  });
});
