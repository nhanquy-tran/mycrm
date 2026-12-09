import { createServer, type Server } from "node:net";
import type { LookupAddress } from "node:dns";
import { afterEach, describe, expect, it } from "vitest";
import { ProviderError } from "./anthropic.ts";
import { checkEndpoint, createGuardedFetch, type GuardedLookup } from "./endpoint.ts";
import { createOpenAiCompatibleProvider } from "./openai-compatible.ts";
import { req } from "./test-support.ts";

const models = { small: "m-small", mid: "m-mid", large: "m-large" };

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ProviderError) return e.code;
    throw e;
  }
  throw new Error("expected a ProviderError");
}

function stubLookup(address: string, family: number) {
  const calls: string[] = [];
  const fn: GuardedLookup = (hostname, _options, cb) => {
    calls.push(hostname);
    const list: LookupAddress[] = [{ address, family }];
    cb(null, list);
  };
  return { fn, calls };
}

// A real listener on loopback: any connection the guarded fetch opens is counted.
let server: Server | undefined;
async function listener(): Promise<{ port: number; connections: () => number }> {
  let n = 0;
  const s = createServer((sock) => {
    n += 1;
    sock.destroy();
  });
  server = s;
  await new Promise<void>((resolve) => s.listen(0, "127.0.0.1", resolve));
  const addr = s.address();
  if (addr === null || typeof addr === "string") throw new Error("no port");
  return { port: addr.port, connections: () => n };
}

afterEach(async () => {
  const s = server;
  server = undefined;
  if (s) await new Promise<void>((resolve) => s.close(() => resolve()));
});

describe("AIR-25 private and plain-HTTP endpoints", () => {
  it("AIR-25 a host that resolves to a private address at call time is refused", async () => {
    const { port, connections } = await listener();
    for (const [address, family] of [["10.0.0.5", 4], ["::ffff:127.0.0.1", 6]] as const) {
      const lookup = stubLookup(address, family);
      const p = createOpenAiCompatibleProvider({
        baseUrl: `https://api.example-llm.com:${port}/v1`, apiKey: "k", models,
        fetch: createGuardedFetch({}, { lookup: lookup.fn }),
      });
      expect(await codeOf(p.complete(req()))).toBe("endpoint_not_allowed");
    }
    expect(connections()).toBe(0);
  });

  it("AIR-25 IP-literal loopback hosts are refused at call time", async () => {
    const { port, connections } = await listener();
    const lookup = stubLookup("93.184.216.34", 4);
    for (const host of ["127.0.0.1", "[::1]"]) {
      const p = createOpenAiCompatibleProvider({
        baseUrl: `https://${host}:${port}/v1`, apiKey: "k", models,
        fetch: createGuardedFetch({}, { lookup: lookup.fn }),
      });
      expect(await codeOf(p.complete(req()))).toBe("endpoint_not_allowed");
    }
    expect(lookup.calls).toEqual([]);
    expect(connections()).toBe(0);
  });

  it("AIR-25 http, loopback and metadata addresses fail the endpoint check", async () => {
    const lookup = stubLookup("93.184.216.34", 4);
    const urls = [
      "http://api.example-llm.com/v1",
      "https://127.0.0.1/v1",
      "https://169.254.169.254/v1",
      "https://10.1.2.3/v1",
      "https://100.64.0.1/v1",
      "https://[::ffff:192.168.0.1]/v1",
      "https://user:pw@api.example-llm.com/v1",
    ];
    for (const url of urls) {
      expect(await codeOf(checkEndpoint(url, {}, { lookup: lookup.fn }))).toBe("endpoint_not_allowed");
    }
    for (const url of urls.slice(0, 6)) {
      await expect(
        checkEndpoint(url, { AI_ALLOW_PRIVATE_ENDPOINTS: "true" }, { lookup: lookup.fn }),
      ).resolves.toBeUndefined();
    }
    await expect(checkEndpoint("https://api.example-llm.com/v1", {}, { lookup: lookup.fn })).resolves.toBeUndefined();
  });
});
