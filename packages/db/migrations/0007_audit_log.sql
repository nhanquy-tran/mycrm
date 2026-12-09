-- owner: audit
create table audit_events (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  occurred_at timestamptz not null default now(),
  actor_kind text not null check (actor_kind in ('person', 'agent', 'system')),
  actor_id uuid,
  operation text not null check (operation in ('insert', 'update', 'delete')),
  table_name text not null,
  row_id text not null,
  changed_columns text[] not null default '{}',
  check ((actor_kind = 'system') = (actor_id is null))
);

create index audit_events_workspace_time on audit_events (workspace_id, occurred_at desc, id desc);

alter table audit_events enable row level security;
alter table audit_events force row level security;

create policy audit_events_select on audit_events for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

create policy audit_events_insert on audit_events for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert on audit_events to mycrm_app;
revoke update, delete, truncate on audit_events from public, mycrm_app;

create function public.audit_events_refuse_change()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  raise exception using errcode = 'P0001', message = 'audit_events is append-only';
end
$$;

create trigger audit_events_no_update_delete
  before update or delete on audit_events
  for each row execute function public.audit_events_refuse_change();

create trigger audit_events_no_truncate
  before truncate on audit_events
  for each statement execute function public.audit_events_refuse_change();

create function public.audit_row_change()
returns trigger
language plpgsql security invoker set search_path = ''
as $$
declare
  v_row jsonb;
  v_old jsonb;
  v_kind text := nullif(current_setting('app.actor_kind', true), '');
  v_actor text := nullif(current_setting('app.actor_id', true), '');
  v_changed text[];
begin
  if v_kind is null then
    if current_user = 'mycrm_app' then
      raise exception using errcode = 'P0001', message = 'audit actor not set';
    end if;
    v_kind := 'system';
    v_actor := null;
  end if;

  if tg_op = 'DELETE' then
    v_row := to_jsonb(old);
    v_changed := '{}';
  elsif tg_op = 'INSERT' then
    v_row := to_jsonb(new);
    select coalesce(array_agg(e.key order by e.key), '{}') into v_changed
    from jsonb_each(v_row) e where e.value <> 'null'::jsonb;
  else
    v_row := to_jsonb(new);
    v_old := to_jsonb(old);
    select coalesce(array_agg(e.key order by e.key), '{}') into v_changed
    from jsonb_each(v_row) e where e.value is distinct from v_old -> e.key;
  end if;

  insert into public.audit_events (workspace_id, actor_kind, actor_id, operation, table_name, row_id, changed_columns)
  values (
    (v_row ->> tg_argv[1])::uuid,
    v_kind,
    v_actor::uuid,
    lower(tg_op),
    tg_table_name,
    v_row ->> tg_argv[0],
    v_changed
  );
  return null;
end
$$;

create trigger audit_row_change after insert or update or delete on workspaces
  for each row execute function public.audit_row_change('id', 'id');
create trigger audit_row_change after insert or update or delete on workspace_members
  for each row execute function public.audit_row_change('user_id', 'workspace_id');
create trigger audit_row_change after insert or update or delete on invitations
  for each row execute function public.audit_row_change('id', 'workspace_id');
