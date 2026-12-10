import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MeResponse, WorkspaceRole } from "@mycrm/shared";
import type { ApiClient } from "./api";
import { Root } from "./Root";

const T1 = "11111111-1111-4111-8111-111111111111";
const T2 = "22222222-2222-4222-8222-222222222222";
const DEAL = "55555555-5555-4555-8555-555555555555";

type Reply = { status: number; body?: unknown };
type Handler = (method: string, url: string, init: RequestInit | undefined) => Reply | undefined;
type Call = { method: string; url: string; init: RequestInit | undefined };

const meAs = (role: WorkspaceRole): MeResponse => ({
  user: { id: "u1", email: "ana@acme.test", displayName: null },
  workspace: { id: "w1", name: "Acme" },
  role,
});

const api = (role: WorkspaceRole): ApiClient => ({
  me: vi.fn(async () => ({ kind: "ok" as const, me: meAs(role) })),
  signOut: vi.fn(async () => true),
  auditEvents: vi.fn(async () => ({ kind: "error" as const })),
});

let calls: Call[] = [];

function serve(handler: Handler) {
  calls = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ method, url, init });
    const reply = handler(method, url, init) ?? { status: 503, body: { error: "unavailable" } };
    return {
      ok: reply.status >= 200 && reply.status < 300,
      status: reply.status,
      json: async () => reply.body ?? {},
    };
  });
}

const seg = (position: number, startSeconds: number, text: string, speaker = "Ana") => ({
  position,
  speaker,
  start_seconds: startSeconds,
  text,
});

const transcript = (id = T1, title = "Kickoff call") => ({
  id,
  title,
  format: "vtt",
  skippedCount: 0,
  calendarEventId: null,
  dealId: null,
  uploadedBy: null,
  createdAt: "2026-12-01T10:00:00.000Z",
  matchedAttendees: [],
});

const summaryBody = (points: { text: string; cites: number[] }[], status = "done") => ({
  transcriptId: T1,
  status,
  reasonCode: null,
  points,
  updatedAt: "2026-12-01T10:05:00.000Z",
});

type DetailOpts = {
  transcript?: Reply;
  segments?: Reply;
  summary?: Reply;
  post?: Reply[];
};

function detail(opts: DetailOpts = {}): Handler {
  const posts = [...(opts.post ?? [])];
  return (method, url) => {
    const path = url.split("?")[0];
    if (path === `/api/transcripts/${T1}/summary`) {
      if (method === "POST") return posts.shift() ?? { status: 503, body: { error: "unavailable" } };
      return opts.summary ?? { status: 404, body: { error: "not_found" } };
    }
    if (path === `/api/transcripts/${T1}/segments`) {
      return opts.segments ?? { status: 200, body: { items: [], nextAfter: null } };
    }
    if (path === `/api/transcripts/${T1}`) return opts.transcript ?? { status: 200, body: transcript() };
    return undefined;
  };
}

const five = [
  seg(0, 0, "Intro words"),
  seg(1, 60, "Budget is fifty thousand", "Ben"),
  seg(2, 120, "Timeline is Q3"),
  seg(3, 200, "Legal review"),
  seg(4, 300, "Sign by June", "Ben"),
];

function open(path: string, role: WorkspaceRole = "member", navigate = vi.fn()) {
  window.history.replaceState(null, "", path);
  render(<Root api={api(role)} navigate={navigate} />);
  return navigate;
}

const segmentOf = (text: string) => screen.getByText(text, { exact: false }).closest(".segment") as HTMLElement;
const cited = () => Array.from(document.querySelectorAll(".segment.cited")) as HTMLElement[];

const scrollSpy = vi.fn();

beforeEach(() => {
  scrollSpy.mockReset();
  Element.prototype.scrollIntoView = scrollSpy;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("MeetingPage", () => {
  it("MTG-49 upload succeeds and opens the meeting", async () => {
    serve((method, url) => {
      if (method === "POST" && url.startsWith("/api/transcripts")) return { status: 201, body: transcript(T2, "notes.vtt") };
      if (url.startsWith("/api/transcripts")) return { status: 200, body: { items: [], nextCursor: null } };
      return undefined;
    });
    const navigate = open(`/meetings?dealId=${DEAL}`);
    const input = (await screen.findByLabelText(/file/i)) as HTMLInputElement;
    const file = new File(["WEBVTT"], "notes.vtt", { type: "text/vtt" });
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: /upload/i }));

    await waitFor(() => expect(navigate).toHaveBeenCalledWith(`/meetings/${T2}`));
    const post = calls.find((c) => c.method === "POST");
    expect(post?.url).toContain("/api/transcripts");
    expect(post?.url).toContain(`dealId=${DEAL}`);
    expect(post?.init?.body).toBe(file);
  });

  it("MTG-49 upload failures keep the form", async () => {
    const replies: Reply[] = [
      { status: 400, body: { error: "unsupported_format" } },
      { status: 413, body: { error: "file_too_large" } },
      { status: 503, body: { error: "unavailable" } },
    ];
    serve((method, url) => {
      if (method === "POST") return replies.shift();
      if (url.startsWith("/api/transcripts")) return { status: 200, body: { items: [], nextCursor: null } };
      return undefined;
    });
    open("/meetings");
    const input = (await screen.findByLabelText(/file/i)) as HTMLInputElement;
    const file = new File(["x"], "bad.bin");
    for (const message of ["That file could not be read", "The file is over 5 MB", "Upload failed. Try again."]) {
      fireEvent.change(input, { target: { files: [file] } });
      fireEvent.click(screen.getByRole("button", { name: /upload/i }));
      expect(await screen.findByText(message)).toBeTruthy();
      expect(screen.getByLabelText(/file/i)).toBeTruthy();
      expect(screen.getByRole("button", { name: /upload/i })).toBeTruthy();
    }
    cleanup();

    serve(() => ({ status: 200, body: { items: [], nextCursor: null } }));
    open("/meetings", "viewer");
    expect(await screen.findByText("No meetings yet")).toBeTruthy();
    expect(screen.queryByLabelText(/file/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /upload/i })).toBeNull();
  });

  it("MTG-50 list shows rows and an empty state", async () => {
    serve(() => ({
      status: 200,
      body: { items: [transcript(T1, "Kickoff call"), transcript(T2, "Renewal call")], nextCursor: null },
    }));
    open("/meetings");
    const first = await screen.findByText("Kickoff call");
    expect(first.closest("a")?.getAttribute("href")).toBe(`/meetings/${T1}`);
    expect(screen.getByText("Renewal call").closest("a")?.getAttribute("href")).toBe(`/meetings/${T2}`);
    expect(screen.queryByText("No meetings yet")).toBeNull();
    cleanup();

    serve(() => ({ status: 200, body: { items: [], nextCursor: null } }));
    open("/meetings");
    expect(await screen.findByText("No meetings yet")).toBeTruthy();
  });

  it("MTG-50 Load more fetches the next page with the cursor and appends it", async () => {
    serve((_m, url) =>
      url.includes("cursor=c1")
        ? { status: 200, body: { items: [transcript(T2, "Renewal call")], nextCursor: null } }
        : { status: 200, body: { items: [transcript(T1, "Kickoff call")], nextCursor: "c1" } },
    );
    open("/meetings");
    await screen.findByText("Kickoff call");
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Renewal call")).toBeTruthy();
    expect(screen.getByText("Kickoff call")).toBeTruthy();
    expect(calls.some((c) => c.url.includes("cursor=c1"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("MTG-51 points and segments are shown as text", async () => {
    serve(
      detail({
        segments: {
          status: 200,
          body: { items: [seg(0, 0, "Hello <b>x</b> there"), seg(1, 125, "Second line", "Ben"), seg(2, 130, "Third line")], nextAfter: null },
        },
        summary: { status: 200, body: summaryBody([{ text: "Agreed the budget", cites: [0] }, { text: "Review in Q3", cites: [125] }]) },
      }),
    );
    open(`/meetings/${T1}`);
    expect(await screen.findByText("Agreed the budget")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Kickoff call" })).toBeTruthy();
    expect(screen.getByText("Review in Q3")).toBeTruthy();
    expect(screen.getByText("Hello <b>x</b> there")).toBeTruthy();
    expect(document.querySelector(".segment b")).toBeNull();
    expect(screen.getByText("Second line")).toBeTruthy();
    expect(screen.getByText("Third line")).toBeTruthy();
    const second = segmentOf("Second line");
    expect(second.textContent).toContain("2:05");
    expect(second.textContent).toContain("Ben");
  });

  it("MTG-52 a click scrolls and highlights cited segments", async () => {
    serve(
      detail({
        segments: { status: 200, body: { items: five, nextAfter: null } },
        summary: { status: 200, body: summaryBody([{ text: "Budget and signing", cites: [300, 60] }]) },
      }),
    );
    open(`/meetings/${T1}`);
    const point = await screen.findByRole("button", { name: "Budget and signing" });
    await waitFor(() => expect((point as HTMLButtonElement).disabled).toBe(false));
    expect(point.getAttribute("aria-pressed")).not.toBe("true");
    fireEvent.click(point);

    expect(scrollSpy).toHaveBeenCalledTimes(1);
    const target = scrollSpy.mock.contexts[0] as Element;
    expect(target.closest(".segment")).toBe(segmentOf("Budget is fifty thousand"));
    expect(cited()).toEqual([segmentOf("Budget is fifty thousand"), segmentOf("Sign by June")]);
    expect(point.getAttribute("aria-pressed")).toBe("true");
  });

  it("MTG-52 a second click moves the highlight and unmatched cites are ignored", async () => {
    serve(
      detail({
        segments: { status: 200, body: { items: five, nextAfter: null } },
        summary: {
          status: 200,
          body: summaryBody([
            { text: "First point", cites: [60] },
            { text: "Second point", cites: [120, 9999] },
          ]),
        },
      }),
    );
    open(`/meetings/${T1}`);
    const first = await screen.findByRole("button", { name: "First point" });
    const second = screen.getByRole("button", { name: "Second point" });
    await waitFor(() => expect((first as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(first);
    expect(first.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(second);

    expect(cited()).toEqual([segmentOf("Timeline is Q3")]);
    expect(first.getAttribute("aria-pressed")).not.toBe("true");
    expect(second.getAttribute("aria-pressed")).toBe("true");
    expect((scrollSpy.mock.contexts.at(-1) as Element).closest(".segment")).toBe(segmentOf("Timeline is Q3"));
  });

  it("MTG-53 each state has its message", async () => {
    const cases: { reply: Reply; message: string }[] = [
      { reply: { status: 404, body: { error: "not_found" } }, message: "Not summarised yet" },
      { reply: { status: 200, body: summaryBody([], "claimed") }, message: "Summary in progress" },
      {
        reply: { status: 200, body: { ...summaryBody([], "held"), reasonCode: "provider_error" } },
        message: "Summary unavailable",
      },
      { reply: { status: 200, body: summaryBody([], "done") }, message: "No supported points" },
    ];
    for (const { reply, message } of cases) {
      serve(detail({ summary: reply }));
      open(`/meetings/${T1}`);
      expect(await screen.findByText(message)).toBeTruthy();
      expect(document.body.textContent).not.toContain("provider_error");
      cleanup();
    }
  });

  it("MTG-53 member summarises and viewer cannot", async () => {
    serve(
      detail({
        segments: { status: 200, body: { items: five, nextAfter: null } },
        post: [
          { status: 200, body: summaryBody([{ text: "Budget agreed", cites: [60] }]) },
          { status: 409, body: { error: "in_progress" } },
        ],
      }),
    );
    open(`/meetings/${T1}`);
    expect(await screen.findByText("Not summarised yet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Summarise" }));
    expect(await screen.findByText("Budget agreed")).toBeTruthy();
    expect(screen.queryByText("Not summarised yet")).toBeNull();
    const post = calls.find((c) => c.method === "POST");
    expect(post?.url).toBe(`/api/transcripts/${T1}/summary`);

    fireEvent.click(screen.getByRole("button", { name: "Summarise again" }));
    expect(await screen.findByText("Already being summarised")).toBeTruthy();
    expect(screen.getByText("Budget agreed")).toBeTruthy();
    cleanup();

    serve(detail());
    open(`/meetings/${T1}`, "viewer");
    expect(await screen.findByText("Not summarised yet")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /summarise/i })).toBeNull();
  });

  it("MTG-54 failures", async () => {
    serve(() => ({ status: 401, body: { error: "unauthenticated" } }));
    const navigate = open(`/meetings/${T1}`);
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/sign-in"));
    cleanup();

    serve(detail({ transcript: { status: 404, body: { error: "not_found" } } }));
    open(`/meetings/${T1}`);
    expect(await screen.findByText("Meeting not found")).toBeTruthy();
    cleanup();

    let transcriptCalls = 0;
    const base = detail({ summary: { status: 200, body: summaryBody([]) } });
    serve((method, url, init) => {
      if (url === `/api/transcripts/${T1}`) {
        transcriptCalls += 1;
        if (transcriptCalls === 1) return { status: 503, body: { error: "unavailable" } };
      }
      return base(method, url, init);
    });
    open(`/meetings/${T1}`);
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("heading", { name: "Kickoff call" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(transcriptCalls).toBe(2);
    cleanup();

    serve(
      detail({
        segments: { status: 503, body: { error: "unavailable" } },
        summary: { status: 200, body: summaryBody([{ text: "Budget agreed", cites: [60] }]) },
      }),
    );
    open(`/meetings/${T1}`);
    const point = await screen.findByRole("button", { name: "Budget agreed" });
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect((point as HTMLButtonElement).disabled).toBe(true);
  });

  it("MTG-55 a failing load logs nothing", async () => {
    const marker = "zebra-marker-phrase";
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    serve(
      detail({
        segments: { status: 200, body: { items: [seg(0, 0, `We said ${marker} today`), seg(1, 60, "Other talk")], nextAfter: null } },
        summary: { status: 200, body: summaryBody([{ text: `Point about ${marker}`, cites: [0] }]) },
        post: [{ status: 503, body: { error: "unavailable" } }],
      }),
    );
    open(`/meetings/${T1}`);
    const point = await screen.findByRole("button", { name: `Point about ${marker}` });
    await waitFor(() => expect((point as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Summarise again" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(point);

    for (const spy of spies) {
      expect(JSON.stringify(spy.mock.calls)).not.toContain(marker);
    }
  });
});
