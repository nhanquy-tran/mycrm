import type pg from "pg";
import type { RecipientGuardDeps } from "./recipient-guard";
import type { GmailSender } from "./gmail-sender";

export type DeliveryDeps = {
  sender: GmailSender;
  hasScope: (client: pg.PoolClient, userId: string, scope: string) => Promise<boolean>;
  contactLookup: RecipientGuardDeps;
  report?: ((line: string) => void) | undefined;
};

export type DeliveryTickDeps = Omit<DeliveryDeps, "sender"> & { sender?: GmailSender | undefined };

export async function deliverQueued(...args: [pool: pg.Pool, workspaceId: string, deps: DeliveryDeps]): Promise<void> {
  void args;
  throw new Error("not implemented");
}

export async function maintainOutbox(...args: [client: pg.PoolClient]): Promise<void> {
  void args;
  throw new Error("not implemented");
}

export async function runDeliveryTick(...args: [pool: pg.Pool, deps: DeliveryTickDeps]): Promise<void> {
  void args;
  throw new Error("not implemented");
}
