-- who retired a fact: a person's retire outranks later AI extraction of the same fact (ADR-0006)
alter table facts add column retired_by text;
alter table facts add constraint facts_retired_by_values check (retired_by in ('person', 'ai'));
alter table facts add constraint facts_retired_by_needs_retired_at check (retired_by is null or retired_at is not null);
grant update (retired_by) on facts to mycrm_app;
