import { lookup as dnsLookup, type LookupAddress, type LookupOptions } from "node:dns";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { ProviderError } from "./anthropic.ts";

export type GuardedLookup = (
  hostname: string,
  options: LookupOptions,
  cb: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void,
) => void;

export interface EndpointDeps { lookup?: GuardedLookup }

type Env = Record<string, string | undefined>;

const MAX_BODY_BYTES = 1_048_576;

const defaultLookup: GuardedLookup = (hostname, options, cb) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    cb(err, Array.isArray(addresses) ? addresses : []);
  });
};

function refuse(): ProviderError {
  return new ProviderError("endpoint_not_allowed");
}

function privateAllowed(env: Env): boolean {
  return env["AI_ALLOW_PRIVATE_ENDPOINTS"] === "true";
}

function parseIPv4(s: string): number[] | null {
  const parts = s.split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  return nums.every((n) => n >= 0 && n <= 255) ? nums : null;
}

function parseIPv6(s: string): number[] | null {
  let text = s;
  const lastColon = text.lastIndexOf(":");
  const tail = text.slice(lastColon + 1);
  if (tail.includes(".")) {
    const v4 = parseIPv4(tail);
    if (!v4) return null;
    const hi = ((v4[0] ?? 0) << 8) | (v4[1] ?? 0);
    const lo = ((v4[2] ?? 0) << 8) | (v4[3] ?? 0);
    text = `${text.slice(0, lastColon + 1)}${hi.toString(16)}:${lo.toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const toGroups = (h: string): number[] => (h === "" ? [] : h.split(":").map((g) => parseInt(g, 16)));
  const head = toGroups(halves[0] ?? "");
  const rest = toGroups(halves[1] ?? "");
  let groups: number[];
  if (halves.length === 2) {
    const fill = 8 - head.length - rest.length;
    if (fill < 1) return null;
    groups = [...head, ...new Array<number>(fill).fill(0), ...rest];
  } else {
    groups = head;
  }
  if (groups.length !== 8 || groups.some((g) => !Number.isInteger(g) || g < 0 || g > 0xffff)) return null;
  return groups;
}

function publicIPv4(o: number[]): boolean {
  const [a = 0, b = 0, c = 0] = o;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0 && c <= 2) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
}

function embeddedV4(g: number[], i: number): number[] {
  const x = g[i] ?? 0;
  const y = g[i + 1] ?? 0;
  return [x >> 8, x & 255, y >> 8, y & 255];
}

function isPublicAddress(address: string): boolean {
  const bare = address.replace(/^\[|\]$/g, "");
  const kind = isIP(bare);
  if (kind === 4) {
    const o = parseIPv4(bare);
    return o !== null && publicIPv4(o);
  }
  if (kind !== 6) return false;
  const g = parseIPv6(bare.split("%")[0] ?? "");
  if (!g) return false;
  const first5Zero = g.slice(0, 5).every((x) => x === 0);
  if (first5Zero && g[5] === 0xffff) return publicIPv4(embeddedV4(g, 6));
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return publicIPv4(embeddedV4(g, 6));
  if (g[0] === 0x2002) return publicIPv4(embeddedV4(g, 1));
  if (g[0] === 0x2001 && g[1] === 0x0db8) return false;
  // Only global unicast (2000::/3) is public; this excludes ::, ::1, fc00::/7, fe80::/10 and multicast.
  return ((g[0] ?? 0) & 0xe000) === 0x2000;
}

function hostOf(u: URL): string {
  return u.hostname.replace(/^\[|\]$/g, "");
}

function parseEndpoint(url: string, env: Env): URL {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw refuse();
  }
  if (u.username !== "" || u.password !== "") throw refuse();
  if (u.protocol !== "https:" && !(u.protocol === "http:" && privateAllowed(env))) throw refuse();
  if (isIP(hostOf(u)) !== 0 && !privateAllowed(env) && !isPublicAddress(hostOf(u))) throw refuse();
  return u;
}

function resolveAll(lookup: GuardedLookup, host: string): Promise<LookupAddress[]> {
  return new Promise((resolve, reject) => {
    lookup(host, { all: true }, (err, addresses) => {
      if (err) reject(refuse());
      else resolve(addresses);
    });
  });
}

export async function checkEndpoint(url: string, env: Env, deps: EndpointDeps = {}): Promise<void> {
  const u = parseEndpoint(url, env);
  if (privateAllowed(env) || isIP(hostOf(u)) !== 0) return;
  const addresses = await resolveAll(deps.lookup ?? defaultLookup, hostOf(u));
  if (addresses.length === 0 || addresses.some((a) => !isPublicAddress(a.address))) throw refuse();
}

function headersOf(init: RequestInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  new Headers(init?.headers).forEach((v, k) => {
    out[k] = v;
  });
  return out;
}

export function createGuardedFetch(env: Env, deps: EndpointDeps = {}): typeof globalThis.fetch {
  const baseLookup = deps.lookup ?? defaultLookup;
  const allowPrivate = privateAllowed(env);

  // Judges every resolved address before the socket connects: the address checked is the address used.
  const lookup = (
    hostname: string,
    options: LookupOptions,
    cb: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
  ): void => {
    baseLookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return cb(err, []);
      const first = addresses[0];
      if (!first || (!allowPrivate && addresses.some((a) => !isPublicAddress(a.address)))) {
        return cb(refuse() as unknown as NodeJS.ErrnoException, []);
      }
      if (options.all) return cb(null, addresses);
      return cb(null, first.address, first.family);
    });
  };

  return (input, init) =>
    new Promise<Response>((resolve, reject) => {
      let u: URL;
      try {
        u = parseEndpoint(input instanceof Request ? input.url : String(input), env);
      } catch (e) {
        reject(e);
        return;
      }
      const send = u.protocol === "https:" ? httpsRequest : httpRequest;
      const body = typeof init?.body === "string" ? init.body : undefined;
      const headers = headersOf(init);
      if (body !== undefined) headers["content-length"] = String(Buffer.byteLength(body));
      const req = send(
        u,
        {
          method: init?.method ?? "GET",
          headers,
          lookup,
          agent: false,
          ...(init?.signal ? { signal: init.signal } : {}),
        },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          res.on("data", (c: Buffer) => {
            size += c.length;
            if (size > MAX_BODY_BYTES) {
              chunks.length = 0;
              res.destroy();
              reject(new ProviderError("bad_response"));
              return;
            }
            chunks.push(c);
          });
          res.on("error", () => reject(new Error("response failed")));
          res.on("end", () => {
            const status = res.statusCode ?? 0;
            const nullBody = status === 204 || status === 205 || status === 304 || (status >= 100 && status < 200);
            const h = new Headers();
            for (const [k, v] of Object.entries(res.headers)) {
              if (k === "set-cookie" || v === undefined) continue;
              h.set(k, Array.isArray(v) ? v.join(", ") : v);
            }
            resolve(new Response(nullBody ? null : Buffer.concat(chunks), { status, headers: h }));
          });
        },
      );
      req.on("error", (e) => reject(e instanceof ProviderError ? e : new Error("request failed")));
      req.end(body);
    });
}
