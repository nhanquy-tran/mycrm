import { describe, expect, it, vi } from "vitest";
import type { CustomValue, FieldDefinition } from "@mycrm/shared";
import { createCustomisationApi } from "./customisationApi";

const ID = "11111111-1111-4111-8111-111111111111";
const REC = "22222222-2222-4222-8222-222222222222";
const SECRET = "secret-server-text";

const def: FieldDefinition = {
  id: ID,
  object: "contacts",
  key: "tier",
  label: "Tier",
  type: "text",
  choices: null,
  createdAt: "2026-12-01T00:00:00.000Z",
};
const val: CustomValue = { ...def, value: "gold" };

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

type Call = { path: string; init: RequestInit };

function setup(respond: () => Promise<Response>) {
  const calls: Call[] = [];
  const fetchFn = vi.fn(async (path: string, init: RequestInit) => {
    calls.push({ path, init });
    return respond();
  }) as unknown as typeof fetch;
  return { api: createCustomisationApi(fetchFn), calls };
}

describe("createCustomisationApi", () => {
  it("CUS-10 each call and each failure", async () => {
    const ok = setup(async () => json(200, { fields: [def] }));
    expect(await ok.api.listFields("contacts")).toEqual({ kind: "ok", value: [def] });
    expect(ok.calls[0]?.path).toBe("/api/customisation/fields?object=contacts");
    expect(ok.calls[0]?.init.credentials).toBe("same-origin");

    const created = setup(async () => json(201, def));
    const input = { object: "contacts" as const, key: "tier", label: "Tier", type: "text" as const };
    expect(await created.api.createField(input)).toEqual({ kind: "ok", value: def });
    expect(created.calls[0]?.path).toBe("/api/customisation/fields");
    expect(created.calls[0]?.init.method).toBe("POST");
    expect(JSON.parse(String(created.calls[0]?.init.body))).toEqual(input);

    const deleted = setup(async () => new Response(null, { status: 204 }));
    expect(await deleted.api.deleteField(ID, "tier")).toEqual({ kind: "ok", value: null });
    expect(deleted.calls[0]?.path).toBe(`/api/customisation/fields/${ID}`);
    expect(deleted.calls[0]?.init.method).toBe("DELETE");
    expect(JSON.parse(String(deleted.calls[0]?.init.body))).toEqual({ confirmKey: "tier" });

    const read = setup(async () => json(200, { fields: [val] }));
    expect(await read.api.getValues("contacts", REC)).toEqual({ kind: "ok", value: [val] });
    expect(read.calls[0]?.path).toBe(`/api/customisation/values/contacts/${REC}`);

    const set = setup(async () => json(200, { key: "tier", value: "gold" }));
    expect(await set.api.setValue("contacts", REC, "tier", "gold")).toEqual({ kind: "ok", value: { key: "tier", value: "gold" } });
    expect(set.calls[0]?.path).toBe(`/api/customisation/values/contacts/${REC}/tier`);
    expect(set.calls[0]?.init.method).toBe("PUT");
    expect(JSON.parse(String(set.calls[0]?.init.body))).toEqual({ value: "gold" });

    const nulled = setup(async () => json(200, { key: "tier", value: null }));
    await nulled.api.setValue("contacts", REC, "tier", null);
    expect(JSON.parse(String(nulled.calls[0]?.init.body))).toEqual({ value: null });

    const calls: Array<(api: ReturnType<typeof createCustomisationApi>) => Promise<{ kind: string; message?: string }>> = [
      (a) => a.listFields("contacts"),
      (a) => a.createField(input),
      (a) => a.deleteField(ID, "tier"),
      (a) => a.getValues("contacts", REC),
      (a) => a.setValue("contacts", REC, "tier", "x"),
    ];
    const messages = new Map<string, string>();
    const failures: Array<[string, () => Promise<Response>]> = [
      ["400", async () => json(400, { error: SECRET })],
      ["403", async () => json(403, { error: SECRET })],
      ["409 duplicate", async () => json(409, { error: "duplicate" })],
      ["409 limit_reached", async () => json(409, { error: "limit_reached" })],
      ["503", async () => json(503, { error: SECRET })],
      ["throw", async () => Promise.reject(new Error(SECRET))],
    ];
    for (const [name, respond] of failures) {
      for (const call of calls) {
        const { api } = setup(respond);
        const result = await call(api);
        expect(result.kind).toBe("error");
        expect(result.message).toBeTruthy();
        expect(result.message).not.toContain(SECRET);
        const prior = messages.get(name);
        if (prior !== undefined) expect(result.message).toBe(prior);
        messages.set(name, result.message ?? "");
      }
    }
    expect(messages.get("400")).toBe("Check the fields and try again.");
    expect(messages.get("403")).toBe("Your role can't change fields.");
    expect(messages.get("409 duplicate")).toBe("A field with this key already exists.");
    expect(messages.get("409 limit_reached")).toBe("This object already has 50 fields.");
    expect(messages.get("503")).toBe("mycrm is unavailable right now. Please try again shortly.");
    expect(new Set(messages.values()).size).toBe(6);

    for (const call of calls) {
      const { api } = setup(async () => json(404, { error: "not_found" }));
      expect((await call(api)).kind).toBe("not_found");
    }
  });
});

describe("describeField", () => {
  it("CUS-40 success and each failure", async () => {
    const ok = setup(async () => json(201, { id: ID, summary: "Add a date field Renewal to deals" }));
    expect(await ok.api.describeField("track renewal date on deals")).toEqual({
      kind: "ok",
      value: { id: ID, summary: "Add a date field Renewal to deals" },
    });
    expect(ok.calls[0]?.path).toBe("/api/customisation/fields/describe");
    expect(ok.calls[0]?.init.method).toBe("POST");
    expect(ok.calls[0]?.init.credentials).toBe("same-origin");
    expect(JSON.parse(String(ok.calls[0]?.init.body))).toEqual({ sentence: "track renewal date on deals" });

    const failures: Array<[string, () => Promise<Response>]> = [
      ["400", async () => json(400, { error: SECRET })],
      ["403", async () => json(403, { error: SECRET })],
      ["409 duplicate", async () => json(409, { error: "duplicate" })],
      ["409 limit_reached", async () => json(409, { error: "limit_reached" })],
      ["422", async () => json(422, { error: SECRET })],
      ["503", async () => json(503, { error: SECRET })],
      ["throw", async () => Promise.reject(new Error(SECRET))],
    ];
    const messages: string[] = [];
    for (const [, respond] of failures) {
      const { api } = setup(respond);
      const result = await api.describeField("x");
      expect(result.kind).toBe("error");
      const message = result.kind === "error" ? result.message : "";
      expect(message).toBeTruthy();
      expect(message).not.toContain(SECRET);
      messages.push(message);
    }
    // seven failures, each with its own message
    expect(new Set(messages).size).toBe(7);
    expect(messages[2]).toBe("A field with this key already exists.");
    expect(messages[3]).toBe("This object already has 50 fields.");
    expect(messages[4]).toBe("We couldn't turn that into a field. Try describing it differently.");
    expect(messages[5]).toBe("mycrm is unavailable right now. Please try again shortly.");
  });
});
