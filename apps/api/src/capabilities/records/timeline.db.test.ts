import { randomUUID } from "node:crypto";
import { databaseEnabled, useDatabase } from "@mycrm/db/testing";
import { describe, expect, it } from "vitest";
import type { TimelineEntryView } from "@mycrm/shared";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";


const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

type Timeline = { entries: TimelineEntryView[]; next: string | null };
type Change = Extract<TimelineEntryView, { kind: "change" }>;
type Mail = Extract<TimelineEntryView, { kind: "mail" }>;
type Note = Extract<TimelineEntryView, { kind: "note" }>;

describe.skipIf(!databaseEnabled)("record timeline (database)", () => {
  const db = useDatabase({ workspaceName: "Timeline" });
  const { pool } = db;

  const appOn = () => createApp({ dbReady: async () => true, workspaces: { pool, session } });

  const addUser = async (ws: string, role: "member" | "viewer") => {
    const user = await db.addMember(ws, role);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, session));
    return { user, cookie: made.cookie.split(";")[0] ?? "" };
  };

  const newWorkspace = async () => {
    const ws = await db.newWorkspace();
    return { ws, member: await addUser(ws, "member"), viewer: await addUser(ws, "viewer") };
  };

  const get = (cookie: string, path: string) => appOn().request(path, { headers: { cookie } });
  const timeline = async (cookie: string, kind: "contacts" | "companies" | "deals", id: string): Promise<Timeline> => {
    const res = await get(cookie, `/records/${kind}/${id}/timeline`);
    expect(res.status).toBe(200);
    return (await res.json()) as Timeline;
  };

  const seedContact = (ws: string, firstName: string, email: string | null, companyId: string | null = null) =>
    db.seedContact(ws, { first_name: firstName, email, company_id: companyId });
  const seedCompany = (ws: string, name: string) => db.seedCompany(ws, { name });
  const seedDeal = (ws: string, name: string, contactId: string) => db.seedDeal(ws, { name, contact_id: contactId });
  // hoursAhead puts the item in the future so its time is distinct from the audit events written now
  const seedMail = async (
    ws: string,
    sender: string,
    opts: { status?: "released" | "held"; subject?: string | null; snippet?: string | null; hoursAhead?: number } = {},
  ) => {
    const released = (opts.status ?? "released") === "released";
    return String(
      (
        await pool.query(
          `insert into capture_items (workspace_id, source_id, sender, subject, snippet, status, kind, received_at, released_at)
           values ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(hours => $8::int), $9)
           returning id`,
          [
            ws,
            randomUUID(),
            sender,
            opts.subject === undefined ? "Subject" : opts.subject,
            opts.snippet === undefined ? "Snippet" : opts.snippet,
            released ? "released" : "held",
            released ? "business" : null,
            opts.hoursAhead ?? 1,
            released ? new Date() : null,
          ],
        )
      ).rows[0].id,
    );
  };
  const seedNote = async (ws: string, link: { contact?: string; company?: string; deal?: string }, body: string, hoursAhead = 2) =>
    String(
      (
        await pool.query(
          `insert into notes (workspace_id, body, contact_id, company_id, deal_id, created_at)
           values ($1, $2, $3, $4, $5, now() + make_interval(hours => $6::int)) returning id`,
          [ws, body, link.contact ?? null, link.company ?? null, link.deal ?? null, hoursAhead],
        )
      ).rows[0].id,
    );

  const mails = (t: Timeline) => t.entries.filter((e): e is Mail => e.kind === "mail");
  const notes = (t: Timeline) => t.entries.filter((e): e is Note => e.kind === "note");
  const changes = (t: Timeline) => t.entries.filter((e): e is Change => e.kind === "change");

  it("REC-60 a contact timeline merges mail, notes and changes newest first", async () => {
    const { ws, member } = await newWorkspace();
    const contact = await seedContact(ws, "Ann", "ann@acme.test");
    const patch = await appOn().request(`/records/contacts/${contact}`, {
      method: "PATCH",
      headers: { cookie: member.cookie, "content-type": "application/json" },
      body: JSON.stringify({ title: "Buyer" }),
    });
    expect(patch.status).toBe(200);
    await seedMail(ws, "ann@acme.test", { hoursAhead: 1 });
    await seedNote(ws, { contact }, "Called Ann", 2);

    const body = await timeline(member.cookie, "contacts", contact);
    // note (+2h), mail (+1h), then the update and the create written now
    expect(body.entries.map((e) => e.kind)).toEqual(["note", "mail", "change", "change"]);
    expect(changes(body).map((e) => e.operation)).toEqual(["update", "insert"]);
    expect(body.next).toBeNull();
    const times = body.entries.map((e) => e.at);
    expect([...times].sort().reverse()).toEqual(times);
  }, 30_000);

  it("REC-60 company and deal timelines use their contacts' mail and their own notes", async () => {
    const { ws, member } = await newWorkspace();
    const company = await seedCompany(ws, "Acme");
    const ann = await seedContact(ws, "Ann", "ann@acme.test", company);
    const bob = await seedContact(ws, "Bob", "bob@acme.test", company);
    expect(bob).not.toBe(ann);
    await seedMail(ws, "ann@acme.test", { subject: "From Ann" });
    await seedMail(ws, "bob@acme.test", { subject: "From Bob" });
    const deal = await seedDeal(ws, "Big deal", ann);
    await seedNote(ws, { company }, "Company note");
    await seedNote(ws, { deal }, "Deal note");

    const companyTimeline = await timeline(member.cookie, "companies", company);
    expect(mails(companyTimeline).map((e) => e.subject).sort()).toEqual(["From Ann", "From Bob"]);
    expect(notes(companyTimeline).map((e) => e.body)).toEqual(["Company note"]);

    const dealTimeline = await timeline(member.cookie, "deals", deal);
    expect(mails(dealTimeline).map((e) => e.subject)).toEqual(["From Ann"]);
    expect(notes(dealTimeline).map((e) => e.body)).toEqual(["Deal note"]);
  }, 30_000);

  it("REC-61 held mail and other senders are left out", async () => {
    const { ws, member } = await newWorkspace();
    const contact = await seedContact(ws, "Ann", "Ann@Acme.test");
    await seedMail(ws, "ann@acme.test", { subject: "released from Ann" });
    await seedMail(ws, "ann@acme.test", { status: "held", subject: "held from Ann" });
    await seedMail(ws, "bob@acme.test", { subject: "released from Bob" });

    const body = await timeline(member.cookie, "contacts", contact);
    expect(mails(body).map((e) => e.subject)).toEqual(["released from Ann"]);
  }, 30_000);

  it("REC-61 a sender stored with a display name still matches", async () => {
    const { ws, member } = await newWorkspace();
    const contact = await seedContact(ws, "Ann", "ann@acme.test");
    await seedMail(ws, "Ann Lee <Ann@Acme.test>", { subject: "display name", hoursAhead: 2 });
    await seedMail(ws, " ann@acme.test ", { subject: "padded", hoursAhead: 1 });
    await seedMail(ws, "Ann <ann@other.test>", { subject: "other domain" });

    const body = await timeline(member.cookie, "contacts", contact);
    expect(mails(body).map((e) => e.subject)).toEqual(["display name", "padded"]);
  }, 30_000);

  it("REC-62 a change entry names columns and actor only", async () => {
    const { ws, member, viewer } = await newWorkspace();
    const contact = await seedContact(ws, "Ann", null);
    const patch = await appOn().request(`/records/contacts/${contact}`, {
      method: "PATCH",
      headers: { cookie: member.cookie, "content-type": "application/json" },
      body: JSON.stringify({ title: "Chief Wizard" }),
    });
    expect(patch.status).toBe(200);

    const body = await timeline(viewer.cookie, "contacts", contact);
    const newest = changes(body)[0];
    expect(newest?.operation).toBe("update");
    expect(newest?.changedColumns).toContain("title");
    expect(newest?.actorKind).toBe("person");
    expect(newest?.actorId).toBe(member.user);
    expect(JSON.stringify(newest)).not.toContain("Chief Wizard");
  }, 30_000);

  it("REC-63 null mail fields and a contact without email still answer 200", async () => {
    const { ws, member } = await newWorkspace();
    const withMail = await seedContact(ws, "Ann", "ann@acme.test");
    const noEmail = await seedContact(ws, "Cy", null);
    await seedMail(ws, "ann@acme.test", { subject: null, snippet: null });

    const first = await timeline(member.cookie, "contacts", withMail);
    const [entry] = mails(first);
    expect(mails(first)).toHaveLength(1);
    expect(entry?.subject).toBeNull();
    expect(entry?.snippet).toBeNull();

    const second = await timeline(member.cookie, "contacts", noEmail);
    expect(second.entries.map((e) => e.kind)).toEqual(["change"]);
    expect(changes(second)[0]?.operation).toBe("insert");
  }, 30_000);

  it("REC-65 other workspaces' records and data are invisible", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const contactB = await seedContact(b.ws, "Ann", "shared@acme.test");
    const mailB = await seedMail(b.ws, "shared@acme.test");
    const noteB = await seedNote(b.ws, { contact: contactB }, "B only note");
    const contactA = await seedContact(a.ws, "Ann", "shared@acme.test");

    expect((await get(a.member.cookie, `/records/contacts/${contactB}/timeline`)).status).toBe(404);
    expect((await get(a.member.cookie, "/records/contacts/nope/timeline")).status).toBe(404);

    const own = await timeline(a.member.cookie, "contacts", contactA);
    expect(mails(own)).toHaveLength(0);
    expect(notes(own)).toHaveLength(0);
    expect(changes(own).map((e) => e.operation)).toEqual(["insert"]);
    const json = JSON.stringify(own);
    expect(json).not.toContain(mailB);
    expect(json).not.toContain(noteB);
    expect(json).not.toContain("B only note");
  }, 30_000);
});
