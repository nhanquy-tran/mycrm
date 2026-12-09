import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ESLint } from "eslint";

const root = fileURLToPath(new URL("../../../../", import.meta.url));

async function errorCount(code: string, filePath: string): Promise<number> {
  const eslint = new ESLint({ cwd: root });
  const [res] = await eslint.lintText(code, { filePath: `${root}${filePath}` });
  return res?.messages.filter((m) => m.severity === 2).length ?? -1;
}

describe("AIR-08 lint boundary", () => {
  it("AIR-08 lint rejects an SDK import outside packages/ai", async () => {
    const sdk = 'import Anthropic from "@anthropic-ai/sdk";\nexport const c = Anthropic;\n';
    const host = 'export const u = "https://api.openai.com/v1";\n';
    expect(await errorCount(sdk, "apps/api/src/x.ts")).toBeGreaterThan(0);
    expect(await errorCount(host, "apps/worker/src/y.ts")).toBeGreaterThan(0);
    expect(await errorCount(sdk, "packages/ai/src/providers/z.ts")).toBe(0);
  }, 30_000);
});
