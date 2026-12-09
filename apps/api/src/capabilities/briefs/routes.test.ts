import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type { AiRouter } from "@mycrm/ai";
import type pg from "pg";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app";

const signals = vi.hoisted(() => vi.fn());
const mail = vi.hoisted(() => vi.fn());
const meetings = vi.hoisted(() => vi.fn());
vi.mock("../records", async (orig) => ({ ...(await orig<object>()), listBriefSignals: signals }));
vi.mock("../capture", async (orig) => ({ ...(await orig<object>()), listReleasedMail: mail, listMeetings: meetings }));

const secret = "s".repeat(32);
const config = { secret, ttlHours: 168, secureCookie: false };
const workspaceId = randomUUID();
const cookie = () => {
  const token = randomBytes(32).toString("base64url");
  const sig = createHmac("sha256", secret).update(`cookie:${token}`).digest("base64url");
  return `mycrm_session=${token}.${sig}`;
};

const fakePool = (): pg.Pool => {
  const client = {
    query: async (sql: string) =>
      sql.includes("session_lookup")
        ? { rows: [{ session_id: randomUUID(), user_id: randomUUID(), workspace_id: workspaceId, role: "member" }] }
        : { rows: [], command: "SELECT" },
    release: () => undefined,
  };
  return { connect: async () => client } as unknown as pg.Pool;
};

const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

// the router must never be needed when the data read fails
const ai = { run: vi.fn(() => Promise.reject(new Error("ai must not run"))) } as unknown as AiRouter;

const get = (withCookie: boolean) =>
  createApp({ dbReady: async () => true, workspaces: { pool: fakePool(), session: config }, briefs: { pool: fakePool(), ai } }).request(
    "/briefs/today",
    { headers: withCookie ? { cookie: cookie() } : {} },
  );

beforeEach(() => {
  signals.mockReset();
  mail.mockReset();
  meetings.mockReset();
  meetings.mockResolvedValue([]);
});

describe("brief routes", () => {
  it("BRF-08 a failing mail read answers 503", async () => {
    signals.mockResolvedValue({
      deals: [
        {
          id: randomUUID(),
          name: "Stale looking deal",
          stageName: null,
          companyName: null,
          amount: null,
          contactEmail: "buyer@client.test",
          createdAt: ago(60),
          updatedAt: ago(2),
          lastNoteAt: ago(20),
          lastCompletedTaskAt: null,
          overdueTaskCount: 0,
        },
      ],
      truncated: false,
      tasks: [],
    });
    mail.mockRejectedValue(new Error("mail store down"));

    const res = await get(true);
    expect(res.status).toBe(503);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("unavailable");
    expect(body.atRisk).toBeUndefined();
    expect(body.tasks).toBeUndefined();
  });

  it("BRF-09 no session sees nothing", async () => {
    const res = await get(false);
    expect(res.status).toBe(401);
    expect(signals).not.toHaveBeenCalled();
  });
});
