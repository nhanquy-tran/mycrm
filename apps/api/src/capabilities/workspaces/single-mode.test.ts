import type pg from "pg";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import { describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { loadSessionConfig } from "./index";

const secret = "t".repeat(40);
const PUBLIC_URL = "http://localhost:8090";
const CLIENT_ID = "client-123.apps.googleusercontent.com";
const session = loadSessionConfig({ SESSION_SECRET: secret, PUBLIC_URL });
const config = { clientId: CLIENT_ID, clientSecret: "shh", publicUrl: PUBLIC_URL };

describe("workspaces single mode callback", () => {
  it("WSP-73 the callback sets the mode and turns closed sign-ups into a redirect", async () => {
    const queries: { text: string; values: unknown[] }[] = [];
    const client = {
      query: async (text: string, values: unknown[] = []) => {
        queries.push({ text, values });
        if (text.includes("sign_in_with_identity")) {
          throw Object.assign(new Error("signups_closed"), { code: "P0001" });
        }
        return { rows: [], command: "OK" };
      },
      release: () => undefined,
    };
    const pool = { connect: async () => client, query: client.query } as unknown as pg.Pool;

    const pairKeys = await generateKeyPair("RS256");
    const keys = createLocalJWKSet({
      keys: [{ ...(await exportJWK(pairKeys.publicKey)), kid: "k1", alg: "RS256", use: "sig" }],
    });
    let nonce = "";
    const fakeFetch = (async () =>
      new Response(
        JSON.stringify({
          id_token: await new SignJWT({ nonce, email: "new@example.com", email_verified: true, name: "New" })
            .setProtectedHeader({ alg: "RS256", kid: "k1" })
            .setIssuer("https://accounts.google.com")
            .setAudience(CLIENT_ID)
            .setSubject("sub-new")
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(pairKeys.privateKey),
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )) as unknown as typeof fetch;

    const app = createApp({
      dbReady: async () => true,
      workspaces: { pool, session, mode: "single" },
      google: { config, fetch: fakeFetch, keys: keys as never },
    });
    const start = await app.request("/auth/google/start");
    const loc = new URL(start.headers.get("location") ?? "");
    nonce = loc.searchParams.get("nonce") ?? "";
    const oauth = (start.headers.getSetCookie().find((c) => c.startsWith("mycrm_oauth=")) ?? "").split(";")[0] ?? "";
    const res = await app.request(
      `/auth/google/callback?${new URLSearchParams({ code: "c", state: loc.searchParams.get("state") ?? "" })}`,
      { headers: { cookie: oauth } },
    );

    const setMode = queries.findIndex((q) => q.text.includes("set_config('app.mode'"));
    const signIn = queries.findIndex((q) => q.text.includes("sign_in_with_identity"));
    expect(setMode).toBeGreaterThanOrEqual(0);
    expect(queries[setMode]?.values).toEqual(["single"]);
    expect(queries[setMode]?.text).toMatch(/set_config\('app\.mode', \$1, true\)/);
    expect(signIn).toBeGreaterThan(setMode);
    expect(queries.slice(0, signIn).some((q) => /^\s*begin/i.test(q.text))).toBe(true);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`${PUBLIC_URL}/sign-in?error=signups_closed`);
    expect(res.headers.getSetCookie().find((c) => c.startsWith("mycrm_session="))).toBeUndefined();
  });
});
