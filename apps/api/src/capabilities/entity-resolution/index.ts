import type pg from "pg";
import { admit } from "../decisions";
import { NotAdmittedError, recordsReader, recordsWriter } from "../records";
import { withWorkspace } from "../workspaces";

export { mergeSuggestionRoutes } from "./merge-routes";
export type { MergeSuggestionView } from "./merge-routes";
export { colleagueGuard } from "./colleague-guard";
export { matchExisting } from "./match";
export type { MatchInput, MatchObject } from "./match";
export type { GuardResult } from "./colleague-guard";

export type ResolveInput = {
  workspaceId: string;
  address: string;
  displayName: string | null;
  signature: string | null;
  // the raw sender string, quoted as evidence for sender-derived values
  sender?: string;
  onWritten?: (client: pg.PoolClient, written: WrittenValue[]) => Promise<void>;
};
export type WrittenValue = {
  recordTable: "contacts" | "companies";
  recordId: string;
  field: string;
  value: string;
  quote: string;
  kind: "created" | "fill";
  confidence: number;
};
export type Resolved = { contactId: string; companyId: string | null; written: WrittenValue[] };

export { resolveReleasedItem, ItemNotFoundError, ItemNotReleasedError } from "./captured";

export { runExtractBackfillTick } from "./extract-backfill";
export type { ExtractBackfillOptions } from "./extract-backfill";

export { NotAdmittedError };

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

async function admitWrite(client: pg.PoolClient, workspaceId: string, actionClass: "record_create" | "internal_write"): Promise<void> {
  const admission = await admit(client, { workspaceId, actor: { kind: "system", id: null }, actionClass });
  if (admission.decision !== "run") throw new NotAdmittedError(admission.reason);
}

type Collector = {
  hook: boolean;
  sender: string;
  signatureCompany: string | null;
  written: WrittenValue[];
};

const clip = (text: string): string => text.slice(0, MAX_LINE);

function listCompany(c: Collector, recordId: string, field: "name" | "domain", value: string, fromSignature: boolean, kind: "created" | "fill"): void {
  c.written.push({
    recordTable: "companies",
    recordId,
    field,
    value,
    quote: clip(fromSignature && c.signatureCompany ? c.signatureCompany : c.sender),
    kind,
    confidence: fromSignature ? 0.8 : 1,
  });
}

async function resolveCompany(
  client: pg.PoolClient,
  workspaceId: string,
  domain: string,
  signatureCompany: string | null,
  c: Collector,
): Promise<string | null> {
  const reader = recordsReader(client);
  const writer = recordsWriter(client);
  const byName = async (name: string, domainValue: string | null): Promise<string> => {
    await lock(client, workspaceId, `company-name:${name.toLowerCase()}`);
    const existing = await reader.findCompanyByName(name);
    if (existing) return existing.id;
    await admitWrite(client, workspaceId, "record_create");
    const id = await writer.insertCompany(workspaceId, name, domainValue);
    listCompany(c, id, "name", name, true, "created");
    return id;
  };
  const created = async (name: string): Promise<string> => {
    await admitWrite(client, workspaceId, "record_create");
    const id = await writer.insertCompany(workspaceId, name, domain);
    listCompany(c, id, "name", name, false, "created");
    listCompany(c, id, "domain", domain, false, "created");
    return id;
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
      companyId = await created(short);
    } else {
      await lock(client, workspaceId, `company-name:${domain}`);
      const full = await reader.findCompanyByName(domain);
      if (full) {
        if (full.domain === null) {
          if (!c.hook) {
            await admitWrite(client, workspaceId, "internal_write");
            await writer.fillCompanyDomain(full.id, domain);
          }
          listCompany(c, full.id, "domain", domain, false, "fill");
        }
        companyId = full.id;
      } else {
        companyId = await created(domain);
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
      const collector: Collector = {
        hook: input.onWritten !== undefined,
        sender: input.sender ?? address,
        signatureCompany: signature.company,
        written: [],
      };
      const companyFromSignature = isFreeMailDomain(domain);
      return withWorkspace(
        pool,
        workspaceId,
        async (client) => {
          await lock(client, workspaceId, `email:${address}`);
          await lock(client, workspaceId, `domain:${domain}`);
          const reader = recordsReader(client);
          const writer = recordsWriter(client);

          const companyId = await resolveCompany(client, workspaceId, domain, signature.company, collector);

          const listContact = (contactId: string, kind: "created" | "fill", need: { email: boolean; company: boolean; title: boolean }) => {
            const push = (field: string, value: string, quote: string, confidence: number) =>
              collector.written.push({ recordTable: "contacts", recordId: contactId, field, value, quote: clip(quote), kind, confidence });
            if (need.email) push("email", address, collector.sender, 1);
            if (need.company && companyId) {
              if (companyFromSignature) push("companyId", companyId, signature.company ?? collector.sender, 0.8);
              else push("companyId", companyId, collector.sender, 1);
            }
            if (need.title && signature.title) push("title", signature.title, signature.title, 0.8);
          };
          const fill = async (contactId: string) => {
            const current = (await client.query("select email, company_id, title from contacts where id = $1", [contactId])).rows[0] as
              | { email: string | null; company_id: string | null; title: string | null }
              | undefined;
            if (!collector.hook) await admitWrite(client, workspaceId, "internal_write");
            if (!collector.hook) await writer.fillContact(contactId, { email: address, companyId, title: signature.title });
            if (current) {
              listContact(contactId, "fill", { email: current.email === null, company: current.company_id === null, title: current.title === null });
            }
          };
          const finish = async (contactId: string): Promise<Resolved> => {
            if (input.onWritten) await input.onWritten(client, collector.written);
            return { contactId, companyId, written: collector.written };
          };

          const known = await client.query("select contact_id from entity_identities where kind = 'email' and value = $1", [address]);
          let contactId = (known.rows[0] as { contact_id: string } | undefined)?.contact_id ?? null;
          if (contactId) {
            await fill(contactId);
            return finish(contactId);
          }
          const match = await reader.findContactByEmail(address);
          if (match) {
            contactId = match.id;
            await fill(contactId);
          } else {
            await admitWrite(client, workspaceId, "record_create");
            const { first, last } = splitName(input.displayName, local);
            contactId = await writer.insertContact({
              workspaceId,
              firstName: first,
              lastName: last,
              email: address,
              companyId,
              title: signature.title,
            });
            listContact(contactId, "created", { email: true, company: true, title: true });
          }
          await client.query("insert into entity_identities (workspace_id, kind, value, contact_id) values ($1, 'email', $2, $3)", [
            workspaceId,
            address,
            contactId,
          ]);
          return finish(contactId);
        },
        { kind: "system", id: null },
      );
    },
  };
}
