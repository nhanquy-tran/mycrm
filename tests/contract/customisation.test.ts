import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createRecordsApi } from "../../apps/web/src/api";
import { createCustomisationApi, type CustomisationResult } from "../../apps/web/src/customisationApi";
import { createPlaybookApi } from "../../apps/web/src/playbookApi";
import { enabled, useContract } from "./kit";

const ok = <T>(r: CustomisationResult<T>): T => {
  if (r.kind !== "ok") throw new Error(`expected ok, got ${JSON.stringify(r)}`);
  return r.value;
};

const VIP = { object: "contacts", key: "vip_level", label: "VIP level", type: "choice", choices: ["gold", "silver"] } as const;

describe.skipIf(!enabled)("contract: customisation", () => {
  const kit = useContract();

  const admin = async () => {
    const ws = await kit.newWorkspace();
    const a = await kit.as(ws, "admin");
    return { ws, a, api: createCustomisationApi(a.fetch) };
  };

  it("CUS-10 customisation.createField creates the definition and stores it", async () => {
    const { ws, api } = await admin();
    const f = ok(await api.createField({ ...VIP, choices: [...VIP.choices] }));
    expect(f).toMatchObject({ object: "contacts", key: "vip_level", type: "choice", choices: ["gold", "silver"] });
    expect(await kit.owner("select key from custom_field_definitions where id = $1 and workspace_id = $2", [f.id, ws])).toEqual([
      { key: "vip_level" },
    ]);
  });

  it("CUS-10 customisation.createField maps a duplicate's 409 and a member's 403 to their messages", async () => {
    const { ws, api } = await admin();
    ok(await api.createField({ ...VIP, choices: [...VIP.choices] }));
    expect(await api.createField({ ...VIP, choices: [...VIP.choices] })).toEqual({ kind: "error", message: "A field with this key already exists." });
    const member = await kit.as(ws, "member");
    expect(await createCustomisationApi(member.fetch).createField({ ...VIP, key: "other", choices: [...VIP.choices] })).toEqual({
      kind: "error",
      message: "Your role can't change fields.",
    });
  });

  it("CUS-10 customisation.listFields returns the object's fields", async () => {
    const { api } = await admin();
    const f = ok(await api.createField({ ...VIP, choices: [...VIP.choices] }));
    expect(ok(await api.listFields("contacts"))).toEqual([f]);
    expect(ok(await api.listFields("deals"))).toEqual([]);
  });

  it("CUS-10 customisation.deleteField needs the key, deletes the field and maps a second delete to not_found", async () => {
    const { api } = await admin();
    const f = ok(await api.createField({ ...VIP, choices: [...VIP.choices] }));
    expect(await api.deleteField(f.id, "wrong")).toEqual({ kind: "error", message: "Check the fields and try again." });
    expect(await api.deleteField(f.id, "vip_level")).toEqual({ kind: "ok", value: null });
    expect(await kit.owner("select id from custom_field_definitions where id = $1", [f.id])).toEqual([]);
    expect(await api.deleteField(f.id, "vip_level")).toEqual({ kind: "not_found" });
  });

  it("CUS-10 customisation.setValue stores a member's value and refuses one outside the choices", async () => {
    const { ws, api } = await admin();
    const f = ok(await api.createField({ ...VIP, choices: [...VIP.choices] }));
    const member = await kit.as(ws, "member");
    const c = await createRecordsApi(member.fetch).createContact({ firstName: "Vip" });
    if (c.kind !== "ok") throw new Error("contact failed");
    const mine = createCustomisationApi(member.fetch);
    expect(ok(await mine.setValue("contacts", c.value.id, "vip_level", "gold"))).toEqual({ key: "vip_level", value: "gold" });
    expect(await kit.owner("select value, updated_by from custom_field_values where definition_id = $1", [f.id])).toEqual([
      { value: "gold", updated_by: member.user },
    ]);
    expect(await mine.setValue("contacts", c.value.id, "vip_level", "bronze")).toEqual({ kind: "error", message: "Check the fields and try again." });
  });

  it("CUS-10 customisation.getValues returns the record's fields with values and maps a missing record to not_found", async () => {
    const { a, api } = await admin();
    ok(await api.createField({ ...VIP, choices: [...VIP.choices] }));
    const c = await createRecordsApi(a.fetch).createContact({ firstName: "Vip" });
    if (c.kind !== "ok") throw new Error("contact failed");
    ok(await api.setValue("contacts", c.value.id, "vip_level", "silver"));
    expect(ok(await api.getValues("contacts", c.value.id))).toEqual([expect.objectContaining({ key: "vip_level", value: "silver" })]);
    expect(await api.getValues("contacts", randomUUID())).toEqual({ kind: "not_found" });
  });

  it("CUS-40 customisation.describeField turns the sentence into a pending proposal", async () => {
    const { ws, api } = await admin();
    const r = ok(await api.describeField("Track each contact's favourite colour"));
    expect(r.summary).toBe('Add text field "Favourite colour" (favourite_colour) to contacts');
    expect(await kit.owner("select action_class, status from proposals where id = $1 and workspace_id = $2", [r.id, ws])).toEqual([
      { action_class: "settings", status: "pending" },
    ]);
    expect(await kit.owner("select id from custom_field_definitions where workspace_id = $1", [ws])).toEqual([]);
  });

  it("CUS-40 customisation.describeField maps a blank sentence's 400 and a member's 403 to their messages", async () => {
    const { ws, api } = await admin();
    expect(await api.describeField(" ")).toEqual({ kind: "error", message: "Enter a sentence of 1 to 500 characters." });
    const member = await kit.as(ws, "member");
    expect(await createCustomisationApi(member.fetch).describeField("Track colours")).toEqual({
      kind: "error",
      message: "Only admins can describe fields.",
    });
  });
});

describe.skipIf(!enabled)("contract: playbook", () => {
  const kit = useContract();

  it("MEM-48 playbook.load returns the three sections", async () => {
    const ws = await kit.newWorkspace();
    const a = await kit.as(ws, "admin");
    expect(await createPlaybookApi(a.fetch).load()).toEqual({ kind: "ok", value: { audience: null, approach: null, stages: null } });
  });

  it("MEM-48 playbook.save stores a new version that load returns", async () => {
    const ws = await kit.newWorkspace();
    const a = await kit.as(ws, "admin");
    const api = createPlaybookApi(a.fetch);
    expect(await api.save("audience", "Small trades in Zurich", 0)).toEqual({ kind: "ok", value: { version: 1 } });
    expect(await kit.owner("select section, version, body from playbook_versions where workspace_id = $1", [ws])).toEqual([
      { section: "audience", version: 1, body: "Small trades in Zurich" },
    ]);
    const loaded = await api.load();
    if (loaded.kind !== "ok") throw new Error(loaded.error);
    expect(loaded.value.audience).toMatchObject({ section: "audience", version: 1, body: "Small trades in Zurich" });
  });

  it("MEM-41 playbook.save maps a stale version's 409 and a member's 403 to their codes", async () => {
    const ws = await kit.newWorkspace();
    const a = await kit.as(ws, "admin");
    const api = createPlaybookApi(a.fetch);
    await api.save("approach", "First", 0);
    expect(await api.save("approach", "Second", 0)).toEqual({ kind: "error", status: 409, error: "version_conflict" });
    const member = await kit.as(ws, "member");
    expect(await createPlaybookApi(member.fetch).save("approach", "Third", 1)).toEqual({ kind: "error", status: 403, error: "forbidden" });
  });
});
