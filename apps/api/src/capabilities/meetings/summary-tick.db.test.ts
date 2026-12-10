import { describe, expect, it } from "vitest";
import { runSummariseTick } from "./index";
import { callsFor, enabled, GOOD, makeAi, makeProvider, useSummaryDb } from "./summary.kit.test";

describe.skipIf(!enabled)("summary tick (database)", () => {
  const kit = useSummaryDb();

  // other files' transcripts may be swept too, so calls are counted per transcript
  const tick = (provider: ReturnType<typeof makeProvider>) => runSummariseTick({ pool: kit.pool(), ai: makeAi(provider), report: () => undefined });

  it("MTG-30 held, new and stale-claimed transcripts are run, others left alone", async () => {
    const ws = await kit.newWorkspace(); // no mailbox or connection
    const held = await kit.seed(ws);
    const tooLong = await kit.seed(ws);
    const done = await kit.seed(ws);
    const fresh = await kit.seed(ws);
    const stale = await kit.seed(ws);
    const brandNew = await kit.seed(ws);
    const old = [{ text: "Old point", cites: [0] }];
    await kit.seedSummary(ws, held, { status: "held", attempts: 1, reason: "provider_error" });
    await kit.seedSummary(ws, tooLong, { status: "held", attempts: 1, reason: "too_long" });
    await kit.seedSummary(ws, done, { status: "done", points: old });
    await kit.seedSummary(ws, fresh, { status: "claimed", ageMinutes: 1 });
    await kit.seedSummary(ws, stale, { status: "claimed", ageMinutes: 11 });
    const before = { tooLong: await kit.summary(tooLong), done: await kit.summary(done), fresh: await kit.summary(fresh) };
    const provider = makeProvider(() => GOOD);

    await tick(provider);

    for (const id of [held, stale, brandNew]) expect(await kit.summary(id), id).toMatchObject({ status: "done", attempts: 0 });
    expect(await kit.summary(tooLong)).toEqual(before.tooLong);
    expect(await kit.summary(done)).toEqual(before.done);
    expect(await kit.summary(fresh)).toEqual(before.fresh);
    expect(before.done).toMatchObject({ status: "done", points: old });
    expect([held, tooLong, done, fresh, stale, brandNew].map((id) => callsFor(provider, id))).toEqual([1, 0, 0, 0, 1, 1]);
  });

  it("MTG-30 two ticks at once call the provider once per transcript", async () => {
    const ws = await kit.newWorkspace();
    const id = await kit.seed(ws);
    const provider = makeProvider(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return GOOD;
    });

    await Promise.all([tick(provider), tick(provider)]);

    expect(callsFor(provider, id)).toBe(1);
    expect(await kit.owner("select status from transcript_summaries where transcript_id = $1", [id])).toEqual([{ status: "done" }]);
  });

  it("MTG-30 retries stop at 3 attempts until a person re-summarises", async () => {
    const ws = await kit.newWorkspace();
    const member = await kit.newMember(ws);
    const id = await kit.seed(ws);
    let failing = true;
    const provider = makeProvider((_n, req) => (failing && req.user.includes(id) ? new Error("provider down") : GOOD));

    const seen: { calls: number; row: unknown }[] = [];
    for (let i = 0; i < 4; i++) {
      await tick(provider);
      const row = await kit.summary(id);
      seen.push({ calls: callsFor(provider, id), row });
    }

    expect(seen.map((s) => s.calls)).toEqual([1, 2, 3, 3]);
    expect(seen.map((s) => s.row)).toMatchObject([
      { status: "held", reason_code: "provider_error", attempts: 1 },
      { status: "held", reason_code: "provider_error", attempts: 2 },
      { status: "held", reason_code: "provider_error", attempts: 3 },
      { status: "held", reason_code: "provider_error", attempts: 3 },
    ]);
    // the fourth tick changed nothing
    expect(seen[3]?.row).toEqual(seen[2]?.row);

    failing = false;
    const res = await kit.app({ ai: makeAi(provider) }).request(`/transcripts/${id}/summary`, { method: "POST", headers: { cookie: member.cookie } });
    expect(res.status).toBe(200);
    expect(await kit.summary(id)).toMatchObject({ status: "done", attempts: 0 });
    expect(callsFor(provider, id)).toBe(4);
  });
});
