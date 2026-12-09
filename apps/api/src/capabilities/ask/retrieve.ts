import type pg from "pg";

export type HitKind = "contact" | "company" | "deal" | "note" | "fact" | "mail";
export type Hit = { kind: HitKind; id: string; title: string; text: string; rank: number };

export async function retrieve(_client: Pick<pg.PoolClient, "query">, _question: string): Promise<Hit[]> {
  void [_client, _question];
  throw new Error("not implemented");
}
