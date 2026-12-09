-- owner: cost
create table ai_budgets (
  workspace_id uuid primary key references workspaces(id) on delete cascade,
  monthly_cap_micro_usd bigint not null check (monthly_cap_micro_usd between 1000000 and 10000000000),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- owner: cost
create table ai_spend_months (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  month date not null check (month = date_trunc('month', month)::date),
  spent_micro_usd bigint not null default 0 check (spent_micro_usd >= 0),
  calls integer not null default 0 check (calls >= 0),
  primary key (workspace_id, month)
);

alter table ai_budgets enable row level security;
alter table ai_budgets force row level security;
alter table ai_spend_months enable row level security;
alter table ai_spend_months force row level security;

create policy ai_budgets_select on ai_budgets for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy ai_budgets_insert on ai_budgets for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy ai_budgets_update on ai_budgets for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy ai_budgets_delete on ai_budgets for delete to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

create policy ai_spend_months_select on ai_spend_months for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy ai_spend_months_insert on ai_spend_months for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy ai_spend_months_update on ai_spend_months for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert, update, delete on ai_budgets to mycrm_app;
grant select, insert, update on ai_spend_months to mycrm_app;

create trigger audit_row_change after insert or update or delete on ai_budgets
  for each row execute function public.audit_row_change('workspace_id', 'workspace_id');
create trigger audit_row_change after insert or update or delete on ai_spend_months
  for each row execute function public.audit_row_change('month', 'workspace_id');
