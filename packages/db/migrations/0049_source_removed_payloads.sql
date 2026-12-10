-- A mailbox purge or a sender exclusion also removes mail text from proposal payloads (US-0302, CAP-80..89).
-- The payload becomes {"kind": <kind>, "sourceRemoved": true}. Existing rows keep their payload until a purge or exclusion.

-- owner: decisions
create function public.decisions_remove_proposal_payloads(source_keys text[])
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  changed integer;
begin
  if not coalesce((select rolsuper or rolbypassrls from pg_catalog.pg_roles where rolname = current_user), false) then
    raise exception 'decisions_remove_proposal_payloads: owner must bypass RLS' using errcode = '42501';
  end if;
  update public.proposals
     set payload = jsonb_build_object('kind', payload->'kind', 'sourceRemoved', true),
         status = case when status = 'pending' then 'rejected' else status end,
         decided_at = case when status = 'pending' then now() else decided_at end,
         reject_reason = case when status = 'pending' then 'source-removed' else reject_reason end
   where workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
     and source_type = 'message'
     and payload->>'sourceRemoved' is null
     and (
       source_id = any(source_keys)
       or (
         case when jsonb_typeof(payload->'items') = 'array'
           then exists (
             select 1 from jsonb_array_elements(payload->'items') as item
              where item->>'sourceId' = any(source_keys)
           )
           else false
         end
       )
     );
  get diagnostics changed = row_count;
  return changed;
end;
$$;

revoke execute on function public.decisions_remove_proposal_payloads(text[]) from public;
grant execute on function public.decisions_remove_proposal_payloads(text[]) to mycrm_app;

create or replace function proposals_guard_transition() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.action_class is distinct from old.action_class
     or (
       new.payload is distinct from old.payload
       and not (
         current_user <> 'mycrm_app'
         and old.payload->>'sourceRemoved' is null
         and new.payload is not distinct from jsonb_build_object('kind', old.payload->'kind', 'sourceRemoved', true)
       )
     )
     or new.source_type is distinct from old.source_type
     or new.source_id is distinct from old.source_id
     or new.dedupe_key is distinct from old.dedupe_key
     or new.created_at is distinct from old.created_at then
    raise exception 'proposals: only status, decided_by, decided_at, reject_reason, inverse, undone_by and undone_at may change' using errcode = '23514';
  end if;

  if (new.evidence_quote is distinct from old.evidence_quote or new.quote_removed_at is distinct from old.quote_removed_at)
     and not (
       current_user <> 'mycrm_app'
       and old.evidence_quote is not null
       and new.evidence_quote is null
       and new.quote_removed_at is not null
     ) then
    raise exception 'proposals: only status, decided_by, decided_at, reject_reason, inverse, undone_by and undone_at may change' using errcode = '23514';
  end if;

  if new.reject_reason = 'source-removed' and new.reject_reason is distinct from old.reject_reason and current_user = 'mycrm_app' then
    raise exception 'proposals: the reason source-removed is set only by a mailbox purge or an exclusion' using errcode = '23514';
  end if;

  if new.summary is distinct from old.summary
     and not (
       current_user <> 'mycrm_app'
       and new.summary = 'Send email (text removed after 30 days)'
       and old.status <> 'pending'
       and old.payload->>'kind' = 'send-mail'
     ) then
    raise exception 'proposals: only status, decided_by, decided_at, reject_reason, inverse, undone_by and undone_at may change' using errcode = '23514';
  end if;

  if new.inverse is distinct from old.inverse and old.status not in ('pending', 'approved') then
    raise exception 'proposals: the inverse is fixed once the proposal is decided' using errcode = '23514';
  end if;

  if new.undone_by is distinct from old.undone_by or new.undone_at is distinct from old.undone_at then
    if not (
      (old.status = 'done' and new.status = 'undone')
      or (old.status = 'undone' and new.status = 'undone' and new.undone_by is null and new.undone_at is not distinct from old.undone_at)
    ) then
      raise exception 'proposals: undone_by and undone_at are set only by an undo' using errcode = '23514';
    end if;
  end if;

  if new.status is distinct from old.status then
    if not (
      (old.status = 'pending' and new.status in ('approved', 'rejected'))
      or (old.status = 'approved' and new.status = 'done')
      or (old.status = 'done' and new.status = 'undone')
    ) then
      raise exception 'proposals: transition % -> % is not allowed', old.status, new.status using errcode = '23514';
    end if;
    if old.status = 'pending' and (new.decided_by is null or new.decided_at is null)
       and not (
         new.status = 'rejected'
         and new.decided_by is null
         and new.decided_at is not null
         and old.action_class = 'external_send'
         and old.payload->>'kind' = 'send-mail'
         and old.created_at < now() - interval '30 days'
         and new.reject_reason = 'expired'
       )
       and not (
         new.status = 'rejected'
         and new.decided_by is null
         and new.decided_at is not null
         and current_user <> 'mycrm_app'
         and new.reject_reason = 'source-removed'
       ) then
      raise exception 'proposals: a decision needs decided_by and decided_at' using errcode = '23514';
    end if;
    if new.status = 'undone' and (new.undone_by is null or new.undone_at is null) then
      raise exception 'proposals: an undo needs undone_by and undone_at' using errcode = '23514';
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
