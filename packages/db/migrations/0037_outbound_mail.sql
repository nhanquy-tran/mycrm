-- Outbound mail outbox (US-0704): approval queues a row; a later worker sends it.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conrelid = 'public.proposals'::regclass and conname = 'proposals_id_workspace_key'
  ) then
    alter table proposals add constraint proposals_id_workspace_key unique (id, workspace_id);
  end if;
end
$$;

-- owner: decisions
create table outbound_mail (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  proposal_id uuid not null unique,
  from_user_id uuid references users(id) on delete set null,
  to_emails text[] not null check (cardinality(to_emails) between 1 and 5),
  subject text,
  body text,
  status text not null default 'awaiting' check (status in ('awaiting', 'queued', 'sending', 'sent', 'failed')),
  attempts int not null default 0,
  error_code text check (error_code is null or (error_code ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(error_code) <= 64)),
  created_at timestamptz not null default now(),
  queued_at timestamptz,
  sent_at timestamptz,
  finished_at timestamptz,
  foreign key (proposal_id, workspace_id) references proposals (id, workspace_id) on delete cascade,
  check ((finished_at is not null) = (status in ('sent', 'failed'))),
  check (status in ('sent', 'failed') or (subject is not null and body is not null))
);

create index outbound_mail_queue on outbound_mail (workspace_id, queued_at, id) where status in ('queued', 'sending');
create index outbound_mail_awaiting on outbound_mail (workspace_id) where status = 'awaiting';
create index outbound_mail_text on outbound_mail (workspace_id, finished_at) where subject is not null or body is not null;

alter table outbound_mail enable row level security;
alter table outbound_mail force row level security;

create policy outbound_mail_select on outbound_mail for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy outbound_mail_insert on outbound_mail for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy outbound_mail_update on outbound_mail for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert on outbound_mail to mycrm_app;
grant update (status, attempts, queued_at, sent_at, finished_at, error_code, subject, body) on outbound_mail to mycrm_app;

create function outbound_mail_guard_transition() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.proposal_id is distinct from old.proposal_id
     or new.to_emails is distinct from old.to_emails
     or new.created_at is distinct from old.created_at then
    raise exception 'outbound_mail: only status, counters, times, error_code and text blanking may change' using errcode = '23514';
  end if;

  if new.status is distinct from old.status then
    if new.from_user_id is distinct from old.from_user_id then
      raise exception 'outbound_mail: the sender is fixed' using errcode = '23514';
    end if;
    if not (
      (old.status = 'awaiting' and new.status in ('queued', 'failed'))
      or (old.status = 'queued' and new.status in ('sending', 'failed'))
      or (old.status = 'sending' and new.status in ('sent', 'failed'))
    ) then
      raise exception 'outbound_mail: transition % -> % is not allowed', old.status, new.status using errcode = '23514';
    end if;
    return new;
  end if;

  if new.from_user_id is distinct from old.from_user_id then
    if old.from_user_id is not null and new.from_user_id is null
       and (to_jsonb(new) - 'from_user_id') = (to_jsonb(old) - 'from_user_id') then
      return new;
    end if;
    raise exception 'outbound_mail: the sender is fixed' using errcode = '23514';
  end if;

  if old.status in ('sent', 'failed')
     and new.subject is null and new.body is null
     and (to_jsonb(new) - 'subject' - 'body') = (to_jsonb(old) - 'subject' - 'body') then
    return new;
  end if;

  raise exception 'outbound_mail: a same-status update is allowed only to blank the text of a finished row' using errcode = '23514';
end;
$$;

create trigger outbound_mail_guard_transition before update on outbound_mail
  for each row execute function outbound_mail_guard_transition();

create trigger audit_row_change after insert or update or delete on outbound_mail
  for each row execute function public.audit_row_change('id', 'workspace_id');

-- owner: connections
create function public.mailbox_has_scope(workspace_id uuid, user_id uuid, scope text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select true
    from public.mailbox_connections c
    join public.workspace_members m on m.workspace_id = c.workspace_id and m.user_id = c.user_id
    where $1 is not null
      and $1 = nullif(current_setting('app.workspace_id', true), '')::uuid
      and c.workspace_id = $1
      and c.user_id = $2
      and c.provider = 'google'
      and c.status = 'active'
      and $3 = any (c.scopes)
    limit 1
  ), false)
$$;

revoke execute on function public.mailbox_has_scope(uuid, uuid, text) from public;
grant execute on function public.mailbox_has_scope(uuid, uuid, text) to mycrm_app;
