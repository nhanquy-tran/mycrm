import type pg from "pg";
import { recordsReader, recordsWriter } from "../records";
import { withWorkspace } from "../workspaces";

export { colleagueGuard } from "./colleague-guard";
export type { GuardResult } from "./colleague-guard";

export type ResolveInput = { workspaceId: string; address: string; displayName: string | null; signature: string | null };
export type WrittenValue = {
  recordTable: "contacts" | "companies";
  recordId: string;
  field: string;
  value: string;
  quote: string;
  kind: "created" | "fill";
};
export type Resolved = { contactId: string; companyId: string | null; written: WrittenValue[] };

export { resolveReleasedItem, ItemNotFoundError, ItemNotReleasedError } from "./captured";

export class InvalidAddressError extends Error {}

type Signature = { company: string | null; title: string | null };

const FREE_MAIL = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "yahoo.com",
  "icloud.com",
  "me.com",
  "proton.me",
  "protonmail.com",
  "aol.com",
]);
const COMPANY_SUFFIXES = new Set(["Inc", "Inc.", "LLC", "Ltd", "Ltd.", "GmbH", "Co.", "Corp"]);
const MAX_ADDRESS = 254;
const MAX_LINE = 200;
const MAX_TITLE = 80;

export const isFreeMailDomain = (domain: string): boolean => FREE_MAIL.has(domain.trim().toLowerCase());

export function parseSignature(text: string | null, displayName: string | null): Signature {
  const result: Signature = { company: null, title: null };
  if (!text) return result;
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && l.length <= MAX_LINE);
  result.company =
    lines.find((l) => {
      const last = l.split(/\s+/).pop() ?? "";
      return COMPANY_SUFFIXES.has(last);
    }) ?? null;
  const name = displayName?.trim().toLowerCase();
  if (name) {
    const at = lines.findIndex((l) => l.toLowerCase() === name);
    const next = at >= 0 ? lines[at + 1] : undefined;
    if (next && next.length < MAX_TITLE && !/@|:\/\/|www\.|\d{5,}/i.test(next)) result.title = next;
  }
  return result;
}

function normalise(address: string): { address: string; local: string; domain: string } {
  const a = address.trim().toLowerCase();
  const parts = a.split("@");
  const [local, domain] = parts;
  if (parts.length !== 2 || !local || !domain || a.length > MAX_ADDRESS) throw new InvalidAddressError("invalid address");
  return { address: a, local, domain };
}

function splitName(displayName: string | null, local: string): { first: string; last: string | null } {
  const name = displayName?.trim() ?? "";
  if (name === "" || name.includes("@")) return { first: local, last: null };
  const space = name.search(/\s/);
  if (space < 0) return { first: name, last: null };
  const last = name.slice(space).trim();
  return { first: name.slice(0, space), last: last === "" ? null : last };
}

const shortName = (domain: string): string => {
  const label = domain.split(".")[0] ?? domain;
  return label.charAt(0).toUpperCase() + label.slice(1);
};

async function lock(client: pg.PoolClient, workspaceId: string, key: string): Promise<void> {
  await client.query("select pg_advisory_xact_lock(hashtextextended($1::text, 0))", [`${workspaceId}:${key}`]);
}

async function resolveCompany(client: pg.PoolClient, workspaceId: string, domain: string, signatureCompany: string | null): Promise<string | null> {
  const reader = recordsReader(client);
  const writer = recordsWriter(client);
  const byName = async (name: string, domainValue: string | null): Promise<string> => {
    await lock(client, workspaceId, `company-name:${name.toLowerCase()}`);
    const existing = await reader.findCompanyByName(name);
    return existing ? existing.id : writer.insertCompany(workspaceId, name, domainValue);
  };

  if (isFreeMailDomain(domain)) return signatureCompany ? byName(signatureCompany, null) : null;

  const known = await client.query("select company_id from entity_identities where kind = 'domain' and value = $1", [domain]);
  const knownId = (known.rows[0] as { company_id: string } | undefined)?.company_id;
  if (knownId) return knownId;

  let companyId: string;
  const byDomain = await reader.findCompanyByDomain(domain);
  if (byDomain) {
    companyId = byDomain.id;
  } else {
    const short = shortName(domain);
    await lock(client, workspaceId, `company-name:${short.toLowerCase()}`);
    if (!(await reader.findCompanyByName(short))) {
      companyId = await writer.insertCompany(workspaceId, short, domain);
    } else {
      await lock(client, workspaceId, `company-name:${domain}`);
      const full = await reader.findCompanyByName(domain);
      if (full) {
        if (full.domain === null) await writer.fillCompanyDomain(full.id, domain);
        companyId = full.id;
      } else {
        companyId = await writer.insertCompany(workspaceId, domain, domain);
      }
    }
  }
  await client.query("insert into entity_identities (workspace_id, kind, value, company_id) values ($1, 'domain', $2, $3)", [
    workspaceId,
    domain,
    companyId,
  ]);
  return companyId;
}

export function pgEntityResolver(pool: pg.Pool): { resolveParticipant(input: ResolveInput): Promise<Resolved> } {
  return {
    async resolveParticipant(input) {
      const { address, local, domain } = normalise(input.address);
      const { workspaceId } = input;
      const signature = parseSignature(input.signature, input.displayName);
      return withWorkspace(
        pool,
        workspaceId,
        async (client) => {
          await lock(client, workspaceId, `email:${address}`);
          await lock(client, workspaceId, `domain:${domain}`);
          const reader = recordsReader(client);
          const writer = recordsWriter(client);

          const companyId = await resolveCompany(client, workspaceId, domain, signature.company);

          const known = await client.query("select contact_id from entity_identities where kind = 'email' and value = $1", [address]);
          let contactId = (known.rows[0] as { contact_id: string } | undefined)?.contact_id ?? null;
          if (contactId) {
            await writer.fillContact(contactId, { email: address, companyId, title: signature.title });
            return { contactId, companyId, written: [] };
          }
          const match = await reader.findContactByEmail(address);
          if (match) {
            contactId = match.id;
            await writer.fillContact(contactId, { email: address, companyId, title: signature.title });
          } else {
            const { first, last } = splitName(input.displayName, local);
            contactId = await writer.insertContact({
              workspaceId,
              firstName: first,
              lastName: last,
              email: address,
              companyId,
              title: signature.title,
            });
          }
          await client.query("insert into entity_identities (workspace_id, kind, value, contact_id) values ($1, 'email', $2, $3)", [
            workspaceId,
            address,
            contactId,
          ]);
          return { contactId, companyId, written: [] };
        },
        { kind: "system", id: null },
      );
    },
  };
}
