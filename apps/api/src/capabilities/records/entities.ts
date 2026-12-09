import type pg from "pg";

type Queryable = Pick<pg.PoolClient, "query">;

export type ContactMatch = { id: string; companyId: string | null };
export type CompanyMatch = { id: string; domain: string | null };

// stub for ENT-35: the developer lists every column that links to contacts and that mergeContacts moves
export const CONTACT_LINKS: readonly { table: string; column: string }[] = [];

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
    async fillCompanyDomain(id: string, domain: string): Promise<void> {
      await client.query(`update companies set domain = $2, updated_at = now() where id = $1 and domain is null`, [id, domain]);
    },
  };
}
