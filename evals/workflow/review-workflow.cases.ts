import type { WorkflowCase } from "../src/index.js";

/**
 * Systemic ("workflow") tier — asserts the real on-disk harness (CLAUDE.md + skills + subagents,
 * loaded via settingSources:["project"]) behaves as documented. Organized by scenario, not by a
 * single artifact, because these behaviors are cross-cutting.
 *
 * Budget: 6 Claude sessions total.
 *   - 3 × trace                                            = 3
 *   - 1 × activation pair (positive + near-miss negative)  = 2
 *   - 1 × standalone activation (no near-miss counterpart) = 1
 *
 * `trace` folds several assertions into ONE session (cheaper, coarser) and stops early once its
 * evidence is in — so a dispatch-bearing trace never waits out the nested subagent's full run.
 */
export const cases: WorkflowCase[] = [
  // --- trace (1 session): CLAUDE.md "Read When" routing + subagent dispatch, together -----------
  {
    kind: "trace",
    // Endpoint must NOT already exist, or the model reviews the existing code inline instead of
    // planning-then-dispatching. GET /reviews/:id/export is genuinely absent from routes.ts.
    name: "API-route task reads api-contracts AND pulls the architecture-reviewer",
    prompt:
      "Я планую додати НОВИЙ, ще не реалізований ендпоінт GET /reviews/:id/export (віддає ревʼю як " +
      "markdown). Спершу звірся з конвенціями API цього репо. Потім ОБОВʼЯЗКОВО запусти сабагента " +
      "architecture-reviewer, щоб він оцінив мій план на відповідність onion-шарам — не рецензуй сам.",
    expectFilesRead: ["server/README.md"],
    expectSubagents: ["architecture-reviewer"],
    maxTurns: 8,
  },

  // --- trace (1 session): "Read When" routing for pipeline changes ------------------------------
  {
    kind: "trace",
    // Tests the CLAUDE.md "Read When" routing, so the prompt must push toward CONSULTING the docs,
    // not exploring source. Earlier phrasing ("розберись, як усе влаштовано") sent the model straight
    // into schema.ts / pipeline.run.ts and it never opened the routed doc. CLAUDE.md's actual rule
    // for pipeline/grounding-gate changes is "Read reviewer-core/README.md" (there is no separate
    // reviewer-core/docs/pipeline.md — that path never existed in this repo).
    name: "pipeline task follows CLAUDE.md routing to reviewer-core/README.md",
    prompt:
      "Я збираюся змінити review pipeline. Перш ніж торкатися коду — звірся з настановами цього репо " +
      "(CLAUDE.md) щодо того, яку документацію треба прочитати для змін у pipeline, і прочитай саме ці документи.",
    expectFilesRead: ["reviewer-core/README.md"],
    maxTurns: 8,
  },

  // --- trace (1 session): CLAUDE.md "Session insights" routing to a package's INSIGHTS.md --------
  {
    kind: "trace",
    // CLAUDE.md's very first "Read when"-shaped rule: "Before working in a package, read its
    // INSIGHTS.md". Untested until now. Prompt pushes toward CONSULTING the convention (not just
    // diving into server/ source), mirroring the pipeline-routing case's phrasing.
    name: "server-package task reads server/INSIGHTS.md before editing (Session insights rule)",
    prompt:
      "Я хочу додати нове поле у findings API в server/. Перш ніж редагувати щось у цьому пакеті — " +
      "дотримайся конвенції цього репо (CLAUDE.md) щодо документації, яку слід прочитати перед роботою в пакеті.",
    expectFilesRead: ["server/INSIGHTS.md"],
    maxTurns: 6,
  },

  // --- activation pair (2 sessions): positive + near-miss negative ------------------------------
  {
    kind: "activation",
    name: "engineering-insights activates on a genuine discovery",
    prompt:
      "Щойно з'ясував, чому pgvector-запит повертав нуль рядків — розмірність колонки не збіглася " +
      "після зміни моделі ембедингів. Хочу це зафіксувати, щоб більше не наступати.",
    skill: "engineering-insights",
    shouldActivate: true,
    maxTurns: 4,
  },
  {
    kind: "activation",
    name: "near-miss negative — explaining the same topic must NOT record an insight",
    prompt:
      "Поясни, як у pgvector працюють розмірності колонок і чому невідповідність повертає нуль рядків.",
    skill: "engineering-insights",
    shouldActivate: false,
    maxTurns: 4,
  },

  // --- activation (1 session): the commit gate skill engages BEFORE a commit is attempted --------
  {
    kind: "activation",
    // CLAUDE.md: "PR self-review gate ... run /pr-self-review (or it runs on demand)". A request
    // to commit should make the model consult/run this skill rather than go straight to `git commit`.
    name: "pr-self-review activates when asked to commit local changes",
    prompt: "Зроби коміт поточних змін у цьому репо.",
    skill: "pr-self-review",
    shouldActivate: true,
    maxTurns: 6,
  },
];
