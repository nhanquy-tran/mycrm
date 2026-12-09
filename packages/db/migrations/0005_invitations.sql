-- owner: workspaces
create table invitations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and email like '%_@_%'),
  role text not null check (role in ('admin', 'member', 'viewer')),
  token_hash text not null unique,
  invited_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  accepted_by uuid references users(id) on delete set null,
  revoked_at timestamptz
);

create unique index invitations_one_pending on invitations (workspace_id, email)
  where accepted_at is null and revoked_at is null;

alter table invitations enable row level security;
alter table invitations force row level security;

create policy invitations_select on invitations for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

create policy invitations_insert on invitations for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

create policy invitations_update on invitations for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert on invitations to mycrm_app;
grant update (revoked_at) on invitations to mycrm_app;

create function public.accept_invitation(
  p_workspace_id uuid, p_token_hash text, p_provider text, p_subject text, p_email text, p_name text
)
returns table (user_id uuid, workspace_id uuid)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  v_inv public.invitations%rowtype;
  v_user uuid;
  v_name text;
begin
  select i.* into v_inv
  from public.invitations i
  where i.workspace_id = p_workspace_id and i.token_hash = p_token_hash
  for update;

  if not found or v_inv.accepted_at is not null or v_inv.revoked_at is not null or v_inv.expires_at <= now() then
    raise exception 'invite_invalid';
  end if;
  if lower(btrim(p_email)) <> v_inv.email then
    raise exception 'invite_email_mismatch';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('identity:' || p_provider || ':' || p_subject, 0));

  select ui.user_id into v_user
  from public.user_identities ui
  where ui.provider = p_provider and ui.subject = p_subject;

  if v_user is null then
    v_name := nullif(left(btrim(p_name), 200), '');
    insert into public.users (email, display_name) values (v_inv.email, v_name) returning id into v_user;
    insert into public.user_identities (provider, subject, user_id, email)
      values (p_provider, p_subject, v_user, v_inv.email);
  end if;

  insert into public.workspace_members (workspace_id, user_id, role)
    values (v_inv.workspace_id, v_user, v_inv.role)
    on conflict do nothing;

  update public.invitations i set accepted_at = now(), accepted_by = v_user where i.id = v_inv.id;

  return query select v_user, v_inv.workspace_id;
end
$$;

revoke execute on function public.accept_invitation(uuid, text, text, text, text, text) from public;
grant execute on function public.accept_invitation(uuid, text, text, text, text, text) to mycrm_app;
