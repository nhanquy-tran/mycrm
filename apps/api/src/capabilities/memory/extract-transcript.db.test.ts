import { describe, expect, it } from "vitest";
import { extractTranscriptFacts } from "./index";
import { enabled, makeAi, makeProvider } from "./extract.kit.test";
import { BUDGET, reply, SEGS, tfact, useTranscriptDb } from "./transcript.kit.test";

describe.skipIf(!enabled)("memory transcript proposal (database)", () => {
  const kit = useTranscriptDb();

  it("MTG-43 the stored payload has no segment text", async () => {
    const ws = await kit.newWorkspace();
    const member = await kit.member(ws);
    await kit.autonomy(ws, "suggest");
    const { id, contacts } = await kit.setup(ws);
    const created = (await kit.owner("select created_at from transcripts where id = $1", [id]))[0]?.created_at as Date;

    const result = await extractTranscriptFacts(kit.pool(), makeAi(makeProvider(() => reply(BUDGET))), { workspaceId: ws, transcriptId: id, userId: member.user });

    expect(result.status).toBe("done");
    const proposals = await kit.proposals(ws);
    expect(proposals).toHaveLength(1);
    const p = proposals[0] ?? {};
    expect(result).toEqual({ status: "done", proposalId: p.id, written: 0 });
    expect(p).toMatchObject({ status: "pending", source_type: "transcript", source_id: id, dedupe_key: `memory.transcript:${id}:first` });

    const text = String(p.payload_text);
    expect(text).not.toContain("budget is 40k");
    for (const s of SEGS) expect(text).not.toContain(s.text);
    const payload = p.payload as { kind: string; transcriptId: string; validFrom: string; model: string; facts: Record<string, unknown>[] };
    expect(payload).toMatchObject({ kind: "memory.transcript_facts", transcriptId: id, model: "fake-small" });
    expect(new Date(payload.validFrom).getTime()).toBe(created.getTime()); // validFrom is the transcript's created_at
    // segment 3 starts at 120.2 s, so the minute is 120; "As I said, our " is 15 characters and "budget is 40k" is 13
    expect(payload.facts).toEqual([
      { contactId: contacts[0], predicate: "budget", object: "40k", confidence: 0.9, position: 3, startSeconds: 120, quoteStart: 15, quoteLength: 13 },
    ]);

    // evidence_quote is the one column that holds the quote: the segment text at the stored place
    expect(p.evidence_quote).toBe((SEGS[3]?.text ?? "").slice(15, 28));
    expect(p.evidence_quote).toBe("budget is 40k");
    const rest = await kit.rows("select (to_jsonb(p) - 'evidence_quote')::text as rest from proposals p where id = $1", [p.id]);
    expect(String(rest[0]?.rest)).not.toContain("budget is 40k");
    expect(await kit.count("facts", ws)).toBe(0);
    expect(await kit.count("field_values", ws)).toBe(0);

    // the model's casing is not kept: the proposal shows the segment's own text
    const other = await kit.setup(ws);
    await extractTranscriptFacts(kit.pool(), makeAi(makeProvider(() => reply(tfact(0, "budget", "40k", 3, "BUDGET IS 40K")))), {
      workspaceId: ws,
      transcriptId: other.id,
      userId: member.user,
    });
    const second = (await kit.proposals(ws)).find((r) => r.source_id === other.id);
    expect(second?.evidence_quote).toBe("budget is 40k");
    expect(String(second?.payload_text)).not.toMatch(/budget is 40k/i);
  });
});
