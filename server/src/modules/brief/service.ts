import type { Container } from '../../platform/container.js';
import type { GetBriefResponse, RecomputeBriefResponse } from '@devdigest/shared';
import { RiskBrief } from '@devdigest/shared';
import { resolveAvailableLlm } from '../settings/feature-models.js';
import { buildSmartDiff } from '../smart-diff/classify.js';
import { BRIEF_SCHEMA, buildBriefMessages } from './schemas.js';
import { groundBrief } from './grounding.js';
import {
  MAX_FILE_CHARS,
  MAX_TOTAL_CHARS,
  MAX_ISSUE_CHARS,
  MAX_INTENT_CHARS,
  MAX_BLAST_CHARS,
} from './constants.js';

/** Minimal structured logger (pino-compatible). */
interface Logger {
  info: (obj: unknown, msg?: string) => void;
  warn: (obj: unknown, msg?: string) => void;
  error: (obj: unknown, msg?: string) => void;
}

/**
 * BriefService — read and (re)compute the Why+Risk Brief for a PR.
 *
 * Layering: routes.ts → BriefService → (ReviewRepository + ports via container).
 * No Drizzle here — all DB access goes through this.repo.
 * No Fastify types here — only called by routes.ts.
 *
 * BlastService and SmartDiffService are NOT imported to avoid no-cross-module-coupling
 * errors. Instead, we call container.repoIntel.getBlastRadius directly for blast,
 * and the pure domain buildSmartDiff from smart-diff/classify.ts for smart-diff grouping.
 */
export class BriefService {
  constructor(private container: Container) {}

  private get repo() {
    return this.container.reviewRepo;
  }

  /**
   * Read the stored brief record for a PR. Returns null when no brief has
   * been computed yet. Makes ZERO LLM calls.
   */
  async get(_workspaceId: string, prId: string): Promise<GetBriefResponse> {
    const record = await this.repo.getBrief(prId);
    return record ?? null;
  }

  /**
   * Recompute the brief: assemble inputs best-effort, make exactly ONE
   * structured LLM call, ground refs, persist the record, and return the result.
   *
   * Never triggers intent/blast pipelines as side effects. Never blocks on
   * missing inputs — records them in `missing_inputs`. Never includes diff +/-
   * bodies.
   *
   * On LLM call failure: throws a clean error; does NOT partially persist (EC-13).
   */
  async recompute(
    workspaceId: string,
    prId: string,
    log: Logger,
  ): Promise<RecomputeBriefResponse> {
    // ---- Load PR + repo rows (required) ------------------------------------
    const pull = await this.repo.getPull(workspaceId, prId);
    if (!pull) throw new Error(`Pull request not found: ${prId}`);

    const repoRow = await this.repo.getRepo(pull.repoId);
    if (!repoRow) throw new Error(`Repo not found for PR: ${prId}`);

    const missingInputs: string[] = [];

    // Pre-fetch pr_files once — shared by blast + smart-diff steps.
    let prFiles: Awaited<ReturnType<typeof this.repo.getPrFiles>> = [];
    try {
      prFiles = await this.repo.getPrFiles(prId);
    } catch (err) {
      log.warn({ prId, err: (err as Error).message }, 'brief: pr_files load failed');
    }

    // ---- 1. Stored intent (best-effort) ------------------------------------
    let intent: { intent: string; in_scope: string[]; out_of_scope: string[] } | null = null;
    try {
      const stored = await this.repo.getIntent(prId);
      if (stored) {
        intent = {
          intent: stored.intent.slice(0, MAX_INTENT_CHARS),
          in_scope: stored.in_scope,
          out_of_scope: stored.out_of_scope,
        };
      } else {
        missingInputs.push('intent');
      }
    } catch (err) {
      log.warn({ prId, err: (err as Error).message }, 'brief: intent load failed (best-effort)');
      missingInputs.push('intent');
    }

    // ---- 2. Blast radius summary (best-effort) -----------------------------
    // Call repoIntel directly (avoids no-cross-module-coupling on blast/service).
    let blastSummary: string | null = null;
    try {
      const result = await this.container.repoIntel.getBlastRadius(
        pull.repoId,
        prFiles.map((f) => f.path),
      );
      const nSymbols = result.changedSymbols.length;
      const nCallers = result.callers.length;
      const nFiles = new Set(result.callers.map((c) => c.file)).size;
      const nEndpoints = new Set(result.impactedEndpoints).size;
      blastSummary = `${nSymbols} symbol(s) changed · ${nCallers} downstream caller(s) across ${nFiles} file(s) · ${nEndpoints} endpoint(s) impacted`;
      blastSummary = blastSummary.slice(0, MAX_BLAST_CHARS);
    } catch (err) {
      log.warn({ prId, err: (err as Error).message }, 'brief: blast build failed (best-effort)');
      missingInputs.push('blast_radius');
    }

    // ---- 3. Smart-Diff group counts (best-effort) --------------------------
    // Use pure domain classify.ts directly (avoids no-cross-module-coupling on smart-diff/service).
    let smartDiffCounts: { core: number; wiring: number; boilerplate: number } | null = null;
    try {
      const reviews = await this.repo.reviewsForPull(prId);
      const findings = (reviews[0]?.findings ?? []).map((f) => ({
        file: f.file,
        start_line: f.startLine,
      }));
      const sd = buildSmartDiff(
        prFiles.map((f) => ({ path: f.path, additions: f.additions, deletions: f.deletions })),
        findings,
      );
      const counts = { core: 0, wiring: 0, boilerplate: 0 };
      for (const group of sd.groups) {
        counts[group.role] = group.files.length;
      }
      smartDiffCounts = counts;
    } catch (err) {
      log.warn(
        { prId, err: (err as Error).message },
        'brief: smart-diff build failed (best-effort)',
      );
      missingInputs.push('smart_diff');
    }

    // ---- 4. Linked issue (best-effort) -------------------------------------
    let linkedIssue: { number: number; title: string; body?: string | null } | null = null;
    try {
      const gh = await this.container.github();
      const detail = await gh.getPullRequest(
        { owner: repoRow.owner, name: repoRow.name },
        pull.number,
      );
      if (detail.linked_issue) {
        linkedIssue = {
          number: detail.linked_issue.number,
          title: detail.linked_issue.title,
          body: detail.linked_issue.body
            ? detail.linked_issue.body.slice(0, MAX_ISSUE_CHARS)
            : null,
        };
      }
    } catch (err) {
      log.warn(
        { prId, err: (err as Error).message },
        'brief: linked issue resolution failed (best-effort)',
      );
      missingInputs.push('linked_issue');
    }

    // ---- 5. Context-Folder specs (best-effort) -----------------------------
    const specs: { path: string; content: string }[] = [];
    try {
      const docs = await this.container.projectContext.listDocuments(
        workspaceId,
        pull.repoId,
      );
      let totalSpecChars = 0;
      for (const doc of docs) {
        if (totalSpecChars >= MAX_TOTAL_CHARS) break;
        try {
          const content = await this.container.projectContext.preview(
            workspaceId,
            pull.repoId,
            doc.path,
          );
          if (!content) continue;
          const capped = content.slice(0, MAX_FILE_CHARS);
          totalSpecChars += capped.length;
          specs.push({ path: doc.path, content: capped });
        } catch {
          // Individual doc unreadable — skip silently (best-effort).
        }
      }
    } catch (err) {
      log.warn(
        { prId, err: (err as Error).message },
        'brief: project-context spec load failed (best-effort)',
      );
      missingInputs.push('project_context_specs');
    }

    // ---- Build messages + single structured LLM call -----------------------
    const messages = buildBriefMessages({
      title: pull.title,
      intent,
      blastSummary,
      smartDiffCounts,
      linkedIssue,
      specs,
    });

    // Throws on any LLM error → NO partial persist (EC-13).
    const { llm, model } = await resolveAvailableLlm(this.container, workspaceId, 'risk_brief');
    const result = await llm.completeStructured<RiskBrief>({
      model,
      schema: RiskBrief,
      schemaName: BRIEF_SCHEMA,
      messages,
    });

    const rawBrief = result.data;

    // ---- Ground refs against the repo clone --------------------------------
    const grounding = await groundBrief(rawBrief, pull.repoId, this.container.repoIntel);

    // Build the grounded brief: replace review_focus + risks with grounded sets.
    const groundedBrief: RiskBrief = {
      ...rawBrief,
      review_focus: grounding.keptFocus,
      risks: grounding.keptRisks,
    };

    const cost = {
      tokens_in: result.tokensIn,
      tokens_out: result.tokensOut,
      usd: result.costUsd ?? null,
    };

    // ---- Persist (only after successful LLM call + grounding) --------------
    await this.repo.upsertBrief(
      prId,
      groundedBrief,
      pull.headSha,
      cost,
      missingInputs,
    );

    log.info(
      {
        prId,
        tokensIn: result.tokensIn,
        tokensOut: result.tokensOut,
        costUsd: result.costUsd,
        keptFocus: grounding.keptFocus.length,
        keptRisks: grounding.keptRisks.length,
        dropped: grounding.dropped.length,
        missingInputs,
      },
      'brief: computed and persisted',
    );

    return {
      brief: groundedBrief,
      cost,
      grounding: {
        kept: grounding.keptFocus.length + grounding.keptRisks.length,
        dropped: grounding.dropped,
      },
      missing_inputs: missingInputs,
    };
  }
}
