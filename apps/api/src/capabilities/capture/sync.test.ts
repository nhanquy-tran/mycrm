import { describe, expect, it } from "vitest";
import { refreshAccessToken } from "./sync";

const deps = (fetchImpl: typeof fetch) => ({ fetch: fetchImpl, clientId: "cid", clientSecret: "csecret" });

describe("refreshAccessToken", () => {
  it("CAP-27 exchanges a refresh token for an access token and fails closed on error", async () => {
    let body = new URLSearchParams();
    const ok = (async (_url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      body = new URLSearchParams(String(init?.body ?? ""));
      return new Response(JSON.stringify({ access_token: "at-1", expires_in: 3600 }), { status: 200 });
    }) as typeof fetch;
    await expect(refreshAccessToken(deps(ok), "rt-1")).resolves.toBe("at-1");
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("refresh_token")).toBe("rt-1");

    const revoked = (async () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 })) as typeof fetch;
    await expect(refreshAccessToken(deps(revoked), "rt-1")).rejects.toThrow();

    const down = (async () => {
      throw new Error("network");
    }) as typeof fetch;
    await expect(refreshAccessToken(deps(down), "rt-1")).rejects.toThrow();

    const noToken = (async () => new Response("{}", { status: 200 })) as typeof fetch;
    await expect(refreshAccessToken(deps(noToken), "rt-1")).rejects.toThrow();
  });
});
