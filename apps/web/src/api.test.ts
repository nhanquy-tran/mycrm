import { describe, expect, it, vi } from "vitest";
import type { MeResponse } from "@mycrm/shared";
import {
  createApiClient,
  createAskApi,
  createAutonomyApi,
  createBriefApi,
  createConnectionsApi,
  createEvidenceApi,
  createFactsApi,
  createMergeSuggestionsApi,
  createProposalsApi,
  createRecordsApi,
} from "./api";

describe("proposals client", () => {
  it("DEC-40 the client maps answers and fails safe", async () => {
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    const row = (id: string, quote: unknown) => ({
      id,
      actionClass: "merge",
      summary: "Merge Ana and Anna",
      sourceType: "message",
      sourceId: "m1",
      evidenceQuote: quote,
      status: "pending",
      createdAt: "2026-12-09T08:00:00.000Z",
      decidedBy: null,
      decidedAt: null,
      rejectReason: null,
    });
    const rows = [row("a", "Please merge us"), row("b", "Same person")];
    const results = [
      { id: "a", outcome: "done" },
      { id: "b", outcome: "stale" },
    ];
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ proposals: rows, nextCursor: "c2" }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(json({ proposals: [row("n", null)], nextCursor: null }))
      .mockResolvedValueOnce(json({ proposals: [row("c", "   ")], nextCursor: null }))
      .mockResolvedValueOnce(json({ proposals: [row("d", 7)], nextCursor: null }))
      .mockResolvedValueOnce(json({ proposals: [{ ...row("e", "x"), evidenceQuote: undefined }], nextCursor: null }))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(json({ results }))
      .mockResolvedValueOnce(json({ error: "invalid_request" }, 400))
      .mockResolvedValueOnce(json({ error: "forbidden" }, 403))
      .mockRejectedValueOnce(new Error("offline"));
    const api = createProposalsApi(fetchFn);
    expect(await api.list({ cursor: "c1", limit: 50 })).toEqual({ kind: "ok", rows, next: "c2" });
    expect(await api.list()).toEqual({ kind: "error" });
    expect(await api.list()).toEqual({ kind: "ok", rows: [row("n", null)], next: null });
    // blank, number, missing and network: CAP-93 accepts only a non-blank string or null
    expect(await api.list()).toEqual({ kind: "error" });
    expect(await api.list()).toEqual({ kind: "error" });
    expect(await api.list()).toEqual({ kind: "error" });
    expect(await api.list()).toEqual({ kind: "error" });
    expect(await api.decide("approve", ["a", "b"])).toEqual({ kind: "ok", results });
    expect(await api.decide("reject", ["a"])).toEqual({ kind: "error" });
    expect(await api.decide("reject", ["a"])).toEqual({ kind: "error" });
    expect(await api.decide("reject", ["a"])).toEqual({ kind: "error" });

    const calls = fetchFn.mock.calls;
    const url = new URL(String(calls[0]?.[0]), "http://x.test");
    expect(url.pathname).toBe("/api/proposals");
    expect(url.searchParams.get("status")).toBe("pending");
    expect(url.searchParams.get("limit")).toBe("50");
    expect(url.searchParams.get("cursor")).toBe("c1");
    expect(String(calls[7]?.[0])).toBe("/api/proposals/approve");
    expect(calls[7]?.[1]?.method).toBe("POST");
    expect(JSON.parse(String(calls[7]?.[1]?.body))).toEqual({ ids: ["a", "b"] });
    expect(String(calls[8]?.[0])).toBe("/api/proposals/reject");
    expect(JSON.parse(String(calls[8]?.[1]?.body))).toEqual({ ids: ["a"] });
  });
});

describe("brief client", () => {
  it("BRF-13 statuses map to results", async () => {
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    const good = { generatedAt: "2026-12-09T08:00:00.000Z", truncated: false, tasks: [], atRisk: [] };
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(good))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(json({ generatedAt: good.generatedAt, truncated: false, tasks: [] }))
      .mockResolvedValueOnce(json({ ...good, truncated: "yes" }))
      .mockRejectedValueOnce(new Error("offline"));
    const api = createBriefApi(fetchFn);
    expect(await api.get()).toEqual({ kind: "ok", value: good });
    expect(await api.get()).toEqual({ kind: "unauthenticated" });
    expect(await api.get()).toEqual({ kind: "unavailable" });
    expect(await api.get()).toEqual({ kind: "unavailable" });
    expect(await api.get()).toEqual({ kind: "unavailable" });
    expect(await api.get()).toEqual({ kind: "unavailable" });
    expect(fetchFn).toHaveBeenCalledWith("/api/briefs/today", expect.objectContaining({ credentials: "same-origin" }));
  });
});

const me: MeResponse = {
  user: { id: "u1", email: "ana@acme.test", displayName: "Ana" },
  workspace: { id: "w1", name: "Acme" },
  role: "admin",
};

describe("ask client", () => {
  it("ASK-10 the client maps answers and fails safe", async () => {
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    const citations = [{ kind: "contact", id: "11111111-1111-4111-8111-111111111111", title: "Ana Lee" }];
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ status: "answered", answer: "Ana works at Acme.", citations }))
      .mockResolvedValueOnce(json({ status: "refused", answer: null, citations: [] }))
      .mockResolvedValueOnce(json({ error: "invalid_question" }, 400))
      .mockResolvedValueOnce(json({ error: "unauthenticated" }, 401))
      .mockResolvedValueOnce(json({ error: "forbidden" }, 403))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(json({ status: "answered", answer: "No citations key" }))
      .mockRejectedValueOnce(new Error("offline"));
    const api = createAskApi(fetchFn);
    const results = [];
    for (let i = 0; i < 8; i += 1) results.push(await api.ask("Who is Ana?"));

    expect(results.map((r) => r.kind)).toEqual([
      "answered",
      "refused",
      "invalid",
      "signed_out",
      "forbidden",
      "unavailable",
      "unavailable",
      "unavailable",
    ]);
    expect(results[0]).toEqual(expect.objectContaining({ answer: "Ana works at Acme.", citations }));
    expect(fetchFn).toHaveBeenCalledTimes(8);
    for (const call of fetchFn.mock.calls) {
      expect(call[0]).toBe("/api/ask");
      expect((call[1] as RequestInit).method).toBe("POST");
      expect(JSON.parse((call[1] as RequestInit).body as string)).toEqual({ question: "Who is Ana?" });
    }
  });
});

describe("connections client", () => {
  it("ONB-54 status mapping", async () => {
    const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status });
    const connection = {
      provider: "google",
      accountEmail: "owner@example.com",
      scopes: [],
      status: "active",
      connectedAt: "2026-11-03T09:30:00.000Z",
    };
    const impact = { accountEmail: "owner@example.com", calendarEvents: 1, heldMail: 2, syncCursors: 3, shared: false };
    const purged = { revoked: true, purged: { calendarEvents: 1, heldMail: 2, syncCursors: 3 } };
    const fetchFn = vi
      .fn<typeof fetch>()
      // list: 200, 401, 503, malformed, network
      .mockResolvedValueOnce(json([connection], 200))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response("not json", { status: 200 }))
      .mockRejectedValueOnce(new Error("offline"))
      // impact: 200, 404, 503, malformed
      .mockResolvedValueOnce(json(impact, 200))
      .mockResolvedValueOnce(json({ error: "not_connected" }, 404))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response("not json", { status: 200 }))
      // disconnect: 200, 400, 401, 404, 503, malformed, network
      .mockResolvedValueOnce(json(purged, 200))
      .mockResolvedValueOnce(json({ error: "confirmation_required" }, 400))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(json({ error: "not_connected" }, 404))
      .mockResolvedValueOnce(json({ error: "unavailable" }, 503))
      .mockResolvedValueOnce(new Response("not json", { status: 200 }))
      .mockRejectedValueOnce(new Error("offline"));
    const api = createConnectionsApi(fetchFn);
    const isError = (r: { kind: string }) => r.kind === "error";

    expect(await api.list()).toEqual({ kind: "ok", value: [connection] });
    expect(await api.list()).toEqual({ kind: "unauthenticated" });
    expect(isError(await api.list())).toBe(true);
    expect(isError(await api.list())).toBe(true);
    const offline = await api.list();
    expect(offline.kind === "error" && offline.message.length > 0).toBe(true);

    expect(await api.impact()).toEqual({ kind: "ok", value: impact });
    expect((await api.impact()).kind).toBe("not_connected");
    expect(isError(await api.impact())).toBe(true);
    expect(isError(await api.impact())).toBe(true);

    expect(await api.disconnect()).toEqual({ kind: "ok", value: purged });
    expect(isError(await api.disconnect())).toBe(true);
    expect((await api.disconnect()).kind).toBe("unauthenticated");
    expect((await api.disconnect()).kind).toBe("not_connected");
    const unavailable = await api.disconnect();
    expect(unavailable.kind === "error" && unavailable.message.length > 0).toBe(true);
    expect(isError(await api.disconnect())).toBe(true);
    expect(isError(await api.disconnect())).toBe(true);

    const calls = fetchFn.mock.calls;
    expect(calls).toHaveLength(16);
    for (const [, init] of calls) expect(init?.credentials).toBe("same-origin");
    for (const [url] of calls.slice(0, 5)) expect(String(url)).toBe("/api/connections");
    for (const [url] of calls.slice(5, 9)) expect(String(url)).toBe("/api/connections/google/impact");
    for (const [url, init] of calls.slice(9)) {
      expect(String(url)).toBe("/api/connections/google?confirm=true");
      expect(init?.method).toBe("DELETE");
    }
  });
});

describe("api client", () => {
  it("WSP-39 the API client maps /api/me and sign-out responses", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify(me), { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    const api = createApiClient(fetchFn);

    expect(await api.me()).toEqual({ kind: "ok", me });
    expect(await api.me()).toEqual({ kind: "unauthenticated" });
    expect(await api.me()).toEqual({ kind: "error" });
    expect(await api.me()).toEqual({ kind: "error" });
    expect(await api.signOut()).toBe(true);
    expect(await api.signOut()).toBe(false);

    const calls = fetchFn.mock.calls;
    expect(calls).toHaveLength(6);
    for (const [, init] of calls) expect(init?.credentials).toBe("same-origin");
    for (const [url] of calls.slice(0, 4)) expect(String(url)).toBe("/api/me");
    for (const [url, init] of calls.slice(4)) {
      expect(String(url)).toBe("/api/auth/sign-out");
      expect(init?.method).toBe("POST");
    }
  });

  it("WSP-91 the audit client call builds the query and never throws", async () => {
    const event = {
      id: "e1",
      occurredAt: "2026-12-08T10:00:00.000Z",
      actorKind: "system",
      actorId: null,
      actorName: null,
      operation: "insert",
      table: "invitations",
      rowId: "r1",
      changedColumns: ["email"],
    };
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ events: [event], nextCursor: "c2" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockRejectedValueOnce(new Error("offline"));
    const api = createApiClient(fetchFn);
    const query = { actorKind: "system", table: "invitations", before: "c1" } as const;

    expect(await api.auditEvents(query)).toEqual({ kind: "ok", events: [event], nextCursor: "c2" });
    expect(await api.auditEvents(query)).toEqual({ kind: "forbidden" });
    expect(await api.auditEvents(query)).toEqual({ kind: "error" });
    expect(await api.auditEvents(query)).toEqual({ kind: "error" });

    expect(fetchFn.mock.calls).toHaveLength(4);
    for (const [url, init] of fetchFn.mock.calls) {
      expect(String(url)).toBe("/api/audit?actorKind=system&table=invitations&before=c1&limit=50");
      expect(init?.credentials).toBe("same-origin");
    }
  });

  it("REC-11 the records client maps list, get, create and update responses and never throws", async () => {
    const stamp = "2026-12-01T00:00:00.000Z";
    const id = "11111111-1111-4111-8111-111111111111";
    const contact = { id, companyId: null, firstName: "Ana", lastName: null, email: null, phone: null, title: null, createdAt: stamp, updatedAt: stamp };
    const company = { id, name: "Acme", domain: null, createdAt: stamp, updatedAt: stamp };
    const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status });
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ contacts: [contact], next: "c2" }, 200))
      .mockResolvedValueOnce(json({ companies: [company], next: null }, 200))
      .mockResolvedValueOnce(json(contact, 200))
      .mockResolvedValueOnce(json({ error: "not_found" }, 404))
      .mockResolvedValueOnce(json(contact, 201))
      .mockResolvedValueOnce(json({ error: "invalid_request" }, 400))
      .mockResolvedValueOnce(json({ error: "conflict" }, 409))
      .mockResolvedValueOnce(json(company, 200))
      .mockResolvedValueOnce(json({ error: "unavailable" }, 503))
      .mockRejectedValueOnce(new Error("offline"));
    const api = createRecordsApi(fetchFn);

    expect(await api.listContacts("c1")).toEqual({ kind: "ok", value: { items: [contact], next: "c2" } });
    expect(await api.listCompanies()).toEqual({ kind: "ok", value: { items: [company], next: null } });
    expect(await api.getContact(id)).toEqual({ kind: "ok", value: contact });
    expect(await api.getContact(id)).toEqual({ kind: "not_found" });
    expect(await api.createContact({ firstName: "Ana" })).toEqual({ kind: "ok", value: contact });
    expect((await api.createContact({ firstName: "" })).kind).toBe("error");
    expect((await api.createCompany({ name: "Acme" })).kind).toBe("error");
    expect(await api.updateCompany(id, { domain: "acme.com" })).toEqual({ kind: "ok", value: company });
    expect((await api.updateContact(id, { lastName: "Lee" })).kind).toBe("error");
    expect((await api.listContacts()).kind).toBe("error");

    const calls = fetchFn.mock.calls;
    expect(calls).toHaveLength(10);
    for (const [, init] of calls) expect(init?.credentials).toBe("same-origin");
    expect(String(calls[0]?.[0])).toContain("/api/records/contacts");
    expect(String(calls[0]?.[0])).toContain("c1");
    expect(String(calls[1]?.[0])).toContain("/api/records/companies");
    expect(String(calls[2]?.[0])).toContain(`/api/records/contacts/${id}`);
    expect(calls[4]?.[1]?.method).toBe("POST");
    expect(JSON.parse(String(calls[4]?.[1]?.body))).toEqual({ firstName: "Ana" });
    expect(String(calls[7]?.[0])).toContain(`/api/records/companies/${id}`);
    expect(calls[7]?.[1]?.method).toBe("PATCH");
  });

  it("REC-31 the records client maps stage, deal and task responses and never throws", async () => {
    const stamp = "2026-12-01T00:00:00.000Z";
    const id = "11111111-1111-4111-8111-111111111111";
    const stage = { id, name: "Lead", position: 1, createdAt: stamp, updatedAt: stamp };
    const deal = { id, name: "Expansion", stageId: id, companyId: null, contactId: null, amount: "1200.50", createdAt: stamp, updatedAt: stamp };
    const task = { id, title: "Call back", dealId: id, contactId: null, companyId: null, dueAt: null, completedAt: null, createdAt: stamp, updatedAt: stamp };
    const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status });
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ stages: [stage], next: null }, 200))
      .mockResolvedValueOnce(json({ deals: [deal], next: "d2" }, 200))
      .mockResolvedValueOnce(json(deal, 200))
      .mockResolvedValueOnce(json({ error: "not_found" }, 404))
      .mockResolvedValueOnce(json(deal, 201))
      .mockResolvedValueOnce(json({ error: "invalid_link" }, 400))
      .mockResolvedValueOnce(json({ tasks: [task], next: null }, 200))
      .mockResolvedValueOnce(json(task, 200))
      .mockResolvedValueOnce(json(task, 201))
      .mockResolvedValueOnce(json({ error: "conflict" }, 409))
      .mockResolvedValueOnce(json({ error: "unavailable" }, 503))
      .mockRejectedValueOnce(new Error("offline"));
    const api = createRecordsApi(fetchFn);

    expect(await api.listPipelineStages()).toEqual({ kind: "ok", value: { items: [stage], next: null } });
    expect(await api.listDeals("c1")).toEqual({ kind: "ok", value: { items: [deal], next: "d2" } });
    expect(await api.getDeal(id)).toEqual({ kind: "ok", value: deal });
    expect(await api.getDeal(id)).toEqual({ kind: "not_found" });
    expect(await api.createDeal({ name: "Expansion", amount: "1200.50" })).toEqual({ kind: "ok", value: deal });
    expect((await api.updateDeal(id, { companyId: id })).kind).toBe("error");
    expect(await api.listTasks()).toEqual({ kind: "ok", value: { items: [task], next: null } });
    expect(await api.getTask(id)).toEqual({ kind: "ok", value: task });
    expect(await api.createTask({ title: "Call back", dealId: id })).toEqual({ kind: "ok", value: task });
    expect((await api.updateTask(id, { completedAt: stamp })).kind).toBe("error");
    expect((await api.listTasks("x")).kind).toBe("error");
    expect((await api.listDeals()).kind).toBe("error");

    const calls = fetchFn.mock.calls;
    expect(calls).toHaveLength(12);
    for (const [, init] of calls) expect(init?.credentials).toBe("same-origin");
    expect(String(calls[0]?.[0])).toContain("/api/records/pipeline-stages");
    expect(String(calls[0]?.[0])).toContain("limit=100");
    expect(String(calls[1]?.[0])).toContain("/api/records/deals");
    expect(String(calls[1]?.[0])).toContain("c1");
    expect(String(calls[2]?.[0])).toContain(`/api/records/deals/${id}`);
    expect(calls[4]?.[1]?.method).toBe("POST");
    expect(JSON.parse(String(calls[4]?.[1]?.body))).toEqual({ name: "Expansion", amount: "1200.50" });
    expect(calls[5]?.[1]?.method).toBe("PATCH");
    expect(String(calls[6]?.[0])).toContain("/api/records/tasks");
    expect(String(calls[7]?.[0])).toContain(`/api/records/tasks/${id}`);
    expect(JSON.parse(String(calls[8]?.[1]?.body))).toEqual({ title: "Call back", dealId: id });
    expect(String(calls[9]?.[0])).toContain(`/api/records/tasks/${id}`);
    expect(calls[9]?.[1]?.method).toBe("PATCH");
    expect(JSON.parse(String(calls[9]?.[1]?.body))).toEqual({ completedAt: stamp });
  });

  it("REC-43 moveDeal patches only the stage and maps failures", async () => {
    const stamp = "2026-12-01T00:00:00.000Z";
    const id = "11111111-1111-4111-8111-111111111111";
    const stageId = "44444444-4444-4444-8444-444444444444";
    const deal = { id, name: "Expansion", stageId, companyId: null, contactId: null, amount: null, createdAt: stamp, updatedAt: stamp };
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify(deal), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "not_found" }), { status: 404 }))
      .mockRejectedValueOnce(new Error("offline"));
    const api = createRecordsApi(fetchFn);

    expect(await api.moveDeal(id, stageId)).toEqual({ kind: "ok", value: deal });
    expect((await api.moveDeal(id, null)).kind).not.toBe("ok");
    expect((await api.moveDeal(id, stageId)).kind).toBe("error");

    const [first] = fetchFn.mock.calls;
    expect(String(first?.[0])).toContain(`/api/records/deals/${id}`);
    expect(first?.[1]?.method).toBe("PATCH");
    expect(JSON.parse(String(first?.[1]?.body))).toEqual({ stageId });
    expect(JSON.parse(String(fetchFn.mock.calls[1]?.[1]?.body))).toEqual({ stageId: null });
  });
});

describe("evidence client", () => {
  it("EVD-58 the client maps statuses to results", async () => {
    const evidence = {
      value: "ana@acme.test",
      quote: "reach me at ana@acme.test",
      model: "m1",
      task: "extract-contact",
      sourceType: "message",
      confidence: 0.9,
      createdAt: "2026-12-01T10:00:00.000Z",
    };
    const id = "11111111-1111-4111-8111-111111111111";
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ value: evidence }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ value: null }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "invalid_request" }), { status: 400 }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "unavailable" }), { status: 503 }))
      .mockRejectedValueOnce(new Error("offline"));
    const api = createEvidenceApi(fetchFn);

    expect(await api.value("contacts", id, "email")).toEqual({ kind: "ok", value: evidence });
    expect(await api.value("contacts", id, "phone")).toEqual({ kind: "ok", value: null });
    for (let i = 0; i < 4; i++) expect((await api.value("companies", id, "name")).kind).toBe("error");

    expect(fetchFn.mock.calls).toHaveLength(6);
    for (const [, init] of fetchFn.mock.calls) expect(init?.credentials).toBe("same-origin");
    const first = new URL(String(fetchFn.mock.calls[0]?.[0]), "http://localhost");
    expect(first.pathname).toBe("/api/evidence/value");
    expect(first.searchParams.get("recordTable")).toBe("contacts");
    expect(first.searchParams.get("recordId")).toBe(id);
    expect(first.searchParams.get("field")).toBe("email");
  });

  it("CAP-91 the evidence client passes a null quote through", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const evidence = {
      value: "ana@acme.test",
      quote: null,
      quoteRemoved: true,
      model: "m1",
      task: "extract-contact",
      sourceType: "message",
      confidence: 0.9,
      createdAt: "2026-12-01T10:00:00.000Z",
    };
    const page = {
      items: [
        {
          id: "a1",
          kind: "ai",
          value: "ana@acme.test",
          sourceType: "message",
          sourceId: "m1",
          quote: null,
          model: "m1",
          task: "extract-contact",
          confidence: 0.9,
          createdAt: "2026-12-01T10:00:00.000Z",
        },
      ],
      next: null,
    };
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ value: evidence }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(page), { status: 200 }));
    const api = createEvidenceApi(fetchFn);

    expect(await api.value("contacts", id, "email")).toEqual({ kind: "ok", value: evidence });
    expect(await api.history("contacts", id, "email")).toEqual({ kind: "ok", value: page });
  });

  it("EVD-34 the client maps 200, 404, 503 and a network failure", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const page = {
      items: [{ id: "h1", kind: "person", value: "Ana", editedBy: null, createdAt: "2026-12-01T10:00:00.000Z" }],
      next: "abc",
    };
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify(page), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "not_found" }), { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "unavailable" }), { status: 503 }))
      .mockRejectedValueOnce(new Error("offline"));
    const api = createEvidenceApi(fetchFn);

    expect(await api.history("contacts", id, "firstName", "cur sor")).toEqual({ kind: "ok", value: page });
    // 404, 503, then the network failure
    for (let i = 0; i < 3; i++) {
      const res = await api.history("companies", id, "name");
      expect(res.kind).toBe("error");
      if (res.kind === "error") expect(res.message.length).toBeGreaterThan(0);
    }
    expect(fetchFn.mock.calls).toHaveLength(4);
    for (const [, init] of fetchFn.mock.calls) expect(init?.credentials).toBe("same-origin");
    const first = new URL(String(fetchFn.mock.calls[0]?.[0]), "http://localhost");
    expect(first.pathname).toBe(`/api/records/contacts/${id}/fields/firstName/history`);
    expect(first.searchParams.get("cursor")).toBe("cur sor");
    const second = new URL(String(fetchFn.mock.calls[1]?.[0]), "http://localhost");
    expect(second.pathname).toBe(`/api/records/companies/${id}/fields/name/history`);
    expect(second.searchParams.has("cursor")).toBe(false);
  });
});

describe("merge suggestions client", () => {
  it("ENT-55 the client maps statuses and a network failure to results", async () => {
    const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status });
    const unavailable = { kind: "error", message: "mycrm is unavailable right now. Please try again shortly." };
    const forbidden = { kind: "error", message: "Your role can't merge contacts." };
    const fetchFn = vi
      .fn<typeof fetch>()
      // list: 200, 403, 503, unparseable 409, network
      .mockResolvedValueOnce(json({ suggestions: [], next: "n1" }, 200))
      .mockResolvedValueOnce(json({ error: "forbidden" }, 403))
      .mockResolvedValueOnce(json({ error: "unavailable" }, 503))
      .mockResolvedValueOnce(new Response("not json", { status: 409 }))
      .mockRejectedValueOnce(new Error("offline"))
      // scan: 200, 403, 503, network
      .mockResolvedValueOnce(json({ created: 2 }, 200))
      .mockResolvedValueOnce(json({ error: "forbidden" }, 403))
      .mockResolvedValueOnce(json({ error: "unavailable" }, 503))
      .mockRejectedValueOnce(new Error("offline"))
      // accept: 200, 404, 409 merge_conflict, 409 already_decided, 403, 503, unparseable 409, network
      .mockResolvedValueOnce(json({ keepId: "k1" }, 200))
      .mockResolvedValueOnce(json({ error: "not_found" }, 404))
      .mockResolvedValueOnce(json({ error: "merge_conflict" }, 409))
      .mockResolvedValueOnce(json({ error: "already_decided" }, 409))
      .mockResolvedValueOnce(json({ error: "forbidden" }, 403))
      .mockResolvedValueOnce(json({ error: "unavailable" }, 503))
      .mockResolvedValueOnce(new Response("not json", { status: 409 }))
      .mockRejectedValueOnce(new Error("offline"))
      // reject: 204, 404, 409 already_decided, 403, 503, network
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(json({ error: "not_found" }, 404))
      .mockResolvedValueOnce(json({ error: "already_decided" }, 409))
      .mockResolvedValueOnce(json({ error: "forbidden" }, 403))
      .mockResolvedValueOnce(json({ error: "unavailable" }, 503))
      .mockRejectedValueOnce(new Error("offline"));
    const api = createMergeSuggestionsApi(fetchFn);
    const failed = expect.objectContaining({ kind: "error", message: expect.any(String) });

    expect(await api.list()).toEqual({ kind: "ok", value: { suggestions: [], next: "n1" } });
    expect(await api.list("c 1")).toEqual(forbidden);
    expect(await api.list()).toEqual(unavailable);
    expect(await api.list()).toEqual(failed);
    expect(await api.list()).toEqual(failed);

    expect(await api.scan()).toEqual({ kind: "ok", value: { created: 2 } });
    expect(await api.scan()).toEqual(forbidden);
    expect(await api.scan()).toEqual(unavailable);
    expect(await api.scan()).toEqual(failed);

    expect(await api.accept("s1")).toEqual({ kind: "ok", value: { keepId: "k1" } });
    expect(await api.accept("s1")).toEqual({ kind: "gone" });
    expect(await api.accept("s1")).toEqual({ kind: "conflict" });
    expect(await api.accept("s1")).toEqual({ kind: "gone" });
    expect(await api.accept("s1")).toEqual(forbidden);
    expect(await api.accept("s1")).toEqual(unavailable);
    expect(await api.accept("s1")).toEqual(failed);
    expect(await api.accept("s1")).toEqual(failed);

    expect(await api.reject("s2")).toEqual({ kind: "ok", value: null });
    expect(await api.reject("s2")).toEqual({ kind: "gone" });
    expect(await api.reject("s2")).toEqual({ kind: "gone" });
    expect(await api.reject("s2")).toEqual(forbidden);
    expect(await api.reject("s2")).toEqual(unavailable);
    expect(await api.reject("s2")).toEqual(failed);

    const call = (i: number) => ({ url: new URL(String(fetchFn.mock.calls[i]?.[0]), "http://localhost"), method: fetchFn.mock.calls[i]?.[1]?.method ?? "GET" });
    expect(call(0).url.pathname).toBe("/api/merge-suggestions");
    expect(call(0).url.searchParams.has("cursor")).toBe(false);
    expect(call(1).url.searchParams.get("cursor")).toBe("c 1");
    expect(call(5).url.pathname).toBe("/api/merge-suggestions/scan");
    expect(call(5).method).toBe("POST");
    expect(call(9).url.pathname).toBe("/api/merge-suggestions/s1/accept");
    expect(call(9).method).toBe("POST");
    expect(call(17).url.pathname).toBe("/api/merge-suggestions/s2/reject");
    expect(call(17).method).toBe("POST");
  });
});

describe("createFactsApi", () => {
  it("MEM-23 client sends asOf and cursor and maps failures", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const page = { items: [], next: null };
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify(page), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "unavailable" }), { status: 503 }))
      .mockRejectedValueOnce(new Error("offline"));
    const api = createFactsApi(fetchFn);

    expect(await api.list("contacts", id, { asOf: "2026-02-01T23:59:59.999Z", cursor: "c 1" })).toEqual({ kind: "ok", value: page });
    expect((await api.list("companies", id)).kind).toBe("error");
    expect((await api.list("companies", id)).kind).toBe("error");

    const first = new URL(String(fetchFn.mock.calls[0]?.[0]), "http://localhost");
    expect(first.pathname).toBe(`/api/records/contacts/${id}/facts`);
    expect(first.searchParams.get("asOf")).toBe("2026-02-01T23:59:59.999Z");
    expect(first.searchParams.get("cursor")).toBe("c 1");
    expect(fetchFn.mock.calls[0]?.[1]?.credentials).toBe("same-origin");
  });
});

describe("autonomy client", () => {
  it("DEC-10 the client maps answers and fails safe", async () => {
    const classes = ["read", "internal_write", "record_create", "merge", "stage_move", "external_send", "delete", "settings"];
    const eight = classes.map((actionClass) => ({ actionClass, level: "suggest", source: "default" }));
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(json(200, { settings: eight }))
      .mockResolvedValueOnce(json(503, { error: "unavailable" }))
      .mockResolvedValueOnce(json(200, { other: true }))
      .mockRejectedValueOnce(new TypeError("network"))
      .mockResolvedValueOnce(json(200, { actionClass: "merge", level: "off", source: "set" }))
      .mockResolvedValueOnce(json(400, { error: "exceeds_plan" }))
      .mockResolvedValueOnce(json(403, { error: "forbidden" }))
      .mockResolvedValueOnce(json(503, { error: "unavailable" }));
    const client = createAutonomyApi(fetchFn as unknown as typeof fetch);

    expect(await client.list()).toEqual({ kind: "ok", settings: eight });
    expect((await client.list()).kind).toBe("error");
    expect((await client.list()).kind).toBe("error");
    expect((await client.list()).kind).toBe("error");
    expect(String(fetchFn.mock.calls[0]?.[0])).toBe("/api/settings/autonomy");

    expect(await client.update("merge", "off")).toEqual({
      kind: "ok",
      setting: { actionClass: "merge", level: "off", source: "set" },
    });
    expect(await client.update("merge", "suggest")).toEqual({ kind: "error", reason: "exceeds_plan" });
    expect(await client.update("merge", "do_silently")).toEqual({ kind: "error", reason: "forbidden" });
    expect(await client.update("merge", "do_and_tell")).toEqual({ kind: "error", reason: "failed" });

    const put = fetchFn.mock.calls[4] as [string, RequestInit];
    expect(put[0]).toBe("/api/settings/autonomy");
    expect(put[1].method).toBe("PUT");
    expect(JSON.parse(String(put[1].body))).toEqual({ actionClass: "merge", level: "off" });
    expect(JSON.parse(String((fetchFn.mock.calls[7] as [string, RequestInit])[1].body))).toEqual({
      actionClass: "merge",
      level: "do_and_tell",
    });
  });

  it("DEC-10 a 200 with a malformed body is a failure", async () => {
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(json(200, { settings: [{ actionClass: "merge" }] }))
      .mockResolvedValueOnce(json(200, { settings: [null] }))
      .mockResolvedValueOnce(json(200, { ok: true }))
      .mockResolvedValueOnce(json(200, { actionClass: "merge", level: "loud", source: "set" }))
      .mockResolvedValueOnce(new Response("not json", { status: 200 }));
    const client = createAutonomyApi(fetchFn as unknown as typeof fetch);

    expect(await client.list()).toEqual({ kind: "error" });
    expect(await client.list()).toEqual({ kind: "error" });
    expect(await client.update("merge", "off")).toEqual({ kind: "error", reason: "failed" });
    expect(await client.update("merge", "off")).toEqual({ kind: "error", reason: "failed" });
    expect(await client.update("merge", "off")).toEqual({ kind: "error", reason: "failed" });
  });
});
