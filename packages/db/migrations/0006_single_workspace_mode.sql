create or replace function public.sign_in_with_identity(p_provider text, p_subject text, p_email text, p_name text)
returns table (user_id uuid, workspace_id uuid)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  v_user uuid;
  v_ws uuid;
  v_name text;
  v_label text;
  v_mode text := nullif(current_setting('app.mode', true), '');
begin
  if v_mode is null or v_mode not in ('single', 'multi') then
    raise exception using errcode = 'P0001', message = 'mode_not_set';
  end if;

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
  end if;

  if v_ws is null and v_mode = 'single' then
    perform pg_advisory_xact_lock(hashtextextended('mycrm:single-workspace', 0));
    if exists (select 1 from public.workspaces) then
      raise exception using errcode = 'P0001', message = 'signups_closed';
    end if;
  end if;

  if v_user is null then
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
