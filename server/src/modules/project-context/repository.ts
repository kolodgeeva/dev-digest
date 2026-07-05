import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { ContextAttachment, RepoContextRoots } from '@devdigest/shared';
import { DEFAULT_CONTEXT_ROOTS } from './constants.js';

/**
 * Project Context Folder (SPEC-01) — data access. Reads the `repos` row for
 * clone path + root config (owned by the repos table, not this module — same
 * pattern as `repo-intel/repository.ts`'s `getRepoBasics`), and owns reading
 * `agent_context_docs` / `skill_context_docs` for the run-time resolver plus
 * the "Used by N agents" aggregation. Persisting an agent's/skill's OWN
 * attachments stays in `agents/repository.ts` / `skills/repository.ts`
 * (they own the write side of their respective join table).
 */

export interface RepoContextBasics {
  clonePath: string | null;
  contextRoots: RepoContextRoots;
}

export class ProjectContextRepository {
  constructor(private db: Db) {}

  /** Workspace-scoped repo lookup for the Project Context page + preview routes. */
  async getRepoBasics(workspaceId: string, repoId: string): Promise<RepoContextBasics | null> {
    const [row] = await this.db
      .select({ clonePath: t.repos.clonePath, contextRoots: t.repos.contextRoots })
      .from(t.repos)
      .where(and(eq(t.repos.workspaceId, workspaceId), eq(t.repos.id, repoId)));
    if (!row) return null;
    return { clonePath: row.clonePath, contextRoots: row.contextRoots ?? DEFAULT_CONTEXT_ROOTS };
  }

  /**
   * Unscoped repo lookup for the run-time resolver, called deep inside
   * `run-executor` after tenancy was already established by the review
   * route — mirrors `repo-intel`'s unscoped `getRepoBasics(repoId)`.
   */
  async getRepoBasicsById(repoId: string): Promise<RepoContextBasics | null> {
    const [row] = await this.db
      .select({ clonePath: t.repos.clonePath, contextRoots: t.repos.contextRoots })
      .from(t.repos)
      .where(eq(t.repos.id, repoId));
    if (!row) return null;
    return { clonePath: row.clonePath, contextRoots: row.contextRoots ?? DEFAULT_CONTEXT_ROOTS };
  }

  /**
   * "Used by N agents" (Q5, display-only): for each given path, the count of
   * distinct agents (in this workspace) that attach it DIRECTLY. Inherited
   * (via-skill) usage is not counted here — this mirrors the literal
   * attachment metadata, not the resolved run-time set.
   */
  async usedByAgentsCounts(workspaceId: string, paths: string[]): Promise<Map<string, number>> {
    if (paths.length === 0) return new Map();
    const rows = await this.db
      .select({
        path: t.agentContextDocs.path,
        count: sql<number>`count(distinct ${t.agentContextDocs.agentId})`,
      })
      .from(t.agentContextDocs)
      .innerJoin(t.agents, eq(t.agentContextDocs.agentId, t.agents.id))
      .where(and(eq(t.agents.workspaceId, workspaceId), inArray(t.agentContextDocs.path, paths)))
      .groupBy(t.agentContextDocs.path);
    return new Map(rows.map((r) => [r.path, Number(r.count)]));
  }

  /** This agent's own attached documents, in significant (`order`) ascending
      order. Paths only — text is never stored (AC-10). */
  async agentContextDocs(agentId: string): Promise<ContextAttachment[]> {
    const rows = await this.db
      .select({ path: t.agentContextDocs.path, order: t.agentContextDocs.order })
      .from(t.agentContextDocs)
      .where(eq(t.agentContextDocs.agentId, agentId))
      .orderBy(asc(t.agentContextDocs.order));
    return rows;
  }

  /**
   * Documents inherited from the agent's ENABLED linked skills, one ordered
   * array PER skill, the skills themselves in `agent_skills.order` ascending
   * (mirrors `agents/repository.ts`'s `linkedSkills`). The caller flattens
   * this (agent docs first, then these arrays in order) for the merge order
   * required by AC-11/EC-10.
   */
  async enabledSkillContextDocs(agentId: string): Promise<ContextAttachment[][]> {
    const links = await this.db
      .select({ skillId: t.skills.id, order: t.agentSkills.order })
      .from(t.agentSkills)
      .innerJoin(t.skills, eq(t.agentSkills.skillId, t.skills.id))
      .where(and(eq(t.agentSkills.agentId, agentId), eq(t.skills.enabled, true)))
      .orderBy(asc(t.agentSkills.order));
    if (links.length === 0) return [];

    const skillIds = links.map((l) => l.skillId);
    const docRows = await this.db
      .select({
        skillId: t.skillContextDocs.skillId,
        path: t.skillContextDocs.path,
        order: t.skillContextDocs.order,
      })
      .from(t.skillContextDocs)
      .where(inArray(t.skillContextDocs.skillId, skillIds))
      .orderBy(asc(t.skillContextDocs.order));

    const bySkill = new Map<string, ContextAttachment[]>();
    for (const row of docRows) {
      const arr = bySkill.get(row.skillId) ?? [];
      arr.push({ path: row.path, order: row.order });
      bySkill.set(row.skillId, arr);
    }
    return links.map((l) => bySkill.get(l.skillId) ?? []);
  }
}
