-- A mailbox purge or a sender exclusion deletes the quotes taken from that mail (US-0302, CAP-70..79).
-- The value and the rest of the evidence stay; only the quote text goes. Existing rows keep their quotes.
-- The old blank checks (length(btrim(quote)) > 0) already pass for null, so they stay as they are.

alter table field_values alter column quote drop not null;
alter table field_values add column quote_removed_at timestamptz;
alter table field_values add constraint field_values_quote_removed_check check (quote is not null or quote_removed_at is not null);

alter table review_items alter column quote drop not null;
alter table review_items add column quote_removed_at timestamptz;
alter table review_items add constraint review_items_quote_removed_check check (quote is not null or quote_removed_at is not null);

alter table proposals alter column evidence_quote drop not null;
alter table proposals add column quote_removed_at timestamptz;
alter table proposals add constraint proposals_quote_removed_check check (evidence_quote is not null or quote_removed_at is not null);

-- owner: evidence
create function public.evidence_guard_quote_removal() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if old.quote is null
     or new.quote is not null
     or new.quote_removed_at is null
     or (to_jsonb(new) - 'quote' - 'quote_removed_at') is distinct from (to_jsonb(old) - 'quote' - 'quote_removed_at') then
    raise exception '%: only the quote may be removed, together with quote_removed_at', tg_table_name using errcode = '23514';
  end if;
  return new;
end;
$$;

-- owner: evidence
create function public.evidence_require_quote() returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.quote is null and new.quote_removed_at is null then
    raise exception 'null value in column "quote" of relation "%" violates not-null constraint', tg_table_name
      using errcode = '23502', column = 'quote', table = tg_table_name;
  end if;
  return new;
end;
$$;

create trigger field_values_require_quote before insert on field_values
  for each row execute function public.evidence_require_quote();
create trigger review_items_require_quote before insert on review_items
  for each row execute function public.evidence_require_quote();

create trigger field_values_guard_update before update on field_values
  for each row execute function public.evidence_guard_quote_removal();
create trigger review_items_guard_update before update on review_items
  for each row execute function public.evidence_guard_quote_removal();

-- owner: evidence
create function public.evidence_remove_quotes(source_keys text[])
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  a integer;
  b integer;
begin
  if not coalesce((select rolsuper or rolbypassrls from pg_catalog.pg_roles where rolname = current_user), false) then
    raise exception 'evidence_remove_quotes: owner must bypass RLS' using errcode = '42501';
  end if;
  update public.field_values
     set quote = null, quote_removed_at = now()
   where workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
     and source_type = 'message' and source_id = any(source_keys) and quote is not null;
  get diagnostics a = row_count;
  update public.review_items
     set quote = null, quote_removed_at = now()
   where workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
     and source_type = 'message' and source_id = any(source_keys) and quote is not null;
  get diagnostics b = row_count;
  return a + b;
end;
$$;

revoke execute on function public.evidence_remove_quotes(text[]) from public;
grant execute on function public.evidence_remove_quotes(text[]) to mycrm_app;

-- owner: decisions
create function public.decisions_remove_proposal_quotes(source_keys text[])
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  changed integer;
begin
  if not coalesce((select rolsuper or rolbypassrls from pg_catalog.pg_roles where rolname = current_user), false) then
    raise exception 'decisions_remove_proposal_quotes: owner must bypass RLS' using errcode = '42501';
  end if;
  update public.proposals
     set status = 'rejected', decided_at = now(), reject_reason = 'source-removed'
   where workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
     and source_type = 'message' and source_id = any(source_keys) and status = 'pending';
  update public.proposals
     set evidence_quote = null, quote_removed_at = now()
   where workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
     and source_type = 'message' and source_id = any(source_keys) and evidence_quote is not null;
  get diagnostics changed = row_count;
  return changed;
end;
$$;

revoke execute on function public.decisions_remove_proposal_quotes(text[]) from public;
grant execute on function public.decisions_remove_proposal_quotes(text[]) to mycrm_app;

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
