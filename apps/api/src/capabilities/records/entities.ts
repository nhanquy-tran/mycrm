import type pg from "pg";
import type { ContactView } from "@mycrm/shared";
import { moveCustomValues } from "../customisation";
import { CONTACT_COLUMNS, contactView, type Row } from "./helpers";

type Queryable = Pick<pg.PoolClient, "query">;

export type ContactMatch = { id: string; companyId: string | null };
export type CompanyMatch = { id: string; domain: string | null };
export type DuplicateContact = {
  id: string;
  firstName: string;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  companyId: string | null;
};
export type DuplicatePair = { a: DuplicateContact; b: DuplicateContact };

// every column that links to contacts and that mergeContacts moves to the kept contact
export const CONTACT_LINKS: readonly { table: string; column: string }[] = [
  { table: "deals", column: "contact_id" },
  { table: "tasks", column: "contact_id" },
  { table: "notes", column: "contact_id" },
];

const orNull = (v: unknown): string | null => (typeof v === "string" ? v : null);
const dup = (r: Record<string, unknown>, p: "a" | "b"): DuplicateContact => ({
  id: String(r[`${p}_id`]),
  firstName: String(r[`${p}_first`]),
  lastName: orNull(r[`${p}_last`]),
  email: orNull(r[`${p}_email`]),
  phone: orNull(r[`${p}_phone`]),
  companyId: orNull(r[`${p}_company`]),
});

const KEYS = `
  select id, company_id, first_name, last_name, email, phone,
    nullif(lower(btrim(email)), '') as email_key,
    nullif(lower(btrim(regexp_replace(concat_ws(' ', first_name, last_name), '\\s+', ' ', 'g'))), '') as name_key,
    nullif(lower(split_part(btrim(email), '@', 2)), '') as domain_key,
    case when length(regexp_replace(coalesce(phone, ''), '\\D', '', 'g')) >= 7 then regexp_replace(phone, '\\D', '', 'g') end as phone_key
  from contacts`;
const AFTER = "($1::uuid is null or (a.id, b.id) > ($1::uuid, $2::uuid))";
const branch = (on: string): string => `select a.id as a_id, b.id as b_id from k a join k b on ${on} and a.id < b.id where ${AFTER}`;
const PAIRS = [
  branch("a.email_key = b.email_key"),
  branch("a.name_key = b.name_key and a.company_id = b.company_id"),
  branch("a.name_key = b.name_key and a.domain_key = b.domain_key"),
  branch("a.phone_key = b.phone_key"),
].join(" union ");
const PAIR_SQL = `
  with k as (${KEYS}),
  p as (${PAIRS} order by a_id, b_id limit $3)
  select p.a_id, p.b_id,
    a.first_name as a_first, a.last_name as a_last, a.email as a_email, a.phone as a_phone, a.company_id as a_company,
    b.first_name as b_first, b.last_name as b_last, b.email as b_email, b.phone as b_phone, b.company_id as b_company
  from p join contacts a on a.id = p.a_id join contacts b on b.id = p.b_id
  order by p.a_id, p.b_id`;

export type NewContact = {
  workspaceId: string;
  firstName: string;
  lastName: string | null;
  email: string;
  companyId: string | null;
  title: string | null;
};

export function recordsReader(client: Queryable) {
  return {
    async findContactByEmail(email: string): Promise<ContactMatch | null> {
      const r = await client.query(
        `select id, company_id from contacts where lower(btrim(email)) = $1 order by created_at, id limit 1`,
        [email],
      );
      const row = r.rows[0] as { id: string; company_id: string | null } | undefined;
      return row ? { id: row.id, companyId: row.company_id } : null;
    },
    // distinct candidate duplicate pairs in keyset pages ordered by (contact_a, contact_b)
    async duplicatePairs(after: [string, string] | null, limit: number): Promise<DuplicatePair[]> {
      const r = await client.query(PAIR_SQL, [after?.[0] ?? null, after?.[1] ?? null, limit]);
      return (r.rows as Record<string, unknown>[]).map((row) => ({ a: dup(row, "a"), b: dup(row, "b") }));
    },
    async contactsByIds(ids: string[]): Promise<ContactView[]> {
      const r = await client.query(`select ${CONTACT_COLUMNS} from contacts where id = any($1::uuid[])`, [ids]);
      return (r.rows as Row[]).map(contactView);
    },
    // locks the rows in id order and returns the ids that exist
    async lockContacts(ids: string[]): Promise<string[]> {
      const r = await client.query("select id from contacts where id = any($1::uuid[]) order by id for update", [ids]);
      return (r.rows as { id: string }[]).map((x) => x.id);
    },
    async findCompanyByDomain(domain: string): Promise<CompanyMatch | null> {
      const r = await client.query(
        `select id, domain from companies where lower(btrim(domain)) = $1 order by created_at, id limit 1`,
        [domain],
      );
      return (r.rows[0] as CompanyMatch | undefined) ?? null;
    },
    async findCompanyByName(name: string): Promise<CompanyMatch | null> {
      const r = await client.query(`select id, domain from companies where lower(name) = lower($1) order by created_at, id limit 1`, [name]);
      return (r.rows[0] as CompanyMatch | undefined) ?? null;
    },
  };
}

export function recordsWriter(client: Queryable) {
  return {
    async insertContact(c: NewContact): Promise<string> {
      const r = await client.query(
        `insert into contacts (workspace_id, first_name, last_name, email, company_id, title)
         values ($1, $2, $3, $4, $5, $6) returning id`,
        [c.workspaceId, c.firstName, c.lastName, c.email, c.companyId, c.title],
      );
      return String((r.rows[0] as { id: string }).id);
    },
    async insertCompany(workspaceId: string, name: string, domain: string | null): Promise<string> {
      const r = await client.query(`insert into companies (workspace_id, name, domain) values ($1, $2, $3) returning id`, [
        workspaceId,
        name,
        domain,
      ]);
      return String((r.rows[0] as { id: string }).id);
    },
    // fills only columns that are null: a person's edit wins
    async fillContact(id: string, v: { email: string | null; companyId: string | null; title: string | null }): Promise<void> {
      await client.query(
        `update contacts set email = coalesce(email, $2), company_id = coalesce(company_id, $3), title = coalesce(title, $4), updated_at = now()
         where id = $1 and ((email is null and $2::text is not null) or (company_id is null and $3::uuid is not null) or (title is null and $4::text is not null))`,
        [id, v.email, v.companyId, v.title],
      );
    },
    // moves every link of the dropped contact to the kept one, then deletes it; never relies on a cascade
    async mergeContacts(keepId: string, dropId: string): Promise<void> {
      for (const l of CONTACT_LINKS) {
        await client.query(`update ${l.table} set ${l.column} = $1 where ${l.column} = $2`, [keepId, dropId]);
      }
      await moveCustomValues(client, "contacts", dropId, keepId);
      await client.query("delete from contacts where id = $1", [dropId]);
    },
    async fillCompanyDomain(id: string, domain: string): Promise<void> {
      await client.query(`update companies set domain = $2, updated_at = now() where id = $1 and domain is null`, [id, domain]);
    },
  };
}
