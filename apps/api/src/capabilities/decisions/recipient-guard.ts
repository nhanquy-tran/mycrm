import type pg from "pg";
import type { Actor, RecipientGuardInput, RecipientGuardResult } from "@mycrm/shared";

export type RecipientGuardDeps = {
  contactEmails: (client: pg.PoolClient, emails: string[]) => Promise<string[]>;
  recordRefusedSend: (workspaceId: string, actor: Actor, reason: string) => Promise<void>;
};

export async function guardRecipients(
  client: pg.PoolClient,
  input: RecipientGuardInput,
  deps: RecipientGuardDeps,
): Promise<RecipientGuardResult> {
  void [client, input, deps];
  throw new Error("not implemented");
}
