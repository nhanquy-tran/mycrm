import { describe, expect, it } from "vitest";
import { extractTranscriptFacts } from "./index";
import { enabled, makeAi, makeProvider } from "./extract-kit.test";
import { BUDGET, reply, SEGS, useTranscriptDb } from "./transcript-kit.test";

describe.skipIf(!enabled)("memory after transcript delete (database)", () => {
  const kit = useTranscriptDb();

  it("MTG-48 deleting the transcript removes every quote copy", async () => {
    const ws = await kit.newWorkspace();
    const member = await kit.member(ws);
    await kit.autonomy(ws, "suggest");
    const { id, contacts } = await kit.setup(ws);
    const contactId = contacts[0] ?? "";
    await kit.owner("update transcripts set uploaded_by = $1 where id = $2", [member.user, id]);
    const ai = makeAi(makeProvider(() => reply(BUDGET)));
    const app = kit.app();
    const extract = () => extractTranscriptFacts(kit.pool(), ai, { workspaceId: ws, transcriptId: id, userId: member.user });

    // one approved proposal with its fact and evidence, one rejected proposal
    const first = await extract();
    if (first.status !== "done" || !first.proposalId) throw new Error("expected a proposal");
    expect((await kit.decide(app, member, first.proposalId, "approve")).status).toBe(200);
    const second = await extract();
    if (second.status !== "done" || !second.proposalId) throw new Error("expected a second proposal");
    expect((await kit.decide(app, member, second.proposalId, "reject")).status).toBe(200);
    expect(await kit.count("field_values", ws, "source_type = 'transcript'")).toBe(1);
    expect((await kit.activeFacts(ws, contactId)).map((f) => f.object)).toEqual(["40k"]);

    const deleted = await app.request(`/transcripts/${id}`, { method: "DELETE", headers: { cookie: member.cookie } });
    expect(deleted.status).toBe(204);

    expect(await kit.count("field_values", ws, "source_type = 'transcript'")).toBe(0);
    const proposals = await kit.proposals(ws);
    expect(proposals).toHaveLength(2);
    for (const p of proposals) expect(p).toMatchObject({ evidence_quote: null });
    for (const p of proposals) expect(p.quote_removed_at).not.toBeNull();

    // the fact keeps its value and has no quote
    const res = await app.request(`/records/contacts/${contactId}/facts`, { headers: { cookie: member.cookie } });
    expect(res.status).toBe(200);
    const page = (await res.json()) as { items: { object: string; quote?: string | null }[] };
    const fact = page.items.find((f) => f.object === "40k");
    expect(fact).toBeDefined();
    expect(fact?.quote ?? null).toBeNull();

    // no row of these tables holds any segment text
    for (const table of ["facts", "field_values", "proposals"]) {
      for (const needle of ["budget is 40k", SEGS[3]?.text ?? ""]) {
        const hits = await kit.rows(`select count(*)::int as n from ${table} t where t.workspace_id = $1 and to_jsonb(t)::text like '%' || $2 || '%'`, [ws, needle]);
        expect(hits).toEqual([{ n: 0 }]);
      }
    }
  });
});
