-- Custom SQL migration file, put your code below! --
-- Zero-downtime NOT NULL rollout (step 2/3): backfill owner_kind/owner_id on
-- any pre-existing eval_run_batches row (created before migration 0014, which
-- added these columns nullable). Every such row is agent-owned (SPEC-03's
-- owner-generalization is new), so agent_id is a safe source for owner_id.
UPDATE eval_run_batches SET owner_kind = 'agent', owner_id = agent_id WHERE owner_kind IS NULL;
