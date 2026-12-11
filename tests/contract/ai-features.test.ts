import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createAskApi, createMeetingsApi, createRecordsApi } from "../../apps/web/src/api";
import { enabled, useContract } from "./kit";

const VTT = [
  "WEBVTT",
  "",
  "00:00:01.000 --> 00:00:04.000",
  "<v Ana>The budget is 5000 EUR for the pilot",
  "",
  "00:00:05.000 --> 00:00:08.000",
  "<v Ben>Great, we start in January",
  "",
].join("\n");

describe.skipIf(!enabled)("contract: ask", () => {
  const kit = useContract();

  it("ASK-10 ask.ask returns the answer with its cited records", async () => {
    const ws = await kit.newWorkspace();
    const m = await kit.as(ws, "member");
    const co = await createRecordsApi(m.fetch).createCompany({ name: "Acme Contract" });
    if (co.kind !== "ok") throw new Error("company failed");
    expect(await createAskApi(m.fetch).ask("What do we know about Acme Contract?")).toEqual({
      kind: "answered",
      answer: "Acme Contract is a customer.",
      citations: [{ kind: "company", id: co.value.id, title: "Acme Contract" }],
    });
  });

  it("ASK-10 ask.ask maps a question without sources to refused", async () => {
    const ws = await kit.newWorkspace();
    const m = await kit.as(ws, "member");
    expect(await createAskApi(m.fetch).ask("Where is zyxwvut?")).toEqual({ kind: "refused", answer: null, citations: [] });
  });

  it("ASK-10 ask.ask maps a blank question's 400 to invalid and no session to signed_out", async () => {
    const ws = await kit.newWorkspace();
    const m = await kit.as(ws, "member");
    expect(await createAskApi(m.fetch).ask("   ")).toEqual({ kind: "invalid" });
    expect(await createAskApi(kit.anonymous().fetch).ask("Anything?")).toEqual({ kind: "signed_out" });
  });
});

describe.skipIf(!enabled)("contract: meetings", () => {
  const kit = useContract();

  const uploaded = async () => {
    const ws = await kit.newWorkspace();
    const m = await kit.as(ws, "member");
    const api = createMeetingsApi(m.fetch);
    const r = await api.upload(new File([VTT], "Kickoff.vtt", { type: "text/vtt" }));
    if (r.kind !== "ok") throw new Error(JSON.stringify(r));
    return { ws, m, api, transcript: r.value };
  };

  it("MTG-49 meetings.upload stores the transcript and its segments", async () => {
    const { ws, transcript } = await uploaded();
    expect(transcript).toMatchObject({ title: "Kickoff.vtt", format: "vtt", dealId: null });
    expect(await kit.owner("select title from transcripts where id = $1 and workspace_id = $2", [transcript.id, ws])).toEqual([
      { title: "Kickoff.vtt" },
    ]);
    expect(await kit.owner("select speaker from transcript_segments where transcript_id = $1 order by position", [transcript.id])).toEqual([
      { speaker: "Ana" },
      { speaker: "Ben" },
    ]);
  });

  it("MTG-15 meetings.upload maps an unreadable file to invalid with its code", async () => {
    const ws = await kit.newWorkspace();
    const m = await kit.as(ws, "member");
    const r = await createMeetingsApi(m.fetch).upload(new File(["just words"], "notes.txt"));
    expect(r).toMatchObject({ kind: "invalid", code: expect.any(String) });
    expect(await kit.owner("select id from transcripts where workspace_id = $1", [ws])).toEqual([]);
  });

  it("MTG-18 meetings.list returns the workspace's transcripts", async () => {
    const { api, transcript } = await uploaded();
    expect(await api.list()).toEqual({ kind: "ok", value: { items: [transcript], nextCursor: null } });
  });

  it("MTG-18 meetings.get returns the transcript and maps an unknown id to notFound", async () => {
    const { api, transcript } = await uploaded();
    expect(await api.get(transcript.id)).toEqual({ kind: "ok", value: transcript });
    expect(await api.get(randomUUID())).toEqual({ kind: "notFound" });
  });

  it("MTG-18 meetings.segments returns every segment in order", async () => {
    const { api, transcript } = await uploaded();
    const r = await api.segments(transcript.id);
    if (r.kind !== "ok") throw new Error(r.kind);
    expect(r.value.map((s) => [s.speaker, s.start_seconds, s.text])).toEqual([
      ["Ana", 1, "The budget is 5000 EUR for the pilot"],
      ["Ben", 5, "Great, we start in January"],
    ]);
  });

  it("MTG-31 meetings.summarise stores the summary points", async () => {
    const { api, transcript } = await uploaded();
    const r = await api.summarise(transcript.id);
    expect(r).toMatchObject({ kind: "ok", value: { status: "done", points: [{ text: "Budget agreed", cites: [1] }] } });
    expect(await kit.owner("select status from transcript_summaries where transcript_id = $1", [transcript.id])).toEqual([{ status: "done" }]);
  });

  it("MTG-31 meetings.summary maps no summary to notFound, then returns the stored summary", async () => {
    const { api, transcript } = await uploaded();
    expect(await api.summary(transcript.id)).toEqual({ kind: "notFound" });
    await api.summarise(transcript.id);
    expect(await api.summary(transcript.id)).toMatchObject({ kind: "ok", value: { status: "done", points: [{ text: "Budget agreed", cites: [1] }] } });
  });
});
