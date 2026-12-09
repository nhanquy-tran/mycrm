-- owner: egress (table ai_egress_log; add-only)
alter table ai_egress_log add column refusal_reason text
  check (refusal_reason is null or refusal_reason in ('injection'));
alter table ai_egress_log add constraint ai_egress_log_refusal_outcome
  check (refusal_reason is null or outcome = 'invalid_output');

grant update (refusal_reason) on ai_egress_log to mycrm_app;
