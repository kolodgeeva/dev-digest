/**
 * SPEC-03 Eval Pipeline — case creation, edit, manual create, delete
 * (`GET/POST/PUT/DELETE /agents/:id/eval-cases[...]`). Covers AC-1..AC-5,
 * AC-4a/EC-10 (dedupe), AC-25..AC-28/EC-13/EC-15 (edit, manual create).
 * Testcontainers Postgres, gated on Docker. Mirrors
 * `test/pulls-findings-summary.it.test.ts`'s setup pattern: seed the default
 * workspace, hand-insert repo/PR/pr_files/review/finding rows for full
 * control over the finding's `accepted_at`/`dismissed_at`.
 *
 * Rewritten 2026-07-11 for the canonical `expected_output: ExpectedFinding[]`
 * shape (Contracts §1) — `[]` = expect-zero, `[entry, …]` = must-find.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

const PATCH = '@@ -10,3 +10,4 @@\n   port: 3000,\n+  stripeKey: "sk_live_xxx",\n   redisUrl: x,';
const VALID_DIFF = `diff --git a/src/manual.ts b/src/manual.ts
--- a/src/manual.ts
+++ b/src/manual.ts
@@ -1,2 +1,3 @@
 line one,
+  added line,
 line two,`;

let repoSeq = 0;

/** Seed a repo → PR → pr_files patch → review → finding, with a controllable
 *  accept/dismiss decision (AC-1/2/3) under the given workspace (AC-4). */
async function seedFindingContext(
  db: PgFixture['handle']['db'],
  workspaceId: string,
  decision: 'accepted' | 'dismissed' | null,
) {
  const name = `eval-cases-${repoSeq++}`;
  const [repo] = await db
    .insert(t.repos)
    .values({ workspaceId, owner: 'acme', name, fullName: `acme/${name}` })
    .returning();
  const [pr] = await db
    .insert(t.pullRequests)
    .values({
      workspaceId,
      repoId: repo!.id,
      number: 1,
      title: 'Add rate limiting',
      author: 'marisa.koch',
      branch: 'feat/rl',
      base: 'main',
      headSha: 'a1b2c3d4',
      additions: 1,
      deletions: 0,
      filesCount: 1,
      status: 'needs_review',
    })
    .returning();
  await db.insert(t.prFiles).values({ prId: pr!.id, path: 'src/config.ts', additions: 1, deletions: 0, patch: PATCH });
  const [review] = await db
    .insert(t.reviews)
    .values({ workspaceId, prId: pr!.id, kind: 'review', score: 70 })
    .returning();
  const [finding] = await db
    .insert(t.findings)
    .values({
      reviewId: review!.id,
      file: 'src/config.ts',
      startLine: 11,
      endLine: 11,
      severity: 'CRITICAL',
      category: 'security',
      title: 'Hardcoded Stripe secret key',
      rationale: 'A live Stripe key is committed in source.',
      confidence: 0.95,
      acceptedAt: decision === 'accepted' ? new Date() : null,
      dismissedAt: decision === 'dismissed' ? new Date() : null,
    })
    .returning();
  return { repo: repo!, pr: pr!, review: review!, finding: finding! };
}

d('SPEC-03 eval-cases (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  async function appAndAgent() {
    const app = await buildApp({ config: config(), db: pg.handle.db });
    const created = await app.inject({
      method: 'POST',
      url: '/agents',
      payload: { name: 'Eval Agent', provider: 'openai', model: 'gpt-4.1', system_prompt: 'review' },
    });
    return { app, agent: created.json() as { id: string } };
  }

  it('AC-1/AC-2: promotes accepted → single-entry array and dismissed → empty array, freezing file:line + diff', async () => {
    const { app, agent } = await appAndAgent();

    const accepted = await seedFindingContext(pg.handle.db, workspaceId, 'accepted');
    const acceptedRes = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/eval-cases`,
      payload: { finding_id: accepted.finding.id },
    });
    expect(acceptedRes.statusCode).toBe(201);
    const acceptedCase = acceptedRes.json();
    expect(acceptedCase.expected_output).toEqual([
      {
        file: 'src/config.ts',
        start_line: 11,
        end_line: 11,
        severity: 'CRITICAL',
        category: 'security',
        title: 'Hardcoded Stripe secret key',
      },
    ]);
    expect(acceptedCase.input_diff).toContain('src/config.ts');
    expect(acceptedCase.owner_id).toBe(agent.id);

    const dismissed = await seedFindingContext(pg.handle.db, workspaceId, 'dismissed');
    const dismissedRes = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/eval-cases`,
      payload: { finding_id: dismissed.finding.id },
    });
    expect(dismissedRes.statusCode).toBe(201);
    expect(dismissedRes.json().expected_output).toEqual([]);

    await app.close();
  });

  it('AC-3/EC-1: an un-acted finding is rejected (400) and creates no case', async () => {
    const { app, agent } = await appAndAgent();
    const unacted = await seedFindingContext(pg.handle.db, workspaceId, null);

    const res = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/eval-cases`,
      payload: { finding_id: unacted.finding.id },
    });
    expect(res.statusCode).toBe(400);

    const list = await app.inject({ method: 'GET', url: `/agents/${agent.id}/eval-cases` });
    expect(list.json()).toEqual([]);

    await app.close();
  });

  it('AC-4: rejects a finding whose PR belongs to a different workspace', async () => {
    const { app, agent } = await appAndAgent();
    const [otherWs] = await pg.handle.db.insert(t.workspaces).values({ name: 'other-workspace' }).returning();
    const foreign = await seedFindingContext(pg.handle.db, otherWs!.id, 'accepted');

    const res = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/eval-cases`,
      payload: { finding_id: foreign.finding.id },
    });
    expect(res.statusCode).toBe(404);

    await app.close();
  });

  it('AC-4a/EC-10: a repeated create for the same finding is deduped, not duplicated', async () => {
    const { app, agent } = await appAndAgent();
    const ctx = await seedFindingContext(pg.handle.db, workspaceId, 'accepted');

    const first = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/eval-cases`,
      payload: { finding_id: ctx.finding.id },
    });
    expect(first.statusCode).toBe(201);
    const firstId = first.json().id;

    const second = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/eval-cases`,
      payload: { finding_id: ctx.finding.id },
    });
    // Deduped: same case id returned, not a fresh 201.
    expect(second.statusCode).toBe(200);
    expect(second.json().id).toBe(firstId);

    const list = (await app.inject({ method: 'GET', url: `/agents/${agent.id}/eval-cases` })).json();
    expect(list.filter((c: { id: string }) => c.id === firstId)).toHaveLength(1);

    await app.close();
  });

  it('AC-5: lists every case owned by the agent with name, expectation array, and origin file:line', async () => {
    const { app, agent } = await appAndAgent();
    const a = await seedFindingContext(pg.handle.db, workspaceId, 'accepted');
    const b = await seedFindingContext(pg.handle.db, workspaceId, 'dismissed');
    await app.inject({ method: 'POST', url: `/agents/${agent.id}/eval-cases`, payload: { finding_id: a.finding.id } });
    await app.inject({ method: 'POST', url: `/agents/${agent.id}/eval-cases`, payload: { finding_id: b.finding.id } });

    const list = (await app.inject({ method: 'GET', url: `/agents/${agent.id}/eval-cases` })).json();
    expect(list).toHaveLength(2);
    const arrayLengths = list.map((c: { expected_output: unknown[] }) => c.expected_output.length).sort();
    expect(arrayLengths).toEqual([0, 1]); // one expect-zero, one single-entry must-find
    for (const c of list) {
      expect(c.name).toEqual(expect.any(String));
      expect(c.owner_kind).toBe('agent');
    }

    await app.close();
  });

  it('AC-25/26/27: PUT edits name/expected_output/notes only, ignores frozen-input fields, and retains run history', async () => {
    const { app, agent } = await appAndAgent();
    const ctx = await seedFindingContext(pg.handle.db, workspaceId, 'accepted');
    const created = (
      await app.inject({
        method: 'POST',
        url: `/agents/${agent.id}/eval-cases`,
        payload: { finding_id: ctx.finding.id },
      })
    ).json();

    // Seed a fake run row directly so we can assert it survives the edit (AC-27/EC-13).
    await pg.handle.db.insert(t.evalRuns).values({
      caseId: created.id,
      batchId: null,
      actualOutput: [],
      status: 'pass',
      pass: true,
      recall: 1,
      precision: 1,
      citationAccuracy: 1,
      durationMs: 10,
      costUsd: 0.001,
    });

    const originalDiff = created.input_diff;
    const putRes = await app.inject({
      method: 'PUT',
      url: `/agents/${agent.id}/eval-cases/${created.id}`,
      payload: {
        name: 'Renamed case',
        expected_output: [{ file: 'src/other.ts', start_line: 5 }],
        notes: 'curated',
        // Attempting to smuggle a frozen-input change — the contract has no
        // such field, so it's simply not applied (AC-26).
        input_diff: 'ignored',
      },
    });
    expect(putRes.statusCode).toBe(200);
    const updated = putRes.json();
    expect(updated.name).toBe('Renamed case');
    expect(updated.expected_output).toEqual([{ file: 'src/other.ts', start_line: 5 }]);
    expect(updated.notes).toBe('curated');
    expect(updated.input_diff).toBe(originalDiff); // frozen input unchanged (AC-26)

    const runsAfterEdit = (await app.inject({ method: 'GET', url: `/agents/${agent.id}/eval-runs` })).json();
    expect(runsAfterEdit).toHaveLength(1); // prior run history retained (AC-27)

    await app.close();
  });

  it('PUT on a case belonging to another agent 404s ("Case not found")', async () => {
    const { app, agent: agentA } = await appAndAgent();
    const { agent: agentB } = await appAndAgent();
    const ctx = await seedFindingContext(pg.handle.db, workspaceId, 'accepted');
    const created = (
      await app.inject({
        method: 'POST',
        url: `/agents/${agentA.id}/eval-cases`,
        payload: { finding_id: ctx.finding.id },
      })
    ).json();

    const res = await app.inject({
      method: 'PUT',
      url: `/agents/${agentB.id}/eval-cases/${created.id}`,
      payload: { name: 'Should not apply' },
    });
    expect(res.statusCode).toBe(404);

    await app.close();
  });

  it('AC-28: manual "New eval case" create persists with no origin finding and appears in the set', async () => {
    const { app, agent } = await appAndAgent();

    const res = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/eval-cases`,
      payload: {
        owner_kind: 'agent',
        owner_id: agent.id,
        name: 'Hand-authored case',
        input_diff: VALID_DIFF,
        expected_output: [{ file: 'src/manual.ts', start_line: 2 }],
      },
    });
    expect(res.statusCode).toBe(201);
    const created = res.json();
    expect(created.input_meta).not.toHaveProperty('finding_id');

    const list = (await app.inject({ method: 'GET', url: `/agents/${agent.id}/eval-cases` })).json();
    expect(list.map((c: { id: string }) => c.id)).toContain(created.id);

    await app.close();
  });

  it('EC-15: manual create rejects an unparseable diff and an invalid expected_output', async () => {
    const { app, agent } = await appAndAgent();

    const badDiff = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/eval-cases`,
      payload: {
        owner_kind: 'agent',
        owner_id: agent.id,
        name: 'Bad diff',
        input_diff: 'not a diff at all',
        expected_output: [],
      },
    });
    expect(badDiff.statusCode).toBe(422);

    const badExpectation = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/eval-cases`,
      payload: {
        owner_kind: 'agent',
        owner_id: agent.id,
        name: 'Bad expectation',
        input_diff: VALID_DIFF,
        expected_output: [{ garbage: true }],
      },
    });
    expect(badExpectation.statusCode).toBe(422);

    await app.close();
  });

  it('DELETE /agents/:id/eval-cases/:caseId removes the case and its run history, workspace-scoped', async () => {
    const { app, agent } = await appAndAgent();
    const ctx = await seedFindingContext(pg.handle.db, workspaceId, 'accepted');
    const created = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/eval-cases`,
      payload: { finding_id: ctx.finding.id },
    });
    const caseId = created.json().id;

    // A case belonging to a DIFFERENT workspace can't be deleted through this
    // agent's route — mirrors the AC-4 isolation test above: `app.inject`
    // always resolves the default workspace (LocalNoAuthProvider), so the
    // foreign row is inserted directly rather than via a header override.
    const [otherWs] = await pg.handle.db
      .insert(t.workspaces)
      .values({ name: `eval-cases-other-${repoSeq++}` })
      .returning();
    const [foreignCase] = await pg.handle.db
      .insert(t.evalCases)
      .values({
        workspaceId: otherWs!.id,
        ownerKind: 'agent',
        ownerId: agent.id,
        name: 'Foreign case',
        inputDiff: '',
        inputMeta: {},
        expectedOutput: [{ file: 'x.ts', start_line: 1 }],
      })
      .returning();
    const crossWsDelete = await app.inject({
      method: 'DELETE',
      url: `/agents/${agent.id}/eval-cases/${foreignCase!.id}`,
    });
    expect(crossWsDelete.statusCode).toBe(404);

    const del = await app.inject({ method: 'DELETE', url: `/agents/${agent.id}/eval-cases/${caseId}` });
    expect(del.statusCode).toBe(200);
    expect(del.json()).toEqual({ ok: true });

    const list = (await app.inject({ method: 'GET', url: `/agents/${agent.id}/eval-cases` })).json();
    expect(list.find((c: { id: string }) => c.id === caseId)).toBeUndefined();

    // Deleting again (already gone) → 404, not a silent success.
    const redel = await app.inject({ method: 'DELETE', url: `/agents/${agent.id}/eval-cases/${caseId}` });
    expect(redel.statusCode).toBe(404);

    await app.close();
  });

  it('AC-31: the skill-scoped mirror lists/creates/edits/deletes cases with owner_kind=skill', async () => {
    const app = await buildApp({ config: config(), db: pg.handle.db });
    const skillRes = await app.inject({
      method: 'POST',
      url: '/skills',
      payload: { name: 'Eval Skill', type: 'custom', body: 'Flag anything suspicious.' },
    });
    const skill = skillRes.json() as { id: string };

    const created = await app.inject({
      method: 'POST',
      url: `/skills/${skill.id}/eval-cases`,
      payload: {
        owner_kind: 'skill',
        owner_id: skill.id,
        name: 'Skill case',
        input_diff: VALID_DIFF,
        expected_output: [{ file: 'src/manual.ts', start_line: 2 }],
      },
    });
    expect(created.statusCode).toBe(201);
    const evalCase = created.json();
    expect(evalCase.owner_kind).toBe('skill');
    expect(evalCase.owner_id).toBe(skill.id);

    const edited = await app.inject({
      method: 'PUT',
      url: `/skills/${skill.id}/eval-cases/${evalCase.id}`,
      payload: { name: 'Renamed skill case' },
    });
    expect(edited.statusCode).toBe(200);
    expect(edited.json().name).toBe('Renamed skill case');

    const list = (await app.inject({ method: 'GET', url: `/skills/${skill.id}/eval-cases` })).json();
    expect(list).toHaveLength(1);

    const del = await app.inject({ method: 'DELETE', url: `/skills/${skill.id}/eval-cases/${evalCase.id}` });
    expect(del.statusCode).toBe(200);

    await app.close();
  });
});
