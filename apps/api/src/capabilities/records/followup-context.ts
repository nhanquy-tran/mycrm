import type pg from "pg";

export type DealFollowUpContext = {
  dealName: string;
  stageName: string | null;
  contactFirstName: string | null;
  contactEmail: string | null;
  notes: { body: string; createdAt: string }[];
};

export async function getDealFollowUpContext(client: pg.PoolClient, dealId: string): Promise<DealFollowUpContext | null> {
  void [client, dealId];
  throw new Error("not implemented");
}
