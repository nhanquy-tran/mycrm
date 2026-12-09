-- owner: decisions
create table proposals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  action_class text not null check (action_class in ('read', 'internal_write', 'record_create', 'merge', 'stage_move', 'external_send', 'delete', 'settings')),
  payload jsonb not null default '{}',
  summary text not null check (length(btrim(summary)) > 0),
  source_type text not null check (source_type in ('message', 'event', 'transcript', 'note', 'instruction')),
  source_id text not null check (length(btrim(source_id)) > 0),
  evidence_quote text not null check (length(btrim(evidence_quote)) > 0),
  dedupe_key text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'done', 'undone')),
  created_at timestamptz not null default now(),
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  reject_reason text,
  check (
    source_type <> 'instruction'
    or (source_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' and char_length(evidence_quote) <= 500)
  ),
  check (reject_reason is null or (reject_reason ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(reject_reason) <= 64)),
  check (reject_reason is null or status = 'rejected')
);

create unique index proposals_dedupe_key on proposals (workspace_id, dedupe_key);
create index proposals_inbox on proposals (workspace_id, status, created_at desc, id desc);

alter table proposals enable row level security;
alter table proposals force row level security;

create policy proposals_select on proposals for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy proposals_insert on proposals for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy proposals_update on proposals for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert on proposals to mycrm_app;
grant update (status, decided_by, decided_at, reject_reason) on proposals to mycrm_app;

create function proposals_guard_transition() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.action_class is distinct from old.action_class
     or new.payload is distinct from old.payload
     or new.summary is distinct from old.summary
     or new.source_type is distinct from old.source_type
     or new.source_id is distinct from old.source_id
     or new.evidence_quote is distinct from old.evidence_quote
     or new.dedupe_key is distinct from old.dedupe_key
     or new.created_at is distinct from old.created_at then
    raise exception 'proposals: only status, decided_by, decided_at and reject_reason may change' using errcode = '23514';
  end if;

  if new.status is distinct from old.status then
    if not ((old.status = 'pending' and new.status in ('approved', 'rejected')) or (old.status = 'approved' and new.status = 'done')) then
      raise exception 'proposals: transition % -> % is not allowed', old.status, new.status using errcode = '23514';
    end if;
    if old.status = 'pending' and (new.decided_by is null or new.decided_at is null) then
      raise exception 'proposals: a decision needs decided_by and decided_at' using errcode = '23514';
    end if;
    if new.reject_reason is not null and not (old.status = 'pending' and new.status = 'rejected') then
      raise exception 'proposals: reject_reason is set only when a pending proposal is rejected' using errcode = '23514';
    end if;
    if old.status <> 'pending' and (new.decided_at is distinct from old.decided_at or new.decided_by is distinct from old.decided_by) then
      raise exception 'proposals: a decision is fixed once made' using errcode = '23514';
    end if;
  elsif old.status <> 'pending' then
    if new.decided_at is distinct from old.decided_at
       or (new.decided_by is distinct from old.decided_by and new.decided_by is not null)
       or new.reject_reason is distinct from old.reject_reason then
      raise exception 'proposals: a decision is fixed once made' using errcode = '23514';
    end if;
  elsif new.decided_by is distinct from old.decided_by
     or new.decided_at is distinct from old.decided_at
     or new.reject_reason is distinct from old.reject_reason then
    raise exception 'proposals: a pending proposal has no decision yet' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger proposals_guard_transition before update on proposals
  for each row execute function proposals_guard_transition();

create trigger audit_row_change after insert or update or delete on proposals
  for each row execute function public.audit_row_change('id', 'workspace_id');
