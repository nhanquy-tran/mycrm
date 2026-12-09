-- owner: capture
create index capture_items_retryable_held_idx
  on capture_items (workspace_id, received_at)
  where status = 'held' and kind is null
    and (held_reason is null or held_reason not in ('sender', 'thread', 'input_invalid'));

-- owner: capture
create function public.list_held_workspaces()
returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select distinct workspace_id
  from public.capture_items
  where status = 'held' and kind is null
    and (held_reason is null or held_reason not in ('sender', 'thread', 'input_invalid'))
  order by workspace_id
$$;

revoke execute on function public.list_held_workspaces() from public;
grant execute on function public.list_held_workspaces() to mycrm_app;
