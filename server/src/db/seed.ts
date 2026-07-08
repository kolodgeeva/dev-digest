import 'dotenv/config';
import { createDb, type Db } from './client.js';
import * as t from './schema.js';
import { eq, and, inArray, sql } from 'drizzle-orm';
import {
  GENERAL_REVIEWER_PROMPT,
  SECURITY_REVIEWER_PROMPT,
  PERFORMANCE_REVIEWER_PROMPT,
} from './seed-prompts.js';
import { SEED_SKILLS } from './seed-skills.js';
// SPEC-03 (Eval Pipeline) — reused so a seeded eval case's frozen `input_diff`
// is byte-identical in shape to what the real "→ eval case" action freezes
// (these are pure functions; importing them here is not a module-layering
// violation — db/seed.ts sits outside `src/modules/**`, which is what
// `.dependency-cruiser.cjs`'s rules match on).
import { buildInputDiff, deriveExpectation } from '../modules/eval/helpers.js';

/** Default provider/model for the built-in reviewer agents. */
const DEFAULT_PROVIDER = 'openrouter' as const;
const DEFAULT_MODEL = 'deepseek/deepseek-v4-flash';

/**
 * Seed the starter's demo data. Idempotent: re-running upserts the default
 * workspace/user and the demo fixtures.
 *
 * Seeds: default workspace + system user + membership, default settings,
 * demo repo (acme/payments-api), PR #482 with files/commits, a sample review
 * with a few findings, the three built-in agents (General + Security +
 * Performance), all on the default openrouter/deepseek-v4-flash provider+model,
 * and a set of demo skills (see `seed-skills.ts`) linked to those agents.
 *
 * Course lessons populate the remaining tables (conventions, memory, eval, …)
 * once their features are built — they start empty here.
 */

export const DEFAULT_WORKSPACE_NAME = 'default';
export const SYSTEM_USER_EMAIL = 'you@local';

export async function seed(db: Db): Promise<{ workspaceId: string; userId: string }> {
  // ---- workspace + user (no-auth defaults) ----
  let [ws] = await db
    .select()
    .from(t.workspaces)
    .where(eq(t.workspaces.name, DEFAULT_WORKSPACE_NAME));
  if (!ws) {
    [ws] = await db
      .insert(t.workspaces)
      .values({ name: DEFAULT_WORKSPACE_NAME })
      .returning();
  }
  const workspaceId = ws!.id;

  let [user] = await db.select().from(t.users).where(eq(t.users.email, SYSTEM_USER_EMAIL));
  if (!user) {
    [user] = await db
      .insert(t.users)
      .values({ email: SYSTEM_USER_EMAIL, name: 'You' })
      .returning();
  }
  const userId = user!.id;

  await db
    .insert(t.workspaceMembers)
    .values({ workspaceId, userId, role: 'owner' })
    .onConflictDoNothing();

  // ---- default settings ----
  const defaultSettings: Record<string, unknown> = {
    polling_interval_min: 5,
    theme: 'dark',
    density: 'regular',
    sync_to_folder: true,
  };
  for (const [key, value] of Object.entries(defaultSettings)) {
    await db
      .insert(t.settings)
      .values({ workspaceId, userId, key, value })
      .onConflictDoNothing();
  }

  // ---- demo repo (acme/payments-api) ----
  let [repo] = await db
    .select()
    .from(t.repos)
    .where(and(eq(t.repos.workspaceId, workspaceId), eq(t.repos.fullName, 'acme/payments-api')));
  if (!repo) {
    [repo] = await db
      .insert(t.repos)
      .values({
        workspaceId,
        owner: 'acme',
        name: 'payments-api',
        fullName: 'acme/payments-api',
        defaultBranch: 'main',
        clonePath: null,
        createdBy: userId,
      })
      .returning();
  }
  const repoId = repo!.id;

  // ---- PR #482 (rate limiting) ----
  let [pr] = await db
    .select()
    .from(t.pullRequests)
    .where(and(eq(t.pullRequests.repoId, repoId), eq(t.pullRequests.number, 482)));
  if (!pr) {
    [pr] = await db
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId,
        number: 482,
        title: 'Add rate limiting to public API endpoints',
        author: 'marisa.koch',
        branch: 'feat/rate-limit-public',
        base: 'main',
        headSha: 'a1b2c3d4e5f6',
        additions: 247,
        deletions: 38,
        filesCount: 9,
        status: 'needs_review',
        body: 'Add rate limiting to public API endpoints to prevent abuse from unauthenticated clients.',
      })
      .returning();

    // pr_files (subset). `patch` bodies are hand-crafted hunks whose new-side
    // line numbers line up with the findings below (SPEC-03 eval seeding
    // needs a patch that actually PARSES + covers the finding's file:line, so
    // the promoted eval cases' frozen diff is runnable, not empty).
    await db.insert(t.prFiles).values([
      {
        prId: pr!.id,
        path: 'src/middleware/ratelimit.ts',
        additions: 84,
        deletions: 0,
        patch:
          '@@ -0,0 +40,5 @@\n' +
          '+const buckets = new Map();\n' +
          '+function getBucket(key) {\n' +
          "+  if (!buckets.has(key)) buckets.set(key, { tokens: 10 });\n" +
          '+  return buckets.get(key);\n' +
          '+}',
      },
      {
        prId: pr!.id,
        path: 'src/api/public/webhooks.ts',
        additions: 31,
        deletions: 6,
        patch:
          '@@ -0,0 +14,5 @@\n' +
          "+app.post('/webhooks/stripe', (req, res) => {\n" +
          '+  const event = req.body;\n' +
          '+  // TODO: verify event signature\n' +
          '+  handleEvent(event);\n' +
          '+});',
      },
      {
        prId: pr!.id,
        path: 'src/config.ts',
        additions: 4,
        deletions: 0,
        patch:
          '@@ -0,0 +9,4 @@\n' +
          '+export const config = {\n' +
          "+  host: 'localhost',\n" +
          '+  port: 3000,\n' +
          "+  apiKey: 'sk_live_51H8xJ2eZvKYlo2CTiJ9xYz1',",
      },
      {
        prId: pr!.id,
        path: 'src/api/users.ts',
        additions: 7,
        deletions: 2,
        patch:
          '@@ -0,0 +45,8 @@\n' +
          '+export async function listUsers(req, res) {\n' +
          '+  const ids = await getUserIds();\n' +
          '+  const users = [];\n' +
          '+  for (const id of ids) {\n' +
          "+    const u = await db.query('SELECT * FROM users WHERE id = ?', [id]);\n" +
          '+    users.push(u);\n' +
          '+  }\n' +
          '+  res.json(users);',
      },
    ]);

    // pr_commits
    await db.insert(t.prCommits).values({
      prId: pr!.id,
      sha: 'a1b2c3d4e5f6',
      message: 'Add token-bucket rate limiter',
      author: 'marisa.koch',
    });

    // a sample review + findings so the PR shows results before the first run
    const [review] = await db
      .insert(t.reviews)
      .values({
        workspaceId,
        prId: pr!.id,
        kind: 'review',
        verdict: 'request_changes',
        summary:
          'Solid middleware approach, but a Stripe secret key is committed in plaintext and the user-list endpoint introduces an N+1 query under the new limiter.',
        score: 61,
        model: 'seed',
      })
      .returning();

    // Five findings, each already decided (accepted/dismissed) — SPEC-03's
    // eval seed promotes these into ≥5 demo `eval_cases` for the General
    // Reviewer agent below, reusing real seeded decisions rather than
    // hand-written eval fixtures (spec Dependencies "seed source").
    await db.insert(t.findings).values([
      {
        reviewId: review!.id,
        file: 'src/config.ts',
        startLine: 12,
        endLine: 12,
        severity: 'CRITICAL',
        category: 'security',
        title: 'Hardcoded Stripe secret key in commit',
        rationale: 'Line 12 contains a literal `sk_live_` Stripe secret key.',
        suggestion: 'Move to env var and rotate the key immediately.',
        confidence: 0.98,
        acceptedAt: new Date(), // must_find
      },
      {
        reviewId: review!.id,
        file: 'src/api/users.ts',
        startLine: 45,
        endLine: 52,
        severity: 'WARNING',
        category: 'perf',
        title: 'N+1 query in user list endpoint',
        rationale: 'Loop issues one query per user → N+1.',
        suggestion: 'Use a single IN query and group in memory.',
        confidence: 0.86,
        dismissedAt: new Date(), // must_not_flag
      },
      {
        reviewId: review!.id,
        file: 'src/api/public/webhooks.ts',
        startLine: 14,
        endLine: 18,
        severity: 'CRITICAL',
        category: 'security',
        title: 'Stripe webhook handler does not verify the event signature',
        rationale: 'The handler trusts `req.body` without checking the Stripe-Signature header.',
        suggestion: 'Verify the signature with the webhook secret before processing the event.',
        confidence: 0.93,
        acceptedAt: new Date(), // must_find
      },
      {
        reviewId: review!.id,
        file: 'src/middleware/ratelimit.ts',
        startLine: 40,
        endLine: 44,
        severity: 'SUGGESTION',
        category: 'bug',
        title: 'In-memory rate-limit buckets reset on process restart',
        rationale: 'Acceptable for a single-instance deploy; flagged only as a future-scaling note.',
        suggestion: 'Move buckets to Redis if the API ever runs with >1 instance.',
        confidence: 0.55,
        dismissedAt: new Date(), // must_not_flag — noise for this deploy
      },
      {
        reviewId: review!.id,
        file: 'src/config.ts',
        startLine: 10,
        endLine: 10,
        severity: 'SUGGESTION',
        category: 'style',
        title: 'Hardcoded port number',
        rationale: '`port: 3000` is a literal; low-risk style nit.',
        suggestion: 'Read from `process.env.PORT` with a default.',
        confidence: 0.4,
        dismissedAt: new Date(), // must_not_flag — not worth flagging
      },
    ]);
  }

  // ---- built-in agents (the three starter presets) ----
  // Prompt bodies live in ./seed-prompts.ts (mirrored in docs/agent-prompts/*.md).
  const seedAgents: Array<typeof t.agents.$inferInsert> = [
    {
      workspaceId,
      name: 'General Reviewer',
      description: 'Reviews a PR diff for bugs, correctness, and clarity.',
      provider: DEFAULT_PROVIDER,
      model: DEFAULT_MODEL,
      systemPrompt: GENERAL_REVIEWER_PROMPT,
      enabled: true,
      version: 1,
      createdBy: userId,
    },
    {
      workspaceId,
      name: 'Security Reviewer',
      description: 'Flags secrets, injection, SSRF and the lethal trifecta before merge.',
      provider: DEFAULT_PROVIDER,
      model: DEFAULT_MODEL,
      systemPrompt: SECURITY_REVIEWER_PROMPT,
      enabled: true,
      version: 1,
      createdBy: userId,
    },
    {
      workspaceId,
      name: 'Performance Reviewer',
      description: 'Catches N+1 queries, missing indexes, and hot-path allocations.',
      provider: DEFAULT_PROVIDER,
      model: DEFAULT_MODEL,
      systemPrompt: PERFORMANCE_REVIEWER_PROMPT,
      enabled: true,
      version: 1,
      createdBy: userId,
    },
  ];
  for (const a of seedAgents) {
    const [existing] = await db
      .select()
      .from(t.agents)
      .where(and(eq(t.agents.workspaceId, workspaceId), eq(t.agents.name, a.name)));
    if (!existing) await db.insert(t.agents).values(a);
  }

  // ---- eval cases (SPEC-03 — promote ≥5 decided demo findings) ----
  // Idempotent: only promotes findings that don't already have a case (dedupe
  // via `input_meta.finding_id`, mirroring the real "→ eval case" action's
  // AC-4a guard), so re-running the seed never creates duplicates.
  {
    const [generalReviewer] = await db
      .select({ id: t.agents.id })
      .from(t.agents)
      .where(and(eq(t.agents.workspaceId, workspaceId), eq(t.agents.name, 'General Reviewer')));
    const [demoPr] = await db
      .select()
      .from(t.pullRequests)
      .where(and(eq(t.pullRequests.repoId, repoId), eq(t.pullRequests.number, 482)));

    if (generalReviewer && demoPr) {
      const demoReviews = await db.select().from(t.reviews).where(eq(t.reviews.prId, demoPr.id));
      const demoReviewIds = demoReviews.map((r) => r.id);
      const demoFindings = demoReviewIds.length
        ? await db.select().from(t.findings).where(inArray(t.findings.reviewId, demoReviewIds))
        : [];
      const decidedFindings = demoFindings.filter((f) => f.acceptedAt || f.dismissedAt);
      const demoPrFiles = await db.select().from(t.prFiles).where(eq(t.prFiles.prId, demoPr.id));

      for (const finding of decidedFindings) {
        const [existingCase] = await db
          .select({ id: t.evalCases.id })
          .from(t.evalCases)
          .where(sql`${t.evalCases.inputMeta} ->> 'finding_id' = ${finding.id}`);
        if (existingCase) continue;

        const file = demoPrFiles.find((f) => f.path === finding.file);
        const inputDiff = (file && buildInputDiff(file)) ?? '';
        await db.insert(t.evalCases).values({
          workspaceId,
          ownerKind: 'agent',
          ownerId: generalReviewer.id,
          name: `${finding.title} (${finding.file}:${finding.startLine})`,
          inputDiff,
          inputMeta: { finding_id: finding.id },
          expectedOutput: deriveExpectation(finding),
        });
      }
    }
  }

  // ---- demo skills + agent links (lesson A1) ----
  // Reusable review skills (see ./seed-skills.ts), upserted by name and linked
  // to the built-in agents. Body snapshot v1 mirrors the repository's real
  // versioning; the per-agent link `order` is the prompt-injection order.
  const agentRows = await db
    .select({ id: t.agents.id, name: t.agents.name })
    .from(t.agents)
    .where(eq(t.agents.workspaceId, workspaceId));
  const agentIdByName = new Map(agentRows.map((a) => [a.name, a.id]));
  const linkOrderByAgent = new Map<string, number>(); // next free order slot per agent

  for (const sk of SEED_SKILLS) {
    let [skill] = await db
      .select()
      .from(t.skills)
      .where(and(eq(t.skills.workspaceId, workspaceId), eq(t.skills.name, sk.name)));
    if (!skill) {
      [skill] = await db
        .insert(t.skills)
        .values({
          workspaceId,
          name: sk.name,
          description: sk.description,
          type: sk.type,
          source: sk.source,
          body: sk.body,
          enabled: sk.enabled ?? true,
          version: 1,
          ...(sk.evidenceFiles ? { evidenceFiles: sk.evidenceFiles } : {}),
        })
        .returning();
      await db
        .insert(t.skillVersions)
        .values({ skillId: skill!.id, version: 1, body: skill!.body })
        .onConflictDoNothing();
    }

    for (const agentName of sk.linkTo ?? []) {
      const agentId = agentIdByName.get(agentName);
      if (!agentId) continue;
      const order = linkOrderByAgent.get(agentId) ?? 0;
      linkOrderByAgent.set(agentId, order + 1);
      await db
        .insert(t.agentSkills)
        .values({ agentId, skillId: skill!.id, order })
        .onConflictDoNothing();
    }
  }

  return { workspaceId, userId };
}

// CLI entrypoint
if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is required');
    process.exit(1);
  }
  const handle = createDb(url);
  seed(handle.db)
    .then(async (r) => {
      console.log('✓ seeded', r);
      await handle.close();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('✗ seed failed:', err);
      await handle.close();
      process.exit(1);
    });
}
