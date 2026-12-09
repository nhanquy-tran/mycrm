import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import type { MailboxConnectionView } from "@mycrm/shared";
import { decryptSecret, encryptSecret } from "@mycrm/shared/secrets";
import type { SessionContext } from "../workspaces";
import {
  AUTHORIZE_URL,
  CALENDAR_SCOPE,
  CONNECT_COOKIE,
  CONNECT_TTL_SECONDS,
  GMAIL_SCOPE,
  challengeOf,
  connectCookie,
  exchangeCode,
  random,
  readTransient,
  revokeToken,
  safeEqual,
  signTransient,
  type ConnectError,
} from "./google";
import { hubspotRoutes } from "./hubspot";
import { createConnectionStore, readMailboxImpact, tokenAad } from "./store";
import type { ConnectionDeps, PurgeCounts } from "./types";

const NO_COUNTS: PurgeCounts = { calendarEvents: 0, heldMail: 0, syncCursors: 0 };

export function connectionRoutes(deps: ConnectionDeps) {
  const app = new Hono<{ Variables: { session: SessionContext } }>();
  const store = deps.store ?? createConnectionStore(deps.pool);
  const cfg = deps.google.config;
  const base = cfg?.publicUrl.replace(/\/+$/, "") ?? "";
  const redirectUri = `${base}/api/connections/google/callback`;

  app.get("/connections/google/start", (c) => {
    if (!cfg) return c.json({ error: "connect_unavailable" }, 503);
    const s = c.get("session");
    const state = random(16);
    const verifier = random(32);
    const query = new URLSearchParams({
      response_type: "code",
      client_id: cfg.clientId,
      redirect_uri: redirectUri,
      scope: ["openid", "email", GMAIL_SCOPE, CALENDAR_SCOPE].join(" "),
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "false",
      state,
      code_challenge: challengeOf(verifier),
      code_challenge_method: "S256",
    });
    const signed = signTransient({ state, verifier, userId: s.userId, workspaceId: s.workspaceId }, deps.session.secret);
    c.header("Set-Cookie", connectCookie(signed, CONNECT_TTL_SECONDS, deps.session), { append: true });
    return c.redirect(`${AUTHORIZE_URL}?${query}`, 302);
  });

  app.get("/connections/google/callback", async (c) => {
    if (!cfg) return c.json({ error: "connect_unavailable" }, 503);
    const s = c.get("session");
    const who = { workspaceId: s.workspaceId, userId: s.userId };
    c.header("Set-Cookie", connectCookie("", 0, deps.session), { append: true });
    const fail = (code: ConnectError) => {
      console.warn(`google connect failed: ${code}`);
      return c.redirect(`${base}/settings/connections?error=${code}`, 302);
    };

    const transient = readTransient(getCookie(c, CONNECT_COOKIE), deps.session.secret);
    const state = c.req.query("state");
    if (
      !transient ||
      state === undefined ||
      !safeEqual(state, transient.state) ||
      transient.userId !== who.userId ||
      transient.workspaceId !== who.workspaceId
    ) {
      return fail("invalid_request");
    }
    if (c.req.query("error") !== undefined) return fail("cancelled");
    const code = c.req.query("code");
    if (!code) return fail("invalid_request");

    const exchanged = await exchangeCode(deps.google.fetch, cfg, redirectUri, code, transient.verifier);
    if (!exchanged.ok) {
      if (exchanged.revoke) await revokeToken(deps.google.fetch, exchanged.revoke);
      return fail(exchanged.error);
    }
    const { refreshToken, scopes, email } = exchanged.value;

    let previous: string | null = null;
    try {
      const existing = await store.get(who);
      if (existing) {
        try {
          previous = decryptSecret(deps.encryptionKey, existing.refreshTokenCiphertext, tokenAad(who));
        } catch {
          previous = null;
        }
      }
      await store.upsert(
        who,
        {
          accountEmail: email,
          scopes,
          refreshTokenCiphertext: encryptSecret(deps.encryptionKey, refreshToken, tokenAad(who)),
        },
        deps.purgeMailboxData,
      );
    } catch {
      await revokeToken(deps.google.fetch, refreshToken);
      return fail("unavailable");
    }
    if (previous !== null && previous !== refreshToken) await revokeToken(deps.google.fetch, previous);
    try {
      await deps.afterConnect?.(who);
    } catch {
      console.error("backfill start failed");
    }
    return c.redirect(`${base}/settings/connections?connected=google`, 302);
  });

  app.get("/connections", async (c) => {
    const s = c.get("session");
    const rows = await store.list({ workspaceId: s.workspaceId, userId: s.userId });
    const views: MailboxConnectionView[] = rows.map((r) => ({
      provider: r.provider,
      accountEmail: r.accountEmail,
      scopes: r.scopes,
      status: r.status,
      connectedAt: r.connectedAt.toISOString(),
    }));
    return c.json(views);
  });

  app.get("/connections/google/impact", async (c) => {
    const s = c.get("session");
    const who = { workspaceId: s.workspaceId, userId: s.userId };
    try {
      const found = await readMailboxImpact(deps.pool, who, deps.mailboxDataImpact ?? (async () => NO_COUNTS));
      if (!found) return c.json({ error: "not_connected" }, 404);
      return c.json({ accountEmail: found.accountEmail, ...found.counts, shared: found.shared });
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });

  app.delete("/connections/google", async (c) => {
    if (c.req.query("confirm") !== "true") return c.json({ error: "confirmation_required" }, 400);
    const s = c.get("session");
    const who = { workspaceId: s.workspaceId, userId: s.userId };
    let token: string | null;
    let purged: PurgeCounts = NO_COUNTS;
    let email: string | null;
    try {
      const existing = await store.get(who);
      if (!existing) return c.json({ error: "not_connected" }, 404);
      try {
        token = decryptSecret(deps.encryptionKey, existing.refreshTokenCiphertext, tokenAad(who));
      } catch {
        token = null;
      }
      const purge = deps.purgeMailboxData;
      email = await store.remove(
        who,
        purge &&
          (async (client, workspaceId, accountEmail) => {
            purged = await purge(client, workspaceId, accountEmail);
            return purged;
          }),
      );
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
    if (email === null) return c.json({ error: "not_connected" }, 404);
    const revoked = token !== null && (await revokeToken(deps.google.fetch, token));
    return c.json({ revoked, purged });
  });

  app.route("/", hubspotRoutes(deps));

  return app;
}
