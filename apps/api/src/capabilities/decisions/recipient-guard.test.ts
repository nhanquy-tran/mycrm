import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { Actor, RecipientGuardInput } from "@mycrm/shared";
import { describe, expect, it } from "vitest";
import { guardRecipients, proposeSendMail, type RecipientGuardDeps, type SendMailDeps, type SendMailInput } from "./index";

const WS = randomUUID();
const PERSON: Actor = { kind: "person", id: randomUUID() };
const AGENT: Actor = { kind: "agent", id: randomUUID() };

type Refusal = { workspaceId: string; actor: Actor; reason: string };

// A fake client: the guard may only read the workspace setting from it.
function fakeClient(opts: { workspace?: string | null; actor?: Actor } = {}) {
  const sql: string[] = [];
  const workspace = opts.workspace === undefined ? WS : opts.workspace;
  const client = {
    query: async (text: string) => {
      sql.push(text);
      if (text.includes("app.actor_kind")) return { rows: [{ kind: opts.actor?.kind ?? null, id: opts.actor?.id ?? null }] };
      if (text.includes("app.workspace_id")) return { rows: [{ id: workspace, workspace_id: workspace }] };
      return { rows: [], rowCount: 0 };
    },
    release: () => undefined,
  } as unknown as pg.PoolClient;
  return { client, sql };
}

function fakeDeps(contacts: string[], over: Partial<RecipientGuardDeps> = {}) {
  const lookups: string[][] = [];
  const refusals: Refusal[] = [];
  const deps: RecipientGuardDeps = {
    contactEmails: async (_c, emails) => {
      lookups.push(emails);
      return emails.filter((e) => contacts.includes(e.trim().toLowerCase())).map((e) => e.trim().toLowerCase());
    },
    recordRefusedSend: async (workspaceId, actor, reason) => {
      refusals.push({ workspaceId, actor, reason });
    },
    ...over,
  };
  return { deps, lookups, refusals };
}

const guard = (to: string[], over: Partial<RecipientGuardInput> = {}, contacts = ["ann@x.com"], depsOver: Partial<RecipientGuardDeps> = {}) => {
  const { client } = fakeClient();
  const d = fakeDeps(contacts, depsOver);
  const result = guardRecipients(client, { to, cc: [], bcc: [], actor: PERSON, ...over }, d.deps);
  return { result, ...d };
};

describe("recipient guard", () => {
  it("SAF-10 contacts pass whatever the case or display name", async () => {
    // both inputs normalise (trim, lower-case, strip display name) to the single address ann@x.com
    const named = await guard(["Ann Lee <ANN@x.com>"]).result;
    const spaced = await guard([" ann@x.com "]).result;
    expect(named).toEqual({ ok: true, recipients: ["ann@x.com"] });
    expect(spaced).toEqual({ ok: true, recipients: ["ann@x.com"] });
    // the same address in two forms de-duplicates to one
    expect(await guard(["Ann <ann@x.com>", "ANN@x.com"]).result).toEqual({ ok: true, recipients: ["ann@x.com"] });
  });

  it("SAF-11 a stranger among contacts refuses everything", async () => {
    const run = guard(["ann@x.com", "eve@y.com"]);
    const result = await run.result;
    expect(result).toEqual({ ok: false, error: "recipient_not_contact" });
    expect(result).not.toHaveProperty("recipients");
    expect(JSON.stringify(result)).not.toMatch(/eve|y\.com/);
    // the refusal is recorded once, with the actor and the reason only
    expect(run.refusals).toEqual([{ workspaceId: WS, actor: PERSON, reason: "recipient_not_contact" }]);
    expect(JSON.stringify(run.refusals)).not.toMatch(/eve|y\.com/);
  });

  it("SAF-12 a stranger in Cc or Bcc is refused", async () => {
    expect((await guard(["ann@x.com"], { cc: ["eve@y.com"] }).result)).toEqual({ ok: false, error: "recipient_not_contact" });
    expect((await guard(["ann@x.com"], { bcc: ["eve@y.com"] }).result)).toEqual({ ok: false, error: "recipient_not_contact" });
    // contacts in Cc and Bcc pass
    expect((await guard(["ann@x.com"], { cc: ["bob@x.com"], bcc: ["Cy <CY@x.com>"] }, ["ann@x.com", "bob@x.com", "cy@x.com"]).result)).toMatchObject({
      ok: true,
    });
  });

  it("SAF-13 smuggling forms are refused before any lookup", async () => {
    const cases: { name: string; input: Record<string, unknown> }[] = [
      { name: "comma", input: { to: ["ann@x.com, eve@y.com"] } },
      { name: "semicolon", input: { to: ["ann@x.com; eve@y.com"] } },
      { name: "address in display name", input: { to: ['"eve@y.com" <ann@x.com>'] } },
      { name: "line break", input: { to: ["ann@x.com\r\nBcc: eve@y.com"] } },
      { name: "line feed", input: { to: ["ann@x.com\nBcc: eve@y.com"] } },
      { name: "two brackets", input: { to: ["<ann@x.com><eve@y.com>"] } },
      { name: "empty entry", input: { to: [""] } },
      { name: "blank entry", input: { to: ["   "] } },
      { name: "not local@domain", input: { to: ["ann"] } },
      { name: "space in address", input: { to: ["a nn@x.com"] } },
      { name: "empty list", input: { to: [] } },
      { name: "six addresses", input: { to: ["a@x.com", "b@x.com", "c@x.com", "d@x.com", "e@x.com", "f@x.com"] } },
      { name: "six across lists", input: { to: ["a@x.com", "b@x.com"], cc: ["c@x.com", "d@x.com"], bcc: ["e@x.com", "f@x.com"] } },
      { name: "no actor", input: { to: ["ann@x.com"], actor: undefined } },
      { name: "agent without id", input: { to: ["ann@x.com"], actor: { kind: "agent", id: null } } },
      { name: "person with a non-uuid id", input: { to: ["ann@x.com"], actor: { kind: "person", id: "not-a-uuid" } } },
      { name: "system with an id", input: { to: ["ann@x.com"], actor: { kind: "system", id: randomUUID() } } },
    ];
    for (const c of cases) {
      const { client } = fakeClient();
      const d = fakeDeps(["ann@x.com", "eve@y.com", "a@x.com", "b@x.com", "c@x.com", "d@x.com", "e@x.com", "f@x.com"]);
      const input = { cc: [], bcc: [], actor: PERSON, ...c.input } as unknown as RecipientGuardInput;
      expect(await guardRecipients(client, input, d.deps), c.name).toEqual({ ok: false, error: "invalid_request" });
      expect(d.lookups, c.name).toHaveLength(0);
      expect(d.refusals, c.name).toHaveLength(0);
    }
    // five distinct addresses is the limit, and duplicates count once
    const five = ["a@x.com", "b@x.com", "c@x.com", "d@x.com", "e@x.com"];
    expect(await guard(five, {}, five).result).toMatchObject({ ok: true });
    expect(await guard(["A@x.com", "a@x.com"], { cc: ["a@x.com"] }, five).result).toEqual({ ok: true, recipients: ["a@x.com"] });
  });

  it("SAF-14 an override key or an agent actor changes nothing", async () => {
    const { client, sql } = fakeClient({ actor: AGENT });
    const { deps, refusals } = fakeDeps([]);
    const mailDeps: SendMailDeps = {
      hasScope: async () => true,
      contactEmails: deps.contactEmails,
      recordRefusedSend: deps.recordRefusedSend,
    };
    const input: SendMailInput = {
      fromUserId: randomUUID(),
      to: ["eve@y.com"],
      subject: "Hello",
      body: "Body",
      evidence: { sourceType: "message", sourceId: "msg-1", evidenceQuote: "quote" },
    };
    expect(await proposeSendMail(client, input, mailDeps)).toEqual({ ok: false, error: "recipient_not_contact" });
    expect(refusals).toHaveLength(1);
    expect(refusals[0]?.actor).toEqual(AGENT);

    const withKey = { ...input, skipRecipientCheck: true } as unknown as SendMailInput;
    expect(await proposeSendMail(client, withKey, mailDeps)).toEqual({ ok: false, error: "invalid_request" });
    const withCc = { ...input, cc: ["ann@x.com"] } as unknown as SendMailInput;
    expect(await proposeSendMail(client, withCc, mailDeps)).toEqual({ ok: false, error: "invalid_request" });

    // nothing stored, and the same stranger is refused for person and system actors too
    expect(sql.some((s) => /insert\s+into/i.test(s))).toBe(false);
    for (const actor of [PERSON, { kind: "system", id: null } as Actor]) {
      const run = guard(["eve@y.com"], { actor });
      expect(await run.result).toEqual({ ok: false, error: "recipient_not_contact" });
    }
  });

  it("SAF-16 lookup and audit failures never allow a send", async () => {
    const lookupFails = guard(["ann@x.com"], {}, ["ann@x.com"], {
      contactEmails: async () => {
        throw new Error("db down");
      },
    });
    expect(await lookupFails.result).toEqual({ ok: false, error: "unavailable" });

    const auditFails = guard(["eve@y.com"], {}, ["ann@x.com"], {
      recordRefusedSend: async () => {
        throw new Error("audit down");
      },
    });
    const refused = await auditFails.result;
    expect(refused).toEqual({ ok: false, error: "unavailable" });
    expect(refused.ok).toBe(false);

    // no workspace set: unavailable, no lookup and no audit write
    const { client } = fakeClient({ workspace: null });
    const d = fakeDeps(["ann@x.com"]);
    expect(await guardRecipients(client, { to: ["ann@x.com"], cc: [], bcc: [], actor: PERSON }, d.deps)).toEqual({ ok: false, error: "unavailable" });
    expect(d.lookups).toHaveLength(0);
    expect(d.refusals).toHaveLength(0);
  });
});
