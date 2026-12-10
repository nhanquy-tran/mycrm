import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { callsFor, enabled, GOOD, makeAi, makeProvider, useSummaryDb, type Member } from "./summary-kit.test";

type Body = Record<string, unknown>;

describe.skipIf(!enabled)("summary routes (database)", () => {
  const kit = useSummaryDb();

  const post = (a: ReturnType<typeof kit.app>, who: Member | null, id: string) =>
    a.request(`/transcripts/${id}/summary`, { method: "POST", headers: who ? { cookie: who.cookie } : {} });
  const get = (a: ReturnType<typeof kit.app>, who: Member | null, id: string) =>
    a.request(`/transcripts/${id}/summary`, { headers: who ? { cookie: who.cookie } : {} });
  const json = async (res: Response) => ({ status: res.status, body: (await res.json()) as Body });

  it("MTG-28 a failed re-summarise keeps the old summary", async () => {
    const ws = await kit.newWorkspace();
    const member = await kit.newMember(ws);
    const id = await kit.seed(ws);
    const old = [{ text: "Old point", cites: [0] }];
    await kit.seedSummary(ws, id, { status: "done", points: old });
    const provider = makeProvider(() => new Error("provider down"));

    const res = await json(await post(kit.app({ ai: makeAi(provider) }), member, id));

    expect(res).toEqual({ status: 503, body: { error: "unavailable" } });
    expect(callsFor(provider, id)).toBe(1);
    expect(await kit.summary(id)).toMatchObject({ status: "done", points: old });
    expect(await kit.owner("select count(*)::int as n from transcript_summaries where transcript_id = $1", [id])).toEqual([{ n: 1 }]);
  });

  it("MTG-31 statuses on both routes", async () => {
    const ws = await kit.newWorkspace();
    const other = await kit.newWorkspace();
    const member = await kit.newMember(ws);
    const viewer = await kit.newMember(ws, "viewer");
    const id = await kit.seed(ws);
    const bare = await kit.seed(ws);
    const foreign = await kit.seed(other);
    const provider = makeProvider(() => GOOD);
    const a = kit.app({ ai: makeAi(provider) });

    expect((await post(a, null, id)).status).toBe(401);
    expect((await get(a, null, id)).status).toBe(401);
    expect(await json(await post(a, viewer, id))).toMatchObject({ status: 403 });

    // a non-uuid id answers before any query: it takes the same connections as a segments route known to refuse early
    const connect = vi.spyOn(kit.pool(), "connect");
    expect((await a.request("/transcripts/abc/segments", { headers: { cookie: member.cookie } })).status).toBe(404);
    const baseline = connect.mock.calls.length;
    connect.mockClear();
    expect(await json(await get(a, member, "not-a-uuid"))).toEqual({ status: 404, body: { error: "not_found" } });
    expect(await json(await post(a, member, "not-a-uuid"))).toEqual({ status: 404, body: { error: "not_found" } });
    expect(connect.mock.calls.length).toBe(baseline * 2);
    connect.mockRestore();

    expect(await json(await post(a, member, foreign))).toEqual({ status: 404, body: { error: "not_found" } });
    expect(await json(await get(a, member, foreign))).toEqual({ status: 404, body: { error: "not_found" } });
    expect(await json(await get(a, member, bare))).toEqual({ status: 404, body: { error: "not_found" } });
    expect(await json(await get(a, member, randomUUID()))).toEqual({ status: 404, body: { error: "not_found" } });
    expect(callsFor(provider, foreign)).toBe(0);
    expect(await kit.owner("select count(*)::int as n from transcript_summaries where workspace_id = any($1)", [[ws, other]])).toEqual([{ n: 0 }]);

    const ran = await json(await post(a, member, id));
    expect(ran).toMatchObject({ status: 200, body: { status: "done", points: [{ text: "Budget agreed", cites: [0] }] } });
    for (const who of [member, viewer]) {
      const read = await json(await get(a, who, id));
      expect(read.status).toBe(200);
      expect(read.body).toMatchObject({ transcriptId: id, status: "done", points: [{ text: "Budget agreed", cites: [0] }] });
      const points = read.body.points as Body[];
      for (const p of points) expect(Object.keys(p).sort()).toEqual(["cites", "text"]);
    }
    expect(await kit.summary(id)).toMatchObject({ status: "done", attempts: 0 });
  });

  it("MTG-31 a held row is rerun and a fresh claim is refused", async () => {
    const ws = await kit.newWorkspace();
    const member = await kit.newMember(ws);
    const held = await kit.seed(ws);
    const claimed = await kit.seed(ws);
    await kit.seedSummary(ws, held, { status: "held", attempts: 3, reason: "provider_error" });
    await kit.seedSummary(ws, claimed, { status: "claimed", attempts: 0, ageMinutes: 1 });
    const provider = makeProvider(() => GOOD);
    const a = kit.app({ ai: makeAi(provider) });

    const rerun = await json(await post(a, member, held));
    expect(rerun).toMatchObject({ status: 200, body: { status: "done" } });
    expect(await kit.summary(held)).toMatchObject({ status: "done", attempts: 0 });
    expect(callsFor(provider, held)).toBe(1);

    expect(await json(await post(a, member, claimed))).toEqual({ status: 409, body: { error: "in_progress" } });
    expect(callsFor(provider, claimed)).toBe(0);
    const read = await json(await get(a, member, claimed));
    expect(read).toMatchObject({ status: 200, body: { status: "claimed" } });
    expect((read.body.points as unknown[] | undefined) ?? []).toEqual([]);
    expect(await kit.summary(claimed)).toMatchObject({ status: "claimed" });
  });
});
