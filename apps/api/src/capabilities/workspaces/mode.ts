import type pg from "pg";

export type Mode = "single" | "multi";

export function readMode(env: Record<string, string | undefined>): Mode {
  const raw = env.MYCRM_MODE;
  if (raw === undefined || raw === "") return "multi";
  if (raw === "single" || raw === "multi") return raw;
  throw new Error("MYCRM_MODE must be single or multi");
}

export async function signInWithIdentity(
  client: pg.PoolClient,
  mode: Mode,
  identity: { subject: string; email: string; name: string | null },
): Promise<{ user_id: string; workspace_id: string } | undefined> {
  await client.query("select set_config('app.mode', $1, true)", [mode]);
  const r = await client.query("select user_id, workspace_id from sign_in_with_identity('google', $1, $2, $3)", [
    identity.subject,
    identity.email,
    identity.name,
  ]);
  return r.rows[0] as { user_id: string; workspace_id: string } | undefined;
}
