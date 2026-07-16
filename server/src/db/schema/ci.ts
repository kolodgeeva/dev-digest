import { pgTable, uuid, text, integer, timestamp, doublePrecision } from 'drizzle-orm/pg-core';
import { agents } from './agents';

export const ciInstallations = pgTable('ci_installations', {
  id: uuid('id').primaryKey().defaultRandom(),
  agentId: uuid('agent_id')
    .notNull()
    .references(() => agents.id, { onDelete: 'cascade' }),
  repo: text('repo').notNull(),
  targetType: text('target_type', { enum: ['gha', 'circle', 'jenkins', 'cli'] }).notNull(),
  installedAt: timestamp('installed_at', { withTimezone: true }).defaultNow().notNull(),
});

export const ciRuns = pgTable('ci_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  ciInstallationId: uuid('ci_installation_id').references(() => ciInstallations.id, {
    onDelete: 'set null',
  }),
  prNumber: integer('pr_number'),
  ranAt: timestamp('ran_at', { withTimezone: true }),
  status: text('status'),
  findingsCount: integer('findings_count'),
  costUsd: doublePrecision('cost_usd'),
  githubUrl: text('github_url'),
  source: text('source'),
  /** GitHub Actions run id — idempotency key for ingest (AC-25a): a workflow
   *  run already ingested is skipped on re-poll/re-ingest. Nullable so
   *  pre-existing rows (seeded before this column existed) still read fine. */
  githubRunId: text('github_run_id'),
  /** Run duration in ms, from the ingested `CiResultArtifact.duration_ms`
   *  (AC-28/AC-30) — persisted so the CI Runs page/CI tab render it after a
   *  page reload, not just at ingest time (root INSIGHTS 2026-07-04). */
  durationMs: integer('duration_ms'),
});
