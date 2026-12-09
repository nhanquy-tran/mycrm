export type GoldenFact = { predicate: string; object: string };
export type GoldenCase = {
  id: string;
  kind: "mail" | "transcript";
  tags: string[];
  input: { subject: string; snippet: string };
  expected: { facts: GoldenFact[]; deals: unknown[]; contacts: unknown[] };
};

export async function loadGolden(dir: string): Promise<GoldenCase[]> {
  void dir;
  throw new Error("not implemented");
}
