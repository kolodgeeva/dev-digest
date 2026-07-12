import { pgTable, uuid, text, integer, boolean, jsonb, timestamp, doublePrecision, index } from 'drizzle-orm/pg-core';
import { workspaces } from './core';
import { pullRequests } from './pulls';
import { agents } from './agents';

// ============================================================ Eval / Conformance / Compose

export const evalCases = pgTable('eval_cases', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  ownerKind: text('owner_kind', { enum: ['skill', 'agent'] }).notNull(),
  ownerId: uuid('owner_id').notNull(),
  name: text('name').notNull(),
  inputDiff: text('input_diff'),
  inputFiles: jsonb('input_files'),
  inputMeta: jsonb('input_meta'),
  expectedOutput: jsonb('expected_output'),
  notes: text('notes'),
});

/**
 * One "Run" click over an owner's (agent OR skill) whole eval set (SPEC-03 /
 * L06). Parent of the per-case `eval_runs` rows below (`batch_id`).
 *
 * Owner-generalized 2026-07-11 (spec Decision 2 / implementation plan Slice A
 * A2): `ownerKind`/`ownerId` mirror `eval_cases`' own owner columns so a
 * skill's eval-set run has a first-class batch row too, symmetric to an
 * agent's. `agentId` is now NULLABLE — set only for `ownerKind='agent'` runs
 * (kept as a real FK for agent-version provenance / cascade delete); a skill
 * run's batch row MUST have a null `agentId` (never set it to the skill's id
 * — that FK only ever points at `agents`). `agentVersion` is likewise
 * nullable and, despite its name, holds the OWNER's version snapshot at run
 * time (agent.version for an agent run, skill.version for a skill run) — a
 * plain INTEGER, NOT a FK into `agent_versions` (that table has a composite PK
 * `(agent_id, version)` and no uuid `id` column to FK a uuid to; see the
 * implementation plan's Decision log). A run is labelled/compared by
 * `owner_kind` + `owner_id` + `agent_version` together.
 */
export const evalRunBatches = pgTable(
  'eval_run_batches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // Zero-downtime NOT NULL rollout: migration 0014 added these nullable,
    // 0015 backfilled every pre-existing row, this NOT NULL is enforced by
    // migration 0016 — safe because no row can have a null value by then.
    ownerKind: text('owner_kind', { enum: ['skill', 'agent'] }).notNull(),
    ownerId: uuid('owner_id').notNull(),
    // Nullable — only set (and only ever equal to ownerId) when ownerKind='agent'.
    // A skill-owned batch's agentId MUST stay null (never the skill's own id).
    agentId: uuid('agent_id').references(() => agents.id, { onDelete: 'cascade' }),
    agentVersion: integer('agent_version'),
    ranAt: timestamp('ran_at', { withTimezone: true }).defaultNow().notNull(),
    recall: doublePrecision('recall').notNull(),
    precision: doublePrecision('precision').notNull(),
    citationAccuracy: doublePrecision('citation_accuracy').notNull(),
    tracesPassed: integer('traces_passed').notNull(),
    tracesTotal: integer('traces_total').notNull(),
    tracesErrored: integer('traces_errored').notNull().default(0),
    // Summed ReviewOutcome.costUsd across cases; null when unpriced (never 0 —
    // EC-12), NOT recomputed (root INSIGHTS: persist reviewer-core's own cost).
    costUsd: doublePrecision('cost_usd'),
  },
  (t) => ({ ownerIdx: index('eval_run_batches_owner_idx').on(t.ownerKind, t.ownerId) }),
);

export const evalRuns = pgTable(
  'eval_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    caseId: uuid('case_id')
      .notNull()
      .references(() => evalCases.id, { onDelete: 'cascade' }),
    // The whole-set "Run" this per-case row belongs to (AC-17). Nullable only
    // for schema-evolution safety on pre-existing rows; every new run always sets it.
    batchId: uuid('batch_id').references(() => evalRunBatches.id, { onDelete: 'cascade' }),
    ranAt: timestamp('ran_at', { withTimezone: true }).defaultNow().notNull(),
    actualOutput: jsonb('actual_output'),
    pass: boolean('pass'),
    // pass|fail|errored (AC-17a) — a case whose frozen diff fails to parse or
    // whose agent LLM call errors is 'errored', excluded from the batch's
    // recall/precision/citation_accuracy denominators.
    status: text('status', { enum: ['pass', 'fail', 'errored'] }),
    recall: doublePrecision('recall'),
    precision: doublePrecision('precision'),
    citationAccuracy: doublePrecision('citation_accuracy'),
    durationMs: integer('duration_ms'),
    costUsd: doublePrecision('cost_usd'),
  },
  (t) => ({
    caseIdx: index('eval_runs_case_idx').on(t.caseId),
    batchIdx: index('eval_runs_batch_idx').on(t.batchId),
  }),
);

export const conformanceChecks = pgTable('conformance_checks', {
  id: uuid('id').primaryKey().defaultRandom(),
  prId: uuid('pr_id')
    .notNull()
    .references(() => pullRequests.id, { onDelete: 'cascade' }),
  specId: text('spec_id').notNull(),
  completenessPct: doublePrecision('completeness_pct'),
  items: jsonb('items'),
});

export const composedReviews = pgTable('composed_reviews', {
  id: uuid('id').primaryKey().defaultRandom(),
  prId: uuid('pr_id')
    .notNull()
    .references(() => pullRequests.id, { onDelete: 'cascade' }),
  body: text('body').notNull(),
  verdict: text('verdict'),
  postedAt: timestamp('posted_at', { withTimezone: true }),
  githubReviewId: text('github_review_id'),
});
