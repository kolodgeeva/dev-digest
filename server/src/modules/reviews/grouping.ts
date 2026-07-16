import type { DisagreementCell, DisagreementGroup, FindingCategory, Severity } from '@devdigest/shared';

/**
 * Deterministic cross-agent grouping ("Where agents disagree", SPEC-04 US-4).
 * Pure, zero I/O, zero LLM/embedding calls (AC-23) — the caller (service.ts)
 * supplies the run's agents + findings already loaded from the repository.
 * Kept flat + pure per `server/INSIGHTS.md` 2026-07-05.
 */

const SEVERITY_RANK: Record<Severity, number> = { SUGGESTION: 1, WARNING: 2, CRITICAL: 3 };

/** One agent participating in the multi-agent run (incl. cancelled/failed). */
export interface DisagreementAgent {
  agent_id: string;
  agent_name: string;
}

/** One finding, tagged with the agent that produced it, as grouping input. */
export interface GroupableFinding {
  id: string;
  agent_id: string;
  file: string;
  start_line: number;
  end_line: number;
  category: FindingCategory;
  severity: Severity;
  confidence: number;
}

/**
 * Group findings by `file` + `category` + transitively-overlapping
 * `[start_line, end_line]` (EC-12: any non-empty intersection counts,
 * strict containment is not required). Every agent in the run gets a cell
 * in every group — a "did not flag" cell when it produced no matching
 * finding (AC-20, EC-13). A single agent's ≥2 own matching findings collapse
 * into one cell showing the worst severity + a count (AC-33, EC-7).
 */
export function buildDisagreementGroups(
  agents: DisagreementAgent[],
  findings: GroupableFinding[],
): DisagreementGroup[] {
  const buckets = new Map<string, GroupableFinding[]>();
  for (const f of findings) {
    const key = `${f.file}::${f.category}`;
    const list = buckets.get(key);
    if (list) list.push(f);
    else buckets.set(key, [f]);
  }

  const groups: DisagreementGroup[] = [];
  for (const list of buckets.values()) {
    for (const cluster of clusterByOverlap(list)) {
      groups.push(buildGroup(cluster, agents));
    }
  }

  groups.sort((a, b) => a.file.localeCompare(b.file) || a.start_line - b.start_line);
  return groups;
}

/**
 * Merge findings (already bucketed by file+category) into connected
 * components by 1-D interval overlap. Sorting by `start_line` and tracking a
 * running max `end_line` correctly captures transitive overlap (the standard
 * "merge overlapping intervals" sweep) in one pass.
 */
function clusterByOverlap(list: GroupableFinding[]): GroupableFinding[][] {
  const sorted = [...list].sort((a, b) => a.start_line - b.start_line);
  const clusters: GroupableFinding[][] = [];
  let current: GroupableFinding[] = [];
  let maxEnd = -Infinity;
  for (const f of sorted) {
    if (current.length === 0 || f.start_line <= maxEnd) {
      current.push(f);
      maxEnd = Math.max(maxEnd, f.end_line);
    } else {
      clusters.push(current);
      current = [f];
      maxEnd = f.end_line;
    }
  }
  if (current.length) clusters.push(current);
  return clusters;
}

function buildGroup(cluster: GroupableFinding[], agents: DisagreementAgent[]): DisagreementGroup {
  const file = cluster[0]!.file;
  const category = cluster[0]!.category;
  const start_line = Math.min(...cluster.map((f) => f.start_line));
  const end_line = Math.max(...cluster.map((f) => f.end_line));

  const byAgent = new Map<string, GroupableFinding[]>();
  for (const f of cluster) {
    const list = byAgent.get(f.agent_id);
    if (list) list.push(f);
    else byAgent.set(f.agent_id, [f]);
  }

  const cells: DisagreementCell[] = agents.map((a) => {
    const own = byAgent.get(a.agent_id) ?? [];
    if (own.length === 0) {
      return { agent_id: a.agent_id, agent_name: a.agent_name, flagged: false };
    }
    const worst = own.reduce((w, f) => (SEVERITY_RANK[f.severity] > SEVERITY_RANK[w.severity] ? f : w));
    return {
      agent_id: a.agent_id,
      agent_name: a.agent_name,
      flagged: true,
      severity: worst.severity,
      confidence: worst.confidence,
      finding_count: own.length,
      finding_id: worst.id,
    };
  });

  const flaggers = cells.filter((c) => c.flagged);
  const nonFlaggers = cells.filter((c) => !c.flagged);
  const distinctSeverities = new Set(flaggers.map((c) => c.severity));
  // Conflict definition (spec, literal): not-all-flag OR flaggers disagree on
  // severity — a lone flag among "did not flag" cells IS a conflict.
  const is_conflict = nonFlaggers.length > 0 || distinctSeverities.size > 1;

  return { file, start_line, end_line, category, is_conflict, cells };
}
