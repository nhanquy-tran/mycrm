-- Delivery worker for approved mail (US-0704): work finder, summary redaction, expiry of stale send proposals.
-- Planned, not added at current scale: a partial index on proposals (workspace_id, created_at) where action_class = 'external_send'.

-- owner: decisions
create function public.list_outbound_mail_workspaces()
returns setof uuid
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not coalesce((select rolsuper or rolbypassrls from pg_catalog.pg_roles where rolname = current_user), false) then
    raise exception 'list_outbound_mail_workspaces: owner must bypass RLS' using errcode = '42501';
  end if;
  return query
  select w.workspace_id from (
    select m.workspace_id from public.outbound_mail m where m.status in ('queued', 'sending')
    union
    select m.workspace_id
      from public.outbound_mail m
      join public.proposals p on p.id = m.proposal_id and p.workspace_id = m.workspace_id
     where m.status = 'awaiting' and p.status = 'rejected'
    union
    select p.workspace_id from public.proposals p
     where p.action_class = 'external_send' and p.payload->>'kind' = 'send-mail'
       and p.status = 'pending' and p.created_at < now() - interval '30 days'
    union
    select p.workspace_id from public.proposals p
     where p.payload->>'kind' = 'send-mail' and p.status <> 'pending'
       and p.decided_at < now() - interval '30 days'
       and p.summary <> 'Send email (text removed after 30 days)'
    union
    select m.workspace_id from public.outbound_mail m
     where m.status in ('sent', 'failed') and (m.subject is not null or m.body is not null)
       and m.finished_at < now() - interval '30 days'
  ) w
  order by w.workspace_id;
end;
$$;

revoke execute on function public.list_outbound_mail_workspaces() from public;
grant execute on function public.list_outbound_mail_workspaces() to mycrm_app;

-- owner: decisions
create function public.redact_decided_send_proposals(older_than interval)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  changed integer;
begin
  if not coalesce((select rolsuper or rolbypassrls from pg_catalog.pg_roles where rolname = current_user), false) then
    raise exception 'redact_decided_send_proposals: owner must bypass RLS' using errcode = '42501';
  end if;
  update public.proposals
     set summary = 'Send email (text removed after 30 days)'
   where workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
     and payload->>'kind' = 'send-mail'
     and status <> 'pending'
     and decided_at < now() - older_than
     and summary <> 'Send email (text removed after 30 days)';
  get diagnostics changed = row_count;
  return changed;
end;
$$;

revoke execute on function public.redact_decided_send_proposals(interval) from public;
grant execute on function public.redact_decided_send_proposals(interval) to mycrm_app;

create or replace function proposals_guard_transition() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.action_class is distinct from old.action_class
     or new.payload is distinct from old.payload
     or new.source_type is distinct from old.source_type
     or new.source_id is distinct from old.source_id
     or new.evidence_quote is distinct from old.evidence_quote
     or new.dedupe_key is distinct from old.dedupe_key
     or new.created_at is distinct from old.created_at then
    raise exception 'proposals: only status, decided_by, decided_at, reject_reason, inverse, undone_by and undone_at may change' using errcode = '23514';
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
