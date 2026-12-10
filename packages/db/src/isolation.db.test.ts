import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkIsolation, requireDatabaseUrl, tenantTables, type Finding, type IsolationFixtures } from "./testing";

const url = requireDatabaseUrl(process.env);

const ensureWorkspace = (c: pg.PoolClient, id: string) =>
  c.query("insert into workspaces (id, name) values ($1, 'Isolation') on conflict (id) do nothing", [id]);

const ensureMember = async (c: pg.PoolClient, workspaceId: string): Promise<string> => {
  await ensureWorkspace(c, workspaceId);
  const userId = randomUUID();
  await c.query("insert into users (id, email) values ($1, $2)", [userId, `${userId}@t.test`]);
  await c.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')", [workspaceId, userId]);
  return userId;
};

// One fixture per tenant table, inserted as the owner; later changes add their own entry here.
const fixtures: IsolationFixtures = {
  workspace_members: async (c, workspaceId) => [workspaceId, await ensureMember(c, workspaceId)],
  sessions: async (c, workspaceId) => {
    const userId = await ensureMember(c, workspaceId);
    const r = await c.query<{ id: string }>(
      "insert into sessions (workspace_id, user_id, token_hash, expires_at) values ($1, $2, $3, now() + interval '1 day') returning id",
      [workspaceId, userId, randomUUID()],
    );
    return r.rows[0]?.id;
  },
  agent_tokens: async (c, workspaceId) => {
    const userId = await ensureMember(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const r = await c.query<{ id: string }>(
      `insert into agent_tokens (workspace_id, user_id, name, scopes, token_hash, prefix, expires_at)
       values ($1, $2, 'isolation', array['read'], $3, $4, now() + interval '1 day') returning id`,
      [workspaceId, userId, randomUUID(), randomUUID().slice(0, 12)],
    );
    return r.rows[0]?.id;
  },
  audit_events: async (c, workspaceId) => {
    const r = await c.query<{ id: string }>(
      `insert into audit_events (workspace_id, actor_kind, operation, table_name, row_id)
       values ($1, 'system', 'insert', 'workspaces', $1::uuid::text) returning id`,
      [workspaceId],
    );
    return r.rows[0]?.id;
  },
  ai_budgets: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    await c.query("insert into ai_budgets (workspace_id, monthly_cap_micro_usd) values ($1, 10000000)", [workspaceId]);
    return workspaceId;
  },
  ai_spend_months: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    await c.query(
      "insert into ai_spend_months (workspace_id, month, spent_micro_usd, calls) values ($1, date_trunc('month', now())::date, 1000, 1)",
      [workspaceId],
    );
    return workspaceId;
  },
  ai_egress_log: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const r = await c.query<{ id: string }>(
      `insert into ai_egress_log (workspace_id, call_id, task, purpose, autonomy_class, data_classes, provider, endpoint_host, model, tier_requested, tier_used, actor_kind)
       values ($1, $2, 'summarize', 'isolation fixture', 'suggest', array['note'], 'provider-x', 'host.test', 'model-x', 'small', 'small', 'system') returning id`,
      [workspaceId, randomUUID()],
    );
    return r.rows[0]?.id;
  },
  mailbox_connections: async (c, workspaceId) => {
    const userId = await ensureMember(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const r = await c.query<{ id: string }>(
      `insert into mailbox_connections (workspace_id, user_id, provider, account_email, scopes, refresh_token_ciphertext)
       values ($1, $2, 'google', $3, array['gmail.readonly'], 'v1.a.b.c') returning id`,
      [workspaceId, userId, `${randomUUID()}@t.test`],
    );
    return r.rows[0]?.id;
  },
  hubspot_connections: async (c, workspaceId) => {
    const userId = await ensureMember(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const r = await c.query<{ id: string }>(
      `insert into hubspot_connections (workspace_id, hub_id, scopes, token_ciphertext, connected_by)
       values ($1, '123', array['crm.objects.contacts.read'], 'v1.a.b.c', $2) returning id`,
      [workspaceId, userId],
    );
    return r.rows[0]?.id;
  },
  hubspot_sync_state: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const r = await c.query<{ id: string }>("insert into hubspot_sync_state (workspace_id, object_type) values ($1, 'contacts') returning id", [workspaceId]);
    return r.rows[0]?.id;
  },
  hubspot_links: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const r = await c.query<{ id: string }>(
      "insert into hubspot_links (workspace_id, object_type, hubspot_id, record_id) values ($1, 'contacts', '100001', gen_random_uuid()) returning id",
      [workspaceId],
    );
    return r.rows[0]?.id;
  },
  onboarding_backfills: async (c, workspaceId) => {
    const userId = await ensureMember(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const conn = await c.query<{ id: string }>(
      `insert into mailbox_connections (workspace_id, user_id, provider, account_email, scopes, refresh_token_ciphertext)
       values ($1, $2, 'google', $3, array['gmail.readonly'], 'v1.a.b.c')
       on conflict (workspace_id, user_id, provider) do update set updated_at = now() returning id`,
      [workspaceId, userId, `${randomUUID()}@t.test`],
    );
    const r = await c.query<{ id: string }>(
      `insert into onboarding_backfills (workspace_id, user_id, connection_id, account_email, window_start, status)
       values ($1, $2, $3, $4, now() - interval '90 days', 'running') returning id`,
      [workspaceId, userId, conn.rows[0]?.id, `${randomUUID()}@t.test`],
    );
    return r.rows[0]?.id;
  },
  ai_provider_settings: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    await c.query(
      `insert into ai_provider_settings (workspace_id, kind, base_url, model_small, model_mid, model_large, api_key_ciphertext)
       values ($1, 'openai-compatible', 'https://llm.example.test/v1', 's', 'm', 'l', 'v1.a.b.c')`,
      [workspaceId],
    );
    return workspaceId;
  },
  companies: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    const r = await c.query<{ id: string }>("insert into companies (workspace_id, name) values ($1, $2) returning id", [
      workspaceId,
      `Co ${randomUUID()}`,
    ]);
    return r.rows[0]?.id;
  },
  capture_items: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const r = await c.query<{ id: string }>(
      "insert into capture_items (workspace_id, source_id, sender) values ($1, $2, 'iso@t.test') returning id",
      [workspaceId, randomUUID()],
    );
    return r.rows[0]?.id;
  },
  deal_threads: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const sourceId = randomUUID();
    await c.query("insert into capture_items (workspace_id, source_id, sender) values ($1, $2, 'iso@t.test')", [workspaceId, sourceId]);
    const r = await c.query<{ id: string }>(
      "insert into deal_threads (workspace_id, source_id, state) values ($1, $2, 'none') returning id",
      [workspaceId, sourceId],
    );
    return r.rows[0]?.id;
  },
  stage_checks: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const sourceId = randomUUID();
    await c.query("insert into capture_items (workspace_id, source_id, sender) values ($1, $2, 'iso@t.test')", [workspaceId, sourceId]);
    const deal = await c.query<{ id: string }>("insert into deals (workspace_id, name) values ($1, 'Iso deal') returning id", [workspaceId]);
    const r = await c.query<{ id: string }>(
      "insert into stage_checks (workspace_id, source_id, deal_id, outcome) values ($1, $2, $3, 'none') returning id",
      [workspaceId, sourceId, deal.rows[0]?.id],
    );
    return r.rows[0]?.id;
  },
  capture_exclusions: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const r = await c.query<{ id: string }>(
      "insert into capture_exclusions (workspace_id, kind, value) values ($1, 'domain', $2) returning id",
      [workspaceId, `${randomUUID()}.test`],
    );
    return r.rows[0]?.id;
  },
  capture_sync_state: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const r = await c.query<{ id: string }>(
      "insert into capture_sync_state (workspace_id, account_email, channel, cursor) values ($1, $2, 'gmail', '1') returning id",
      [workspaceId, `${randomUUID()}@t.test`],
    );
    return r.rows[0]?.id;
  },
  capture_calendar_events: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const r = await c.query<{ id: string }>(
      "insert into capture_calendar_events (workspace_id, account_email, source_id, status, summary, starts_at, ends_at) values ($1, $2, $3, 'confirmed', 's', now(), now()) returning id",
      [workspaceId, `${randomUUID()}@t.test`, randomUUID()],
    );
    return r.rows[0]?.id;
  },
  contacts: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    const r = await c.query<{ id: string }>("insert into contacts (workspace_id, first_name) values ($1, 'Isolation') returning id", [
      workspaceId,
    ]);
    return r.rows[0]?.id;
  },
  merge_suggestions: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const ids = await c.query<{ id: string }>(
      "insert into contacts (workspace_id, first_name) values ($1, 'Iso'), ($1, 'Iso') returning id",
      [workspaceId],
    );
    const [x, y] = ids.rows.map((r) => r.id).sort();
    const r = await c.query<{ id: string }>(
      "insert into merge_suggestions (workspace_id, contact_a, contact_b, score, reason) values ($1, $2, $3, 95, 'same_email') returning id",
      [workspaceId, x, y],
    );
    return r.rows[0]?.id;
  },
  entity_identities: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    const k = await c.query<{ id: string }>("insert into contacts (workspace_id, first_name, email) values ($1, 'Iso', $2) returning id", [
      workspaceId,
      `${randomUUID()}@t.test`,
    ]);
    const r = await c.query<{ id: string }>(
      "insert into entity_identities (workspace_id, kind, value, contact_id) values ($1, 'email', $2, $3) returning id",
      [workspaceId, `${randomUUID()}@t.test`, k.rows[0]?.id],
    );
    return r.rows[0]?.id;
  },
  field_values: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const r = await c.query<{ id: string }>(
      `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
       values ($1, 'contacts', $2, 'email', 'a@t.test', 'message', 'm-1', 'q', 'model-x', 'task-x', 0.5) returning id`,
      [workspaceId, randomUUID()],
    );
    return r.rows[0]?.id;
  },
  review_items: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const r = await c.query<{ id: string }>(
      `insert into review_items (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
       values ($1, 'contacts', $2, 'email', 'a@t.test', 'message', 'm-1', 'q', 'model-x', 'task-x', 0.5) returning id`,
      [workspaceId, randomUUID()],
    );
    return r.rows[0]?.id;
  },
  person_edits: async (c, workspaceId) => {
    const userId = await ensureMember(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const r = await c.query<{ id: string }>(
      `insert into person_edits (workspace_id, record_table, record_id, field, value, edited_by)
       values ($1, 'contacts', $2, 'phone', '+49 30 1234', $3) returning id`,
      [workspaceId, randomUUID(), userId],
    );
    return r.rows[0]?.id;
  },
  pipeline_stages: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    const r = await c.query<{ id: string }>("insert into pipeline_stages (workspace_id, name) values ($1, $2) returning id", [
      workspaceId,
      `Stage ${randomUUID()}`,
    ]);
    return r.rows[0]?.id;
  },
  deals: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    const r = await c.query<{ id: string }>("insert into deals (workspace_id, name) values ($1, 'Isolation deal') returning id", [
      workspaceId,
    ]);
    return r.rows[0]?.id;
  },
  tasks: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    const d = await c.query<{ id: string }>("insert into deals (workspace_id, name) values ($1, 'Isolation deal') returning id", [
      workspaceId,
    ]);
    const r = await c.query<{ id: string }>(
      "insert into tasks (workspace_id, title, deal_id) values ($1, 'Isolation task', $2) returning id",
      [workspaceId, d.rows[0]?.id],
    );
    return r.rows[0]?.id;
  },
  notes: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    const d = await c.query<{ id: string }>("insert into deals (workspace_id, name) values ($1, 'Isolation deal') returning id", [
      workspaceId,
    ]);
    const r = await c.query<{ id: string }>(
      "insert into notes (workspace_id, body, deal_id) values ($1, 'Isolation note', $2) returning id",
      [workspaceId, d.rows[0]?.id],
    );
    return r.rows[0]?.id;
  },
  saved_views: async (c, workspaceId) => {
    const userId = await ensureMember(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const r = await c.query<{ id: string }>(
      "insert into saved_views (workspace_id, user_id, entity, name) values ($1, $2, 'contacts', $3) returning id",
      [workspaceId, userId, `View ${randomUUID()}`],
    );
    return r.rows[0]?.id;
  },
  facts: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const r = await c.query<{ id: string }>(
      `insert into facts (workspace_id, subject_type, subject_id, predicate, object, valid_from, source)
       values ($1, 'contacts', $2, 'stage', 'Lead', now(), 'person') returning id`,
      [workspaceId, randomUUID()],
    );
    return r.rows[0]?.id;
  },
  invitations: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    const r = await c.query<{ id: string }>(
      "insert into invitations (workspace_id, email, role, token_hash) values ($1, $2, 'member', $3) returning id",
      [workspaceId, `${randomUUID()}@t.test`, randomUUID()],
    );
    return r.rows[0]?.id;
  },
  autonomy_settings: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    await c.query("insert into autonomy_settings (workspace_id, action_class, level) values ($1, 'merge', 'off')", [
      workspaceId,
    ]);
    return "merge";
  },
  custom_field_definitions: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    const r = await c.query<{ id: string }>(
      "insert into custom_field_definitions (workspace_id, object, key, label, type) values ($1, 'contacts', 'tier', 'Tier', 'text') returning id",
      [workspaceId],
    );
    return r.rows[0]?.id;
  },
  custom_field_values: async (c, workspaceId) => {
    const userId = await ensureMember(c, workspaceId);
    const def = await c.query<{ id: string }>(
      "insert into custom_field_definitions (workspace_id, object, key, label, type) values ($1, 'contacts', 'seats', 'Seats', 'text') returning id",
      [workspaceId],
    );
    const r = await c.query<{ id: string }>(
      "insert into custom_field_values (workspace_id, definition_id, record_id, value, updated_by) values ($1, $2, $3, 'gold', $4) returning id",
      [workspaceId, def.rows[0]?.id, randomUUID(), userId],
    );
    return r.rows[0]?.id;
  },
  proposals: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const r = await c.query<{ id: string }>(
      `insert into proposals (workspace_id, action_class, payload, summary, source_type, source_id, evidence_quote)
       values ($1, 'internal_write', '{}', 'Move Acme to won', 'message', $2, 'Please move Acme to won') returning id`,
      [workspaceId, randomUUID()],
    );
    return r.rows[0]?.id;
  },
  outbound_mail: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const p = await c.query<{ id: string }>(
      `insert into proposals (workspace_id, action_class, payload, summary, source_type, source_id, evidence_quote)
       values ($1, 'external_send', '{}', 'Send email', 'message', $2, 'Please write to Ann') returning id`,
      [workspaceId, randomUUID()],
    );
    const r = await c.query<{ id: string }>(
      `insert into outbound_mail (workspace_id, proposal_id, to_emails, subject, body)
       values ($1, $2, array['ann@t.test'], 'Hello', 'Body') returning id`,
      [workspaceId, p.rows[0]?.id],
    );
    return r.rows[0]?.id;
  },
  memory_reviews: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const r = await c.query<{ id: string }>(
      "insert into memory_reviews (workspace_id, week_start, status, attempts) values ($1, date_trunc('week', now())::date, 'done', 1) returning id",
      [workspaceId],
    );
    return r.rows[0]?.id;
  },
  import_batches: async (c, workspaceId) => {
    const userId = await ensureMember(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const r = await c.query<{ id: string }>(
      `insert into import_batches (workspace_id, object, status, mapping, row_count, create_count, update_count, error_count, created_by, expires_at)
       values ($1, 'contacts', 'previewed', '{}', 0, 0, 0, 0, $2, now() + interval '24 hours') returning id`,
      [workspaceId, userId],
    );
    return r.rows[0]?.id;
  },
  import_rows: async (c, workspaceId) => {
    const userId = await ensureMember(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const batch = await c.query<{ id: string }>(
      `insert into import_batches (workspace_id, object, status, mapping, row_count, create_count, update_count, error_count, created_by, expires_at)
       values ($1, 'contacts', 'previewed', '{}', 1, 1, 0, 0, $2, now() + interval '24 hours') returning id`,
      [workspaceId, userId],
    );
    const r = await c.query<{ id: string }>(
      `insert into import_rows (workspace_id, batch_id, row_number, action, data)
       values ($1, $2, 1, 'create', '{"first_name":"Isolation"}') returning id`,
      [workspaceId, batch.rows[0]?.id],
    );
    return r.rows[0]?.id;
  },
  transcripts: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const r = await c.query<{ id: string }>(
      "insert into transcripts (workspace_id, title, format, skipped_count) values ($1, 'Isolation meeting', 'vtt', 0) returning id",
      [workspaceId],
    );
    return r.rows[0]?.id;
  },
  transcript_segments: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const t = await c.query<{ id: string }>(
      "insert into transcripts (workspace_id, title, format, skipped_count) values ($1, 'Isolation meeting', 'vtt', 0) returning id",
      [workspaceId],
    );
    const r = await c.query<{ id: string }>(
      "insert into transcript_segments (workspace_id, transcript_id, position, speaker, start_seconds, text) values ($1, $2, 0, 'Ana', 0, 'Hello') returning id",
      [workspaceId, t.rows[0]?.id],
    );
    return r.rows[0]?.id;
  },
  transcript_summaries: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const t = await c.query<{ id: string }>(
      "insert into transcripts (workspace_id, title, format, skipped_count) values ($1, 'Isolation meeting', 'vtt', 0) returning id",
      [workspaceId],
    );
    const r = await c.query<{ id: string }>(
      "insert into transcript_summaries (workspace_id, transcript_id, status, attempts, points) values ($1, $2, 'done', 0, '[]'::jsonb) returning transcript_id as id",
      [workspaceId, t.rows[0]?.id],
    );
    return r.rows[0]?.id;
  },
  playbook_versions: async (c, workspaceId) => {
    await ensureWorkspace(c, workspaceId);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    const r = await c.query<{ id: string }>(
      "insert into playbook_versions (workspace_id, section, version, body, source) values ($1, 'audience', 1, 'Dentists', 'seed') returning id",
      [workspaceId],
    );
    return r.rows[0]?.id;
  },
};

const show = (f: Finding[]) => f.map((x) => `${x.table} [${x.check}] ${x.detail}`);
const catalogChecks = ["fixture", "allowlist", "rls-enabled", "rls-forced", "policy", "owner", "role"];

describe.skipIf(!url)("workspace isolation (every tenant table in public)", () => {
  let pool: pg.Pool;
  let findings: Finding[];

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url, max: 2 });
    findings = await checkIsolation(pool, { fixtures });
  });

  afterAll(async () => {
    await pool?.end();
  });

  const only = (...checks: string[]) => show(findings.filter((f) => checks.includes(f.check)));

  it("WSP-60 every tenant table in public has a fixture", async () => {
    const tables = await tenantTables(pool);
    expect(tables).toEqual(expect.arrayContaining(["workspace_members", "sessions"]));
    expect(only("fixture", "allowlist")).toEqual([]);
  });

  it("WSP-61 every tenant table in public passes the catalog checks", () => {
    expect(only(...catalogChecks)).toEqual([]);
  });

  it("WSP-62 workspace A cannot read workspace B rows", () => {
    expect(only("select")).toEqual([]);
  });

  it("WSP-63 inserting a row for workspace B is denied", () => {
    expect(only("insert")).toEqual([]);
  });

  it("WSP-64 update and delete of B rows affect nothing", () => {
    expect(only("update", "delete")).toEqual([]);
  });

  it("WSP-64 moving a row to another workspace is denied", () => {
    expect(only("move")).toEqual([]);
  });

  it("WSP-65 unset and empty workspace see nothing", () => {
    expect(only("unset")).toEqual([]);
  });

  it("MEM-44 other workspaces and no context see nothing, writes are audited", async () => {
    const a = randomUUID();
    const b = randomUUID();
    const admin = randomUUID();
    const owner = await pool.connect();
    try {
      await owner.query("begin");
      await owner.query("select set_config('app.actor_kind', 'system', true)");
      for (const ws of [a, b]) {
        await ensureWorkspace(owner, ws);
        await owner.query(
          "insert into playbook_versions (workspace_id, section, version, body, source) values ($1, 'audience', 1, 'Dentists', 'seed')",
          [ws],
        );
      }
      await owner.query("insert into users (id, email) values ($1, $2)", [admin, `${admin}@t.test`]);
      await owner.query("commit");
    } finally {
      owner.release();
    }
    try {
      const asApp = async <T>(ws: string | null, fn: (c: pg.PoolClient) => Promise<T>, actor = false): Promise<T> => {
        const c = await pool.connect();
        try {
          await c.query("begin");
          await c.query("set local role mycrm_app");
          if (ws) await c.query("select set_config('app.workspace_id', $1, true)", [ws]);
          if (actor) await c.query("select set_config('app.actor_kind', 'person', true), set_config('app.actor_id', $1, true)", [admin]);
          const out = await fn(c);
          await c.query("commit");
          return out;
        } catch (e) {
          await c.query("rollback");
          throw e;
        } finally {
          c.release();
        }
      };
      const seen = await asApp(a, async (c) => (await c.query("select workspace_id from playbook_versions")).rows as { workspace_id: string }[]);
      expect(seen.length).toBeGreaterThan(0);
      for (const r of seen) expect(r.workspace_id).toBe(a);

      await expect(
        asApp(a, (c) =>
          c.query("insert into playbook_versions (workspace_id, section, version, body, source) values ($1, 'approach', 1, 'x', 'person')", [b]),
        ),
      ).rejects.toMatchObject({ code: "42501" });

      const none = await asApp(null, (c) => c.query("select 1 from playbook_versions"));
      expect(none.rows).toHaveLength(0);

      await asApp(
        a,
        (c) =>
          c.query(
            "insert into playbook_versions (workspace_id, section, version, body, source, actor_id) values ($1, 'audience', 2, 'Private strategy text', 'person', $2)",
            [a, admin],
          ),
        true,
      );
      const audit = (
        await pool.query(
          "select actor_kind, actor_id, row_id, changed_columns::text as cols from audit_events where workspace_id = $1 and table_name = 'playbook_versions' and actor_kind = 'person'",
          [a],
        )
      ).rows as { actor_kind: string; actor_id: string; row_id: string; cols: string }[];
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ actor_kind: "person", actor_id: admin });
      expect(JSON.stringify(audit[0])).not.toContain("Private strategy text");
    } finally {
      await pool.query("delete from workspaces where id = any($1)", [[a, b]]);
      await pool.query("delete from users where id = $1", [admin]);
    }
  });
});
