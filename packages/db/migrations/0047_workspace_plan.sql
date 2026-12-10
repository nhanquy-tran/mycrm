-- Plans (US-1501): the plan is stored per workspace; limits live in the plans capability's entitlements function.
alter table workspaces add column plan text not null default 'free' check (plan in ('free', 'pro', 'team'));

comment on column workspaces.plan is 'free, pro or team. Written only by the workspaces capability (setPlan, called by the plan:set operator command).';
