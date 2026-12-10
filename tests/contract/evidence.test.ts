import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { pgMemoryStore } from "../../apps/api/src/capabilities/memory";
import {
  createEvidenceApi,
  createFactsApi,
  createMergeSuggestionsApi,
  createRecordsApi,
  type RecordsResult,
} from "../../apps/web/src/api";
import { enabled, useContract } from "./kit";

const ok = <T>(r: RecordsResult<T>): T => {
  if (r.kind !== "ok") throw new Error(`expected ok, got ${JSON.stringify(r)}`);
  return r.value;
};

describe.skipIf(!enabled)("contract: evidence and facts", () => {
  const kit = useContract();

  const withContact = async () => {
    const ws = await kit.newWorkspace();
    const m = await kit.as(ws, "member");
    const contact = ok(await createRecordsApi(m.fetch).createContact({ firstName: "Evi", email: "evi@acme.test" }));
    return { ws, m, contact };
  };

  it("EVD-58 evidence.value returns the newest evidence for the field", async () => {
    const { ws, m, contact } = await withContact();
    await kit.owner(
      `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
       values ($1, 'contacts', $2, 'title', 'CFO', 'message', 'a@x.test:m1', 'I am the CFO', 'test-model', 'extract-contact', 0.9)`,
      [ws, contact.id],
    );
    const r = await createEvidenceApi(m.fetch).value("contacts", contact.id, "title");
    if (r.kind !== "ok") throw new Error(r.message);
    expect(r.value).toMatchObject({ value: "CFO", quote: "I am the CFO", quoteRemoved: false, model: "test-model", sourceType: "message", confidence: 0.9 });
  });

  it("EVD-58 evidence.value returns null without evidence and maps a 400 to an error", async () => {
    const { m, contact } = await withContact();
    const api = createEvidenceApi(m.fetch);
    expect(await api.value("contacts", contact.id, "phone")).toEqual({ kind: "ok", value: null });
    expect(await api.value("contacts", "not-a-uuid", "phone")).toEqual({ kind: "error", message: "status 400" });
  });

  it("EVD-34 evidence.history returns a person's edit of the field", async () => {
    const { m, contact } = await withContact();
    ok(await createRecordsApi(m.fetch).updateContact(contact.id, { title: "Owner" }));
    const r = await createEvidenceApi(m.fetch).history("contacts", contact.id, "title");
    if (r.kind !== "ok") throw new Error(r.message);
    expect(r.value.next).toBeNull();
    expect(r.value.items).toEqual([expect.objectContaining({ kind: "person", value: "Owner", editedBy: m.user })]);
  });

  it("EVD-34 evidence.history maps an unknown field's 404 to an error", async () => {
    const { m, contact } = await withContact();
    expect(await createEvidenceApi(m.fetch).history("contacts", contact.id, "nickname")).toEqual({ kind: "error", message: "status 404" });
  });

  it("MEM-23 facts.list returns the record's current facts", async () => {
    const { ws, m, contact } = await withContact();
    await pgMemoryStore(kit.pool()).assertFact(
      ws,
      { subjectType: "contacts", subjectId: contact.id, predicate: "prefers", object: "email", source: "person" },
      { kind: "person", id: m.user },
    );
    const r = await createFactsApi(m.fetch).list("contacts", contact.id);
    if (r.kind !== "ok") throw new Error(r.message);
    expect(r.value.next).toBeNull();
    expect(r.value.items).toEqual([expect.objectContaining({ predicate: "prefers", object: "email", source: "person", retiredAt: null })]);
  });

  it("MEM-23 facts.list maps a missing record's 404 and a bad asOf's 400 to errors", async () => {
    const { m, contact } = await withContact();
    const api = createFactsApi(m.fetch);
    expect(await api.list("contacts", randomUUID())).toEqual({ kind: "error", message: "status 404" });
    expect(await api.list("contacts", contact.id, { asOf: "yesterday" })).toEqual({ kind: "error", message: "status 400" });
  });
});

describe.skipIf(!enabled)("contract: merge suggestions", () => {
  const kit = useContract();

  const duplicates = async () => {
    const ws = await kit.newWorkspace();
    const m = await kit.as(ws, "member");
    const records = createRecordsApi(m.fetch);
    const older = ok(await records.createContact({ firstName: "Pat", phone: "+41 44 123 45 67" }));
    const newer = ok(await records.createContact({ firstName: "Patricia", phone: "+41 (44) 123-45-67" }));
    return { ws, m, older, newer, api: createMergeSuggestionsApi(m.fetch) };
  };

  it("ENT-51 mergeSuggestions.scan stores the duplicates it finds", async () => {
    const { ws, api } = await duplicates();
    expect(await api.scan()).toEqual({ kind: "ok", value: { created: 1 } });
    expect(await kit.owner("select reason, status from merge_suggestions where workspace_id = $1", [ws])).toEqual([
      { reason: "same_phone", status: "pending" },
    ]);
  });

  it("ENT-54 mergeSuggestions.scan maps a viewer's 403 to the role message", async () => {
    const ws = await kit.newWorkspace();
    const viewer = await kit.as(ws, "viewer");
    expect(await createMergeSuggestionsApi(viewer.fetch).scan()).toEqual({ kind: "error", message: "Your role can't merge contacts." });
  });

  it("ENT-50 mergeSuggestions.list returns pending suggestions with both contacts", async () => {
    const { older, newer, api } = await duplicates();
    await api.scan();
    const r = await api.list();
    if (r.kind !== "ok") throw new Error(JSON.stringify(r));
    expect(r.value.next).toBeNull();
    expect(r.value.suggestions).toEqual([
      expect.objectContaining({ reason: "same_phone", status: "pending", keep: older, drop: newer }),
    ]);
  });

  it("ENT-52 mergeSuggestions.accept merges into the kept contact and a second accept is gone", async () => {
    const { ws, older, newer, api } = await duplicates();
    await api.scan();
    const listed = await api.list();
    if (listed.kind !== "ok") throw new Error("list failed");
    const id = listed.value.suggestions[0]?.id ?? "";
    expect(await api.accept(id)).toEqual({ kind: "ok", value: { keepId: older.id } });
    expect((await kit.owner("select id from contacts where workspace_id = $1", [ws])).map((r) => r.id)).toEqual([older.id]);
    expect(await kit.owner("select id from contacts where id = $1", [newer.id])).toEqual([]);
    expect(await api.accept(id)).toEqual({ kind: "gone" });
  });

  it("ENT-52 mergeSuggestions.reject keeps both contacts and maps an unknown id to gone", async () => {
    const { ws, api } = await duplicates();
    await api.scan();
    const listed = await api.list();
    if (listed.kind !== "ok") throw new Error("list failed");
    const id = listed.value.suggestions[0]?.id ?? "";
    expect(await api.reject(id)).toEqual({ kind: "ok", value: null });
    expect(await kit.owner("select status from merge_suggestions where id = $1", [id])).toEqual([{ status: "rejected" }]);
    expect(await kit.owner("select id from contacts where workspace_id = $1", [ws])).toHaveLength(2);
    expect(await api.reject(randomUUID())).toEqual({ kind: "gone" });
  });
});
