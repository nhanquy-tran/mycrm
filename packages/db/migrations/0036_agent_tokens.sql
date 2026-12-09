-- owner: agent-surface
create table agent_tokens (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  name text not null check (name = btrim(name) and length(name) between 1 and 80),
  scopes text[] not null check (cardinality(scopes) > 0 and scopes <@ array['read', 'draft', 'write', 'send']),
  token_hash text not null unique,
  prefix text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null check (expires_at > created_at),
  revoked_at timestamptz
);

create index agent_tokens_owner_idx on agent_tokens (workspace_id, user_id, created_at desc, id desc);

alter table agent_tokens enable row level security;
alter table agent_tokens force row level security;

create policy agent_tokens_select on agent_tokens for select to mycrm_app
  using (
    workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
    and (
      (
        current_setting('app.actor_kind', true) = 'person'
        and (
          user_id = nullif(current_setting('app.actor_id', true), '')::uuid
          or exists (
            select 1 from public.workspace_members m
            where m.workspace_id = agent_tokens.workspace_id
              and m.user_id = nullif(current_setting('app.actor_id', true), '')::uuid
              and m.role = 'admin'
          )
        )
      )
      or (
        current_setting('app.actor_kind', true) = 'agent'
        and id = nullif(current_setting('app.actor_id', true), '')::uuid
      )
    )
  );

create policy agent_tokens_insert on agent_tokens for insert to mycrm_app
  with check (
    workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
    and current_setting('app.actor_kind', true) = 'person'
    and user_id = nullif(current_setting('app.actor_id', true), '')::uuid
    and exists (
      select 1 from public.workspace_members m
      where m.workspace_id = agent_tokens.workspace_id
        and m.user_id = agent_tokens.user_id
        and m.role in ('admin', 'member')
    )
  );

create policy agent_tokens_update on agent_tokens for update to mycrm_app
  using (
    workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
    and current_setting('app.actor_kind', true) = 'person'
    and revoked_at is null
    and (
      user_id = nullif(current_setting('app.actor_id', true), '')::uuid
      or exists (
        select 1 from public.workspace_members m
        where m.workspace_id = agent_tokens.workspace_id
          and m.user_id = nullif(current_setting('app.actor_id', true), '')::uuid
          and m.role = 'admin'
      )
    )
  )
  with check (
    workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
    and current_setting('app.actor_kind', true) = 'person'
    and revoked_at is not null
    and revoked_at <= now()
    and (
      user_id = nullif(current_setting('app.actor_id', true), '')::uuid
      or exists (
        select 1 from public.workspace_members m
        where m.workspace_id = agent_tokens.workspace_id
          and m.user_id = nullif(current_setting('app.actor_id', true), '')::uuid
          and m.role = 'admin'
      )
    )
  );

grant select, insert on agent_tokens to mycrm_app;
grant update (revoked_at) on agent_tokens to mycrm_app;

create trigger audit_row_change after insert or update or delete on agent_tokens
  for each row execute function public.audit_row_change('id', 'workspace_id');

create function public.agent_token_lookup(p_hash text)
returns table (token_id uuid, workspace_id uuid, user_id uuid, scopes text[])
language sql stable security definer set search_path = ''
as $$
  select t.id, t.workspace_id, t.user_id, t.scopes
  from public.agent_tokens t
  join public.workspace_members m on m.workspace_id = t.workspace_id and m.user_id = t.user_id
  where t.token_hash = p_hash
    and t.revoked_at is null
    and t.expires_at > now()
    and t.created_at >= m.created_at
$$;

revoke execute on function public.agent_token_lookup(text) from public;
grant execute on function public.agent_token_lookup(text) to mycrm_app;
