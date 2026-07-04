import { pgTable, uuid, text, timestamp, uniqueIndex, index, jsonb } from 'drizzle-orm/pg-core';
import { now } from './_shared';
import { workspaces, users } from './core';

/** Per-repo root-folder config (SPEC-01, Q4): maps each fixed `folderType`
    (`specs`/`docs`/`insights`) to the repo-relative root folder name(s) that
    discovery scans (at any depth). A custom root name maps to one of the
    three fixed types; the enum itself never grows. Mirrors the vendored
    `RepoContextRoots` contract shape (kept local to avoid a schema→shared
    dependency; the two are structurally identical). */
export interface RepoContextRootsColumn {
  specs: string[];
  docs: string[];
  insights: string[];
}

const DEFAULT_CONTEXT_ROOTS: RepoContextRootsColumn = {
  specs: ['specs'],
  docs: ['docs'],
  insights: ['insights'],
};

export const repos = pgTable(
  'repos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    owner: text('owner').notNull(),
    name: text('name').notNull(),
    fullName: text('full_name').notNull(),
    defaultBranch: text('default_branch').notNull().default('main'),
    clonePath: text('clone_path'),
    lastPolledAt: timestamp('last_polled_at', { withTimezone: true }),
    // Project Context Folder (SPEC-01) — per-repo root-folder name → folderType
    // mapping consumed by the project-context discovery reader. Not nullable;
    // defaults to the standard specs/docs/insights folder names.
    contextRoots: jsonb('context_roots')
      .$type<RepoContextRootsColumn>()
      .notNull()
      .default(DEFAULT_CONTEXT_ROOTS),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: now(),
  },
  (t) => ({
    uq: uniqueIndex('repos_ws_fullname_uq').on(t.workspaceId, t.fullName),
    wsIdx: index('repos_ws_idx').on(t.workspaceId),
  }),
);
