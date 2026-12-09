-- factory: no-tenant an identity belongs to a user, who can be in several workspaces; only the definer function reads or writes it
-- owner: workspaces
create table user_identities (
  provider text not null check (provider in ('google')),
  subject text not null check (char_length(subject) between 1 and 255),
  user_id uuid not null references users(id) on delete cascade,
  email text not null,
  created_at timestamptz not null default now(),
  primary key (provider, subject)
);

create index user_identities_user_id_idx on user_identities (user_id);

alter table user_identities enable row level security;
alter table user_identities force row level security;

create policy user_identities_select on user_identities for select to mycrm_app
  using (exists (
    select 1 from public.workspace_members m
    where m.user_id = user_identities.user_id
      and m.workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
  ));

create unique index users_email_lower_key on public.users (lower(email));

create function public.sign_in_with_identity(p_provider text, p_subject text, p_email text, p_name text)
returns table (user_id uuid, workspace_id uuid)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  v_user uuid;
  v_ws uuid;
  v_name text;
  v_label text;
begin
  perform pg_advisory_xact_lock(hashtextextended('identity:' || p_provider || ':' || p_subject, 0));

  select i.user_id into v_user
  from public.user_identities i
  where i.provider = p_provider and i.subject = p_subject;

  if v_user is not null then
    select m.workspace_id into v_ws
    from public.workspace_members m
    where m.user_id = v_user
    order by m.created_at, m.workspace_id
    limit 1;
  else
    v_name := nullif(left(btrim(p_name), 200), '');
    insert into public.users (email, display_name) values (p_email, v_name) returning id into v_user;
    insert into public.user_identities (provider, subject, user_id, email)
      values (p_provider, p_subject, v_user, p_email);
  end if;

  if v_ws is null then
    if v_name is null then
      select nullif(left(btrim(u.display_name), 200), '') into v_name from public.users u where u.id = v_user;
    end if;
    v_label := coalesce(v_name, nullif(split_part(p_email, '@', 1), ''), p_email);
    insert into public.workspaces (name) values (left(v_label || '''s workspace', 100)) returning id into v_ws;
    insert into public.workspace_members (workspace_id, user_id, role) values (v_ws, v_user, 'admin');
  end if;

  return query select v_user, v_ws;
end
$$;

revoke execute on function public.sign_in_with_identity(text, text, text, text) from public;
grant execute on function public.sign_in_with_identity(text, text, text, text) to mycrm_app;
