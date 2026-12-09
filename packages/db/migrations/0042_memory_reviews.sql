-- owner: memory
create table memory_reviews (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  week_start date not null,
  status text not null check (status in ('running', 'done', 'skipped', 'failed')),
  attempts int not null default 1 check (attempts >= 1),
  proposed int not null default 0 check (proposed >= 0),
  code text check (code is null or code ~ '^[a-z0-9_]{1,40}$'),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (workspace_id, week_start)
);

alter table memory_reviews enable row level security;
alter table memory_reviews force row level security;

create policy memory_reviews_select on memory_reviews for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy memory_reviews_insert on memory_reviews for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy memory_reviews_update on memory_reviews for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert on memory_reviews to mycrm_app;
grant update (status, attempts, proposed, code, started_at, finished_at) on memory_reviews to mycrm_app;

create trigger audit_row_change after insert or update or delete on memory_reviews
  for each row execute function public.audit_row_change('id', 'workspace_id');

-- owner: memory
create function public.list_review_workspaces(week date)
returns setof uuid
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not coalesce((select rolsuper or rolbypassrls from pg_catalog.pg_roles where rolname = current_user), false) then
    raise exception 'list_review_workspaces: owner must bypass RLS' using errcode = '42501';
  end if;
  return query
    select w.id
    from public.workspaces w
    left join public.memory_reviews r on r.workspace_id = w.id and r.week_start = week
    where r.id is null
       or (r.attempts < 3
           and ((r.status = 'failed' and r.finished_at < now() - interval '1 hour')
             or (r.status = 'running' and r.started_at < now() - interval '10 minutes')))
    order by w.id
    limit 10;
end;
$$;

revoke execute on function public.list_review_workspaces(date) from public;
grant execute on function public.list_review_workspaces(date) to mycrm_app;
