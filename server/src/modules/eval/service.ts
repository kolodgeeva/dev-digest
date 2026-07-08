import type { Container } from '../../platform/container.js';
import type { EvalCase, EvalExpectation, EvalRun, EvalRunRecord } from '@devdigest/shared';
import { NotFoundError } from '../../platform/errors.js';
import { EvalRepository, type EvalRunBatchRow } from './repository.js';
import { score, type ScoredCase } from './scoring.js';
import { runCase } from './runner.js';
import {
  buildInputDiff,
  deriveExpectation,
  toCompareDelta,
  toEvalCaseDto,
  toEvalRunDto,
  toEvalRunRecordDto,
  toPerTrace,
} from './helpers.js';

/**
 * eval module service — use-case orchestration for SPEC-03 (Eval Pipeline).
 * Orchestrates at a HIGH level only: resolve the agent → run each case via
 * `runner.ts` (diff-parsing + the `reviewPullRequest` call, isolated per
 * case) → score (`scoring.ts`) → persist via the repository. No Drizzle, no
 * Fastify types here. MUST NOT import `modules/reviews` — the eval module
 * owns its own finding/PR queries (repository.ts) and reruns the agent
 * directly through reviewer-core (via `runner.ts`).
 */
export class EvalService {
  private repo: EvalRepository;

  constructor(private container: Container) {
    this.repo = new EvalRepository(container.db);
  }

  /**
   * Promote a finding to an eval case (AC-1, AC-2, AC-3, AC-4, AC-4a). The
   * owning agent is `agentId` (the route's `:id`) — NOT derived from the
   * finding's review (which can have a null `agent_id`, e.g. the seed's
   * sample review; confirmed implementation decision, plan §2).
   *
   * Returns `undefined` when the agent isn't in the workspace (route → 404).
   * `created` is `false` on the dedupe path (AC-4a) so the route can reply
   * `200` instead of `201` for an already-existing case.
   */
  async createCaseFromFinding(
    workspaceId: string,
    agentId: string,
    findingId: string,
  ): Promise<{ evalCase: EvalCase; created: boolean } | undefined> {
    const agent = await this.container.agentsRepo.getById(workspaceId, agentId);
    if (!agent) return undefined;

    // Workspace-scoped finding resolution — mirrors `findingContext` (AC-4):
    // a finding whose review's PR belongs to another workspace is rejected.
    const ctx = await this.repo.findingForCase(findingId);
    if (!ctx || ctx.pull.workspaceId !== workspaceId) {
      throw new NotFoundError('Finding not found');
    }

    // Dedupe (AC-4a/EC-10): a repeated "→ eval case" click returns the
    // existing case rather than creating a duplicate.
    const existing = await this.repo.caseExistsForFinding(agentId, findingId);
    if (existing) return { evalCase: toEvalCaseDto(existing), created: false };

    // Derive the expectation from the decision — throws (400) when the
    // finding is neither accepted nor dismissed (AC-3, EC-1).
    const expectation: EvalExpectation = deriveExpectation(ctx.finding);

    // Freeze the finding's own file patch as the case's `input_diff` fragment
    // (R2 recommendation — parses the same way the review path does).
    const prFiles = await this.repo.prFilesFor(ctx.pull.id);
    const file = prFiles.find((f) => f.path === ctx.finding.file);
    const inputDiff = (file && buildInputDiff(file)) ?? '';

    const row = await this.repo.insertCase({
      workspaceId,
      ownerId: agentId,
      name: `${ctx.finding.title} (${ctx.finding.file}:${ctx.finding.startLine})`,
      inputDiff,
      inputMeta: { finding_id: findingId },
      expectedOutput: expectation,
    });
    return { evalCase: toEvalCaseDto(row), created: true };
  }

  /** The agent's eval set (AC-5). Undefined when the agent isn't in the workspace. */
  async listCases(workspaceId: string, agentId: string): Promise<EvalCase[] | undefined> {
    const agent = await this.container.agentsRepo.getById(workspaceId, agentId);
    if (!agent) return undefined;
    const rows = await this.repo.listCases(agentId);
    return rows.map(toEvalCaseDto);
  }

  /**
   * Remove a case from the agent's eval set. Its run history (`eval_runs`)
   * is cascade-deleted with it. `undefined` when the agent isn't in the
   * workspace (route → 404 "Agent not found"); `false` when the agent exists
   * but the case doesn't belong to it (route → 404 "Case not found").
   */
  async deleteCase(workspaceId: string, agentId: string, caseId: string): Promise<boolean | undefined> {
    const agent = await this.container.agentsRepo.getById(workspaceId, agentId);
    if (!agent) return undefined;
    return this.repo.deleteCase(workspaceId, agentId, caseId);
  }

  /**
   * Run the agent (current prompt/model/skills) against every case in its set
   * (AC-6, AC-7). Empty set → zero LLM calls, empty-convention metrics (AC-8,
   * EC-2). A per-case parse/model failure is isolated as an `errored` trace,
   * excluded from the recall/precision/citation_accuracy denominators
   * (AC-17a, EC-7, EC-8); the run still completes for the remaining cases.
   *
   * Returns `undefined` when the agent isn't in the workspace.
   */
  async run(workspaceId: string, agentId: string): Promise<EvalRun | undefined> {
    const agent = await this.container.agentsRepo.getById(workspaceId, agentId);
    if (!agent) return undefined;

    const start = Date.now();
    const cases = await this.repo.listCases(agentId);

    if (cases.length === 0) {
      // AC-8/EC-2 — no cases, no LLM resolution, no LLM calls at all.
      const emptyScore = score([], { kept: 0, dropped: 0 });
      const batch = await this.repo.insertBatch({
        agentId,
        agentVersion: agent.version,
        recall: emptyScore.recall,
        precision: emptyScore.precision,
        citationAccuracy: emptyScore.citation_accuracy,
        tracesPassed: 0,
        tracesTotal: 0,
        tracesErrored: 0,
        costUsd: null,
      });
      return toEvalRunDto(batch, [], Date.now() - start);
    }

    // Resolved ONCE for the whole run (mirrors run-executor.ts's per-run LLM
    // resolution) — a provider misconfiguration fails the whole run, not a
    // single case; per-case isolation below only covers parse/model-call
    // failures on an otherwise-resolved provider.
    const llm = await this.container.llm(agent.provider as 'openai' | 'anthropic' | 'openrouter');

    const scoredCases: ScoredCase[] = [];
    const runRows: {
      caseId: string;
      actualOutput: unknown;
      status: 'pass' | 'fail' | 'errored';
      pass: boolean | null;
      recall: number | null;
      precision: number | null;
      citationAccuracy: number | null;
      durationMs: number | null;
      costUsd: number | null;
    }[] = [];
    // Pooled grounding counts across every SUCCESSFUL case (an errored case
    // never produced findings to ground) — accumulated as we go.
    let groundingKept = 0;
    let groundingDropped = 0;

    for (const caseRow of cases) {
      const result = await runCase(agent, llm, caseRow);

      if (result.status === 'errored') {
        runRows.push({
          caseId: caseRow.id,
          actualOutput: { error: result.error },
          status: 'errored',
          pass: null,
          recall: null,
          precision: null,
          citationAccuracy: null,
          durationMs: result.durationMs,
          // A case that never reached the LLM (or whose call errored before
          // any billable completion) costs literally zero — distinct from
          // EC-12's "unpriced successful call" (null, not 0).
          costUsd: 0,
        });
        continue;
      }

      const { scoredCase } = result;
      scoredCases.push(scoredCase);
      groundingKept += result.groundingKept;
      groundingDropped += result.groundingDropped;
      // Per-case score (own grounding pool) — used only for this row's
      // display metrics + pass/fail; the batch aggregate below is computed
      // from the correctly-pooled `scoredCases` (macro TP/FP, not an
      // average of per-case ratios).
      const caseScore = score([scoredCase], { kept: result.groundingKept, dropped: result.groundingDropped });
      runRows.push({
        caseId: caseRow.id,
        actualOutput: scoredCase.produced,
        status: caseScore.per_trace[0]!.pass ? 'pass' : 'fail',
        pass: caseScore.per_trace[0]!.pass,
        recall: caseScore.recall,
        precision: caseScore.precision,
        citationAccuracy: caseScore.citation_accuracy,
        durationMs: result.durationMs,
        costUsd: result.costUsd,
      });
    }

    // The batch aggregate — correctly pooled across every non-errored case
    // (macro TP/FP per AC-13, not an average of the per-case ratios above).
    const batchScore = score(scoredCases, { kept: groundingKept, dropped: groundingDropped });

    const tracesErrored = runRows.filter((r) => r.status === 'errored').length;
    const tracesTotal = scoredCases.length;
    const tracesPassed = runRows.filter((r) => r.pass === true).length;
    const totalCost = runRows.reduce<number | null>(
      (sum, r) => (sum === null || r.costUsd === null ? null : sum + r.costUsd),
      0,
    );

    const batch = await this.repo.insertBatch({
      agentId,
      agentVersion: agent.version,
      recall: batchScore.recall,
      precision: batchScore.precision,
      citationAccuracy: batchScore.citation_accuracy,
      tracesPassed,
      tracesTotal,
      tracesErrored,
      costUsd: totalCost,
    });
    await this.repo.insertRunRows(runRows.map((r) => ({ ...r, batchId: batch.id })));

    return toEvalRunDto(batch, batchScore.per_trace, Date.now() - start);
  }

  /** Flat, chronological per-case run history for the agent's set (AC-19). */
  async history(workspaceId: string, agentId: string): Promise<EvalRunRecord[] | undefined> {
    const agent = await this.container.agentsRepo.getById(workspaceId, agentId);
    if (!agent) return undefined;
    const rows = await this.repo.runRecordsForAgent(agentId);
    return rows.map((r) => toEvalRunRecordDto(r.run, r.caseName));
  }

  /** Side-by-side comparison of two runs (batches) of the same agent's set
   *  (AC-20). Returns `undefined` when the agent isn't in the workspace;
   *  throws `NotFoundError` when either run id doesn't belong to this agent. */
  async compare(
    workspaceId: string,
    agentId: string,
    batchIdA: string,
    batchIdB: string,
  ): Promise<{ a: EvalRun; b: EvalRun; delta: ReturnType<typeof toCompareDelta> } | undefined> {
    const agent = await this.container.agentsRepo.getById(workspaceId, agentId);
    if (!agent) return undefined;

    const [batchA, batchB] = await Promise.all([
      this.repo.getBatchForAgent(agentId, batchIdA),
      this.repo.getBatchForAgent(agentId, batchIdB),
    ]);
    if (!batchA || !batchB) throw new NotFoundError('Run not found');

    const [a, b] = await Promise.all([this.toRunDto(batchA), this.toRunDto(batchB)]);
    return { a, b, delta: toCompareDelta(a, b) };
  }

  /** Reconstruct a historical batch's `EvalRun` DTO from its persisted per-case rows. */
  private async toRunDto(batch: EvalRunBatchRow): Promise<EvalRun> {
    const rows = await this.repo.runRecordsForBatch(batch.id);
    const durationMs = rows.reduce((n, r) => n + (r.run.durationMs ?? 0), 0);
    return toEvalRunDto(batch, toPerTrace(rows), durationMs);
  }
}
