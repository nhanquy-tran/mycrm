-- Reconnecting HubSpot takes over the connection (US-1602): the API may set who connected and when.

grant update (connected_by, connected_at) on hubspot_connections to mycrm_app;

-- owner: import
create function hubspot_sync_state_touch() returns trigger
language plpgsql
security invoker
as $$
begin
  if new.last_error is distinct from old.last_error then
    new.updated_at := now();
  end if;
  return new;
end;
$$;

create trigger hubspot_sync_state_touch before update of last_error on hubspot_sync_state
  for each row execute function hubspot_sync_state_touch();
