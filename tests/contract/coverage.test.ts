import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const webSrc = new URL("../../apps/web/src/", import.meta.url);
const here = new URL("./", import.meta.url);

// Exported helpers that are not API clients and so need no contract test.
const NOT_CLIENTS = new Set(["importApi.readCsvHeader"]);

const clientModules = () => readdirSync(webSrc).filter((f) => f === "api.ts" || /^[a-z][A-Za-z]*Api\.ts$/.test(f));

// createRecordsApi -> records, createApiClient -> api
const labelOf = (factory: string): string => {
  const core = factory.replace(/^create/, "").replace(/Api(Client)?$/, "");
  return core === "" ? "api" : core.charAt(0).toLowerCase() + core.slice(1);
};

async function clientFunctions(): Promise<{ functions: string[]; unknown: string[] }> {
  const functions: string[] = [];
  const unknown: string[] = [];
  const stub = (() => Promise.reject(new Error("not called"))) as typeof fetch;
  for (const file of clientModules()) {
    const mod = (await import(new URL(file, webSrc).href)) as Record<string, unknown>;
    for (const [name, value] of Object.entries(mod)) {
      if (typeof value !== "function") continue;
      const id = `${file.replace(/\.ts$/, "")}.${name}`;
      if (NOT_CLIENTS.has(id)) continue;
      if (!/^create(\w*Api|ApiClient)$/.test(name)) {
        unknown.push(id);
        continue;
      }
      const client = (value as (f: typeof fetch) => Record<string, unknown>)(stub);
      for (const [method, fn] of Object.entries(client)) if (typeof fn === "function") functions.push(`${labelOf(name)}.${method}`);
    }
  }
  return { functions, unknown };
}

function contractTestNames(): string[] {
  return readdirSync(here)
    .filter((f) => f.endsWith(".test.ts") && f !== "coverage.test.ts")
    .flatMap((f) => [...readFileSync(new URL(f, here), "utf8").matchAll(/\bit\(\s*"([^"]+)"/g)].map((m) => m[1] ?? ""));
}

describe("contract coverage", () => {
  it("WSP-39 every exported web client function has a contract test named after it", async () => {
    const { functions, unknown } = await clientFunctions();
    expect(unknown, "exported functions that are neither clients nor listed in NOT_CLIENTS").toEqual([]);
    expect(functions.length).toBeGreaterThan(0);
    const names = contractTestNames();
    const missing = functions.filter((fn) => !names.some((n) => n.split(/\s+/).includes(fn)));
    expect(missing, "client functions without a contract test (name a test `<ID> <client>.<function> ...`)").toEqual([]);
  });

  it("WSP-39 every contract test names a requirement ID and a client function that exists", async () => {
    const { functions } = await clientFunctions();
    const known = new Set(functions);
    for (const name of contractTestNames()) {
      expect(name, "contract test without a requirement ID").toMatch(/\b[A-Z]{3}-\d{2,}\b/);
      const named = name.split(/\s+/).filter((w) => /^[a-z][A-Za-z]*\.[a-z][A-Za-z]*$/.test(w));
      expect(named.length, `"${name}" names no client function`).toBeGreaterThan(0);
      for (const fn of named) expect(known.has(fn), `"${name}" names unknown ${fn}`).toBe(true);
    }
  });
});
