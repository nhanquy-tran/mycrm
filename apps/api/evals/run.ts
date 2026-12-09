import type { ModelProvider } from "@mycrm/ai";

export type MainDeps = {
  env: Record<string, string | undefined>;
  goldenDir: string;
  recordingsDir: string;
  resultsPath: string;
  thresholdsPath: string;
  providerFactory?: (apiKey: string) => ModelProvider;
};

export async function main(deps: MainDeps): Promise<number> {
  void deps;
  throw new Error("not implemented");
}
