import type { Container } from '../../platform/container.js';
import type {
  EvalCase,
  EvalCaseInput,
  EvalCaseEditInput,
  EvalDashboard,
  EvalDashboardSummary,
  EvalOwnerKind,
  EvalRun,
  EvalRunRecord,
  EvalRunResult,
  LLMProvider,
  SkillSource,
} from '@devdigest/shared';
import { NotFoundError, ValidationError } from '../../platform/errors.js';
import { parseUnifiedDiff } from '../../adapters/git/diff-parser.js';
import { resolveFeatureModel } from '../settings/feature-models.js';
import { skillPromptBlock } from '../skills/helpers.js';
import { toAgentDto } from '../agents/helpers.js';
import { EvalRepository, type EvalRunBatchRow } from './repository.js';
import { score, type ScoredCase } from './scoring.js';
import { runCase, type RunCaseConfig } from './runner.js';
import { BARE_SKILL_SYSTEM_PROMPT, SKILL_EVAL_FEATURE_ID } from './constants.js';
import {
  buildDashboard,
  buildInputDiff,
  deriveExpectation,
  toCompareDelta,
  toEvalCaseDto,
  toEvalRunDto,
  toEvalRunRecordDto,
  toPerTrace,
  validateExpectedOutput,
} from './helpers.js';

/**
 * eval module service — use-case orchestration for SPEC-03 (Eval Pipeline).
 * Orchestrates at a HIGH level only: resolve the owner (agent OR skill) → run
 * each case via `runner.ts` (diff-parsing + the `reviewPullRequest` call,
 * isolated per case) → score (`scoring.ts`) → persist via the repository. No
 * Drizzle, no Fastify types here. MUST NOT import `modules/reviews` — the eval
 * module owns its own finding/PR queries (repository.ts) and reruns the agent
 * directly through reviewer-core (via `runner.ts`).
 *
 * Owner-generalized 2026-07-11 (AC-31/AC-32): every public method takes an
 * explicit `ownerKind` ('agent' | 'skill') alongside `ownerId` — the skill
 * seam reaches `container.skillsRepo` (never `modules/skills`' routes/service)
 * exactly like the agent path reaches `container.agentsRepo`, and a bare
 * skill's provider/model resolve via `resolveFeatureModel` (EC-16) rather
 * than requiring an attached agent.
 */
export class EvalService {
  private repo: EvalRepository;

  constructor(private container: Container) {
    this.repo = new EvalRepository(container.db);
  }

  /** True iff `ownerId` exists in the workspace for the given owner kind
   *  (agent → `agentsRepo`, skill → `skillsRepo`). The single guard every
   *  public method below uses before touching `eval_cases`/`eval_run_batches`. */
  private async ownerExists(workspaceId: string, ownerKind: EvalOwnerKind, ownerId: string): Promise<boolean> {
    if (ownerKind === 'agent') return !!(await this.container.agentsRepo.getById(workspaceId, ownerId));
    return !!(await this.container.skillsRepo.getById(workspaceId, ownerId));
  }

  /**
   * Resolve the LLM + run config for an owner's eval run (whole-set or
   * single-case) — resolved ONCE per run (mirrors run-executor.ts's per-run
   * LLM resolution: a provider misconfiguration fails the whole run, not a
   * single case). An agent run reuses its own prompt/model/strategy verbatim
   * (unchanged behavior); a bare skill run (EC-16) uses a generic system
   * prompt + the skill's own body as its one `skills` block, with
   * provider/model from `resolveFeatureModel` (server INSIGHTS 2026-06-22),
   * NOT from any attached agent.
   */
  private async resolveRunConfig(
    workspaceId: string,
    ownerKind: EvalOwnerKind,
    ownerId: string,
  ): Promise<{ llm: LLMProvider; config: RunCaseConfig; version: number | null } | undefined> {
    if (ownerKind === 'agent') {
      const agent = await this.container.agentsRepo.getById(workspaceId, ownerId);
      if (!agent) return undefined;
      const llm = await this.container.llm(agent.provider as 'openai' | 'anthropic' | 'openrouter');
      return {
        llm,
        config: { id: agent.id, systemPrompt: agent.systemPrompt, model: agent.model, strategy: agent.strategy },
        version: agent.version,
      };
    }
    const skill = await this.container.skillsRepo.getById(workspaceId, ownerId);
    if (!skill) return undefined;
    const chosen = await resolveFeatureModel(this.container, workspaceId, SKILL_EVAL_FEATURE_ID);
    const llm = await this.container.llm(chosen.provider);
    return {
      llm,
      config: {
        id: skill.id,
        systemPrompt: BARE_SKILL_SYSTEM_PROMPT,
        model: chosen.model,
        strategy: 'auto',
        skills: [skillPromptBlock({ name: skill.name, body: skill.body, source: skill.source as SkillSource })],
      },
      version: skill.version,
    };
  }

  /**
   * Promote a finding to an eval case (AC-1, AC-2, AC-3, AC-4, AC-4a, AC-31).
   * The owning agent/skill is `ownerId` (the route's `:id`) — NOT derived from
   * the finding's review (which can have a null `agent_id`, e.g. the seed's
   * sample review; confirmed implementation decision, plan §2).
   *
   * Returns `undefined` when the owner isn't in the workspace (route → 404).
   * `created` is `false` on the dedupe path (AC-4a) so the route can reply
   * `200` instead of `201` for an already-existing case.
   */
  async createCaseFromFinding(
    workspaceId: string,
    ownerKind: EvalOwnerKind,
    ownerId: string,
    findingId: string,
  ): Promise<{ evalCase: EvalCase; created: boolean } | undefined> {
    if (!(await this.ownerExists(workspaceId, ownerKind, ownerId))) return undefined;

    // Workspace-scoped finding resolution — mirrors `findingContext` (AC-4):
    // a finding whose review's PR belongs to another workspace is rejected.
    const ctx = await this.repo.findingForCase(findingId);
    if (!ctx || ctx.pull.workspaceId !== workspaceId) {
      throw new NotFoundError('Finding not found');
    }

    // Dedupe (AC-4a/EC-10): a repeated "→ eval case" click returns the
    // existing case rather than creating a duplicate.
    const existing = await this.repo.caseExistsForFinding(ownerKind, ownerId, findingId);
    if (existing) return { evalCase: toEvalCaseDto(existing), created: false };

    // Derive the expected-findings array from the decision — throws (400)
    // when the finding is neither accepted nor dismissed (AC-3, EC-1).
    const expectedOutput = deriveExpectation(ctx.finding);

    // Freeze the finding's own file patch as the case's `input_diff` fragment
    // (R2 recommendation — parses the same way the review path does).
    const prFiles = await this.repo.prFilesFor(ctx.pull.id);
    const file = prFiles.find((f) => f.path === ctx.finding.file);
    const inputDiff = (file && buildInputDiff(file)) ?? '';

    const row = await this.repo.insertCase({
      workspaceId,
      ownerKind,
      ownerId,
      name: `${ctx.finding.title} (${ctx.finding.file}:${ctx.finding.startLine})`,
      inputDiff,
      inputMeta: { finding_id: findingId },
      expectedOutput,
    });
    return { evalCase: toEvalCaseDto(row), created: true };
  }

  /**
   * Manually author a case with NO origin finding (AC-28, US-12). Validates
   * the hand-authored `input_diff` parses into a non-empty diff and the
   * `expected_output` is a well-formed `ExpectedFinding[]` (EC-15) — never
   * persists a case that would be an errored trace by construction.
   */
  async createCaseManual(
    workspaceId: string,
    ownerKind: EvalOwnerKind,
    ownerId: string,
    input: EvalCaseInput,
  ): Promise<EvalCase | undefined> {
    if (!(await this.ownerExists(workspaceId, ownerKind, ownerId))) return undefined;

    const diff = parseUnifiedDiff(input.input_diff);
    if (diff.files.length === 0) {
      throw new ValidationError('input_diff does not parse into a unified diff with at least one file');
    }
    const expectedOutput = validateExpectedOutput(input.expected_output);

    const row = await this.repo.insertCase({
      workspaceId,
      ownerKind,
      ownerId,
      name: input.name,
      inputDiff: input.input_diff,
      inputFiles: input.input_files,
      // No `finding_id` — this case has no origin finding (AC-28).
      inputMeta: input.input_meta ?? {},
      expectedOutput,
      notes: input.notes,
    });
    return toEvalCaseDto(row);
  }

  /** The owner's eval set (AC-5, AC-31). Undefined when the owner isn't in the workspace. */
  async listCases(workspaceId: string, ownerKind: EvalOwnerKind, ownerId: string): Promise<EvalCase[] | undefined> {
    if (!(await this.ownerExists(workspaceId, ownerKind, ownerId))) return undefined;
    const rows = await this.repo.listCases(ownerKind, ownerId);
    return rows.map(toEvalCaseDto);
  }

  /**
   * Edit a case's curatable fields — name / expected_output / notes ONLY
   * (AC-25/26/27, AC-31). The frozen input (input_diff/files/meta) is never
   * touched; prior `eval_runs` history is retained untouched (AC-27, EC-13).
   * Returns `undefined` when the owner isn't in the workspace; throws
   * `NotFoundError` when the case doesn't belong to this owner.
   */
  async editCase(
    workspaceId: string,
    ownerKind: EvalOwnerKind,
    ownerId: string,
    caseId: string,
    patch: EvalCaseEditInput,
  ): Promise<EvalCase | undefined> {
    if (!(await this.ownerExists(workspaceId, ownerKind, ownerId))) return undefined;

    const expectedOutput = patch.expected_output === undefined ? undefined : validateExpectedOutput(patch.expected_output);
    const row = await this.repo.updateCase(workspaceId, ownerKind, ownerId, caseId, {
      name: patch.name,
      expectedOutput,
      notes: patch.notes,
    });
    if (!row) throw new NotFoundError('Case not found');
    return toEvalCaseDto(row);
  }

  /**
   * Remove a case from the owner's eval set. Its run history (`eval_runs`)
   * is cascade-deleted with it. `undefined` when the owner isn't in the
   * workspace (route → 404 "Agent/Skill not found"); `false` when the owner
   * exists but the case doesn't belong to it (route → 404 "Case not found").
   */
  async deleteCase(
    workspaceId: string,
    ownerKind: EvalOwnerKind,
    ownerId: string,
    caseId: string,
  ): Promise<boolean | undefined> {
    if (!(await this.ownerExists(workspaceId, ownerKind, ownerId))) return undefined;
    return this.repo.deleteCase(workspaceId, ownerKind, ownerId, caseId);
  }

  /**
   * Run the owner (current prompt/model/skills) against every case in its set
   * (AC-6, AC-7, AC-31, AC-32). Empty set → zero LLM calls, empty-convention
   * metrics (AC-8, EC-2). A per-case parse/model failure is isolated as an
   * `errored` trace, excluded from the recall/precision/citation_accuracy
   * denominators (AC-17a, EC-7, EC-8); the run still completes for the
   * remaining cases.
   *
   * Returns `undefined` when the owner isn't in the workspace.
   */
  async run(workspaceId: string, ownerKind: EvalOwnerKind, ownerId: string): Promise<EvalRun | undefined> {
    const resolved = await this.resolveRunConfig(workspaceId, ownerKind, ownerId);
    if (!resolved) return undefined;
    const { llm, config, version } = resolved;

    const start = Date.now();
    const cases = await this.repo.listCases(ownerKind, ownerId);

    if (cases.length === 0) {
      // AC-8/EC-2 — no cases, no LLM resolution beyond what's already
      // resolved above, no LLM CALLS at all.
      const emptyScore = score([], { kept: 0, dropped: 0 });
      const batch = await this.repo.insertBatch({
        ownerKind,
        ownerId,
        agentId: ownerKind === 'agent' ? ownerId : null,
        ownerVersion: version,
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
      const result = await runCase(config, llm, caseRow);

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
      ownerKind,
      ownerId,
      agentId: ownerKind === 'agent' ? ownerId : null,
      ownerVersion: version,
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

  /**
   * Run exactly ONE case on demand (AC-29/30, US-13) — not part of a batch
   * (`batch_id` is null on the persisted row). Returns `undefined` when the
   * owner isn't in the workspace; throws `NotFoundError` when the case
   * doesn't belong to this owner.
   */
  async runSingleCase(
    workspaceId: string,
    ownerKind: EvalOwnerKind,
    ownerId: string,
    caseId: string,
  ): Promise<EvalRunResult | undefined> {
    const resolved = await this.resolveRunConfig(workspaceId, ownerKind, ownerId);
    if (!resolved) return undefined;
    const { llm, config, version } = resolved;

    const caseRow = await this.repo.getCase(workspaceId, ownerKind, ownerId, caseId);
    if (!caseRow) throw new NotFoundError('Case not found');

    const result = await runCase(config, llm, caseRow);
    const agentVersionId = version == null ? null : String(version);

    if (result.status === 'errored') {
      const emptyScore = score([], { kept: 0, dropped: 0 });
      const runRow = await this.repo.insertRunRow({
        caseId: caseRow.id,
        batchId: null,
        actualOutput: { error: result.error },
        status: 'errored',
        pass: null,
        recall: null,
        precision: null,
        citationAccuracy: null,
        durationMs: result.durationMs,
        costUsd: 0,
      });
      return {
        run_id: runRow.id,
        case_id: caseRow.id,
        result: {
          recall: emptyScore.recall,
          precision: emptyScore.precision,
          citation_accuracy: emptyScore.citation_accuracy,
          traces_passed: 0,
          traces_total: 0,
          duration_ms: result.durationMs,
          cost_usd: 0,
          per_trace: [],
          traces_errored: 1,
          agent_version_id: agentVersionId,
        },
      };
    }

    const { scoredCase } = result;
    const caseScore = score([scoredCase], { kept: result.groundingKept, dropped: result.groundingDropped });
    const pass = caseScore.per_trace[0]!.pass;
    const runRow = await this.repo.insertRunRow({
      caseId: caseRow.id,
      batchId: null,
      actualOutput: scoredCase.produced,
      status: pass ? 'pass' : 'fail',
      pass,
      recall: caseScore.recall,
      precision: caseScore.precision,
      citationAccuracy: caseScore.citation_accuracy,
      durationMs: result.durationMs,
      costUsd: result.costUsd,
    });

    return {
      run_id: runRow.id,
      case_id: caseRow.id,
      result: {
        recall: caseScore.recall,
        precision: caseScore.precision,
        citation_accuracy: caseScore.citation_accuracy,
        traces_passed: pass ? 1 : 0,
        traces_total: 1,
        duration_ms: result.durationMs,
        cost_usd: result.costUsd,
        per_trace: caseScore.per_trace,
        traces_errored: 0,
        agent_version_id: agentVersionId,
      },
    };
  }

  /** Flat, chronological per-case run history for the owner's set (AC-19, AC-31). */
  async history(workspaceId: string, ownerKind: EvalOwnerKind, ownerId: string): Promise<EvalRunRecord[] | undefined> {
    if (!(await this.ownerExists(workspaceId, ownerKind, ownerId))) return undefined;
    const rows = await this.repo.runRecordsForOwner(ownerKind, ownerId);
    return rows.map((r) => toEvalRunRecordDto(r.run, r.caseName));
  }

  /** Side-by-side comparison of two runs (batches) of the same owner's set
   *  (AC-20). Returns `undefined` when the owner isn't in the workspace;
   *  throws `NotFoundError` when either run id doesn't belong to this owner. */
  async compare(
    workspaceId: string,
    ownerKind: EvalOwnerKind,
    ownerId: string,
    batchIdA: string,
    batchIdB: string,
  ): Promise<{ a: EvalRun; b: EvalRun; delta: ReturnType<typeof toCompareDelta> } | undefined> {
    if (!(await this.ownerExists(workspaceId, ownerKind, ownerId))) return undefined;

    const [batchA, batchB] = await Promise.all([
      this.repo.getBatch(ownerKind, ownerId, batchIdA),
      this.repo.getBatch(ownerKind, ownerId, batchIdB),
    ]);
    if (!batchA || !batchB) throw new NotFoundError('Run not found');

    const [a, b] = await Promise.all([this.toRunDto(batchA), this.toRunDto(batchB)]);
    return { a, b, delta: toCompareDelta(a, b) };
  }

  /**
   * Read-only dashboard aggregate for one owner (AC-36/AC-37/AC-38, EC-17) —
   * derived ENTIRELY from persisted `eval_run_batches`/`eval_runs` rows, zero
   * LLM. Returns `undefined` when the owner isn't in the workspace.
   */
  async dashboardForOwner(
    workspaceId: string,
    ownerKind: EvalOwnerKind,
    ownerId: string,
  ): Promise<EvalDashboard | undefined> {
    if (!(await this.ownerExists(workspaceId, ownerKind, ownerId))) return undefined;

    const [cases, batches, runRecordRows] = await Promise.all([
      this.repo.listCases(ownerKind, ownerId),
      this.repo.listBatches(ownerKind, ownerId),
      this.repo.runRecordsForOwner(ownerKind, ownerId),
    ]);
    const recentRuns = runRecordRows
      .map((r) => toEvalRunRecordDto(r.run, r.caseName))
      .sort((a, b) => (a.ran_at < b.ran_at ? 1 : -1))
      .slice(0, 10);

    return buildDashboard(ownerKind, ownerId, cases.length, batches, recentRuns);
  }

  /**
   * Cross-agent dashboard summary for the workspace-level `/eval` route
   * (AC-36/AC-38, US-15) — every reviewer agent in the workspace with its
   * aggregated metrics + trend, plus a flat "recent eval runs · all agents"
   * feed (each row carries its own `owner_id` to link to that agent's detail
   * page). Zero LLM; derived entirely from persisted rows.
   */
  async workspaceDashboard(workspaceId: string): Promise<EvalDashboardSummary> {
    const agents = await this.container.agentsRepo.list(workspaceId);

    const agentSummaries = await Promise.all(
      agents.map(async (agent) => {
        const batches = await this.repo.listBatches('agent', agent.id);
        const dashboard = buildDashboard('agent', agent.id, 0, batches, []);
        return { agent: toAgentDto(agent), current: dashboard.current, trend: dashboard.trend };
      }),
    );

    const recentRows = await this.repo.recentRunRecordsForOwners(
      'agent',
      agents.map((a) => a.id),
      20,
    );
    const recentRuns = recentRows
      .map((r) => ({ ...toEvalRunRecordDto(r.run, r.caseName), owner_kind: 'agent' as const, owner_id: r.ownerId }))
      .sort((a, b) => (a.ran_at < b.ran_at ? 1 : -1));

    return { agents: agentSummaries, recent_runs: recentRuns };
  }

  /** Reconstruct a historical batch's `EvalRun` DTO from its persisted per-case rows. */
  private async toRunDto(batch: EvalRunBatchRow): Promise<EvalRun> {
    const rows = await this.repo.runRecordsForBatch(batch.id);
    const durationMs = rows.reduce((n, r) => n + (r.run.durationMs ?? 0), 0);
    return toEvalRunDto(batch, toPerTrace(rows), durationMs);
  }
}
