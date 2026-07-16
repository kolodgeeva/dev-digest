# Spec: Export to CI  |  Spec ID: SPEC-04  |  Status: approved

## Problem & why

Today a "debugged" DevDigest review agent only runs from a developer's own machine (the
studio). The agent — model + system prompt + linked skills + settings — is fully tuned, but
the rest of the team can't use it: nothing reviews their PRs unless that one developer runs
the studio locally against each PR. **Exporting to CI is the moment the tool becomes shared.**
It deploys a configured agent onto a *target* repo's GitHub Actions so the agent reviews
*every* PR automatically, with no dependency on anyone's local machine.

The mechanism: a configured agent serializes to a manifest `.devdigest/agents/<slug>.yaml`,
validated by the **same `AgentManifest` Zod schema** in both the studio (producer) and the CI
runner (consumer) — one contract, two consumers. The artifact that runs in CI must be
**byte-identical** to what ran locally; there must never be a "CI has a slightly different
prompt version" drift.

Moving the agent into CI opens a security channel that did not exist when it only ran
locally — this is the load-bearing reason the security requirements below are hard, not
nice-to-have (see **Non-functional → Security** and the Untrusted-inputs section).

## Goals / Non-goals

### Goals
- An **Export Wizard** (Target → Preview → Configure → Install) on the agent's **CI tab**
  that generates a self-contained CI bundle for **GitHub Actions** and installs it into a
  target repo by opening a PR (or by exporting files as a zip).
- The generated GitHub Actions workflow is **self-contained** (runs the bundled
  `agent-runner`, references no external marketplace action) and **secure by construction**
  (minimal permissions, no secrets in committed files, `pull_request` not
  `pull_request_target`, no comment-triggered actions).
- The agent runs the **exact same `reviewer-core` engine** (grounding gate included) in CI as
  locally, producing findings comparable 1:1 against a local run of the same diff.
- A deterministic verdict gate (`ci_fail_on`, never the model's self-reported verdict) that,
  combined with a repo branch-protection **required status check**, functionally blocks merge
  — with **no GitHub App**.
- A **CI tab** (installations grouped by repo + this agent's CI run history + a "Fail CI on"
  selector) and a workspace-level **CI Runs page** (all ingested runs), both fed by ingesting
  the `devdigest-result.json` artifact back into the DB.

### Non-goals (explicit boundaries)
- **CircleCI, Jenkins, Generic CLI**: shown as selectable-looking-but-disabled ("coming
  soon") options only. No file generation, no install logic for them in this spec/phase.
- **The multi-agent-review service and the PR feed** — owned by separate, already-scoped
  work (a sibling worktree). This spec must not touch them.
- **Memory content.** `.devdigest/memory.jsonl` is generated **empty** for a fresh agent;
  populating it arrives in a later feature. This spec only reserves the file.
- **Secret verification.** The wizard surfaces required secrets but does **not** verify they
  exist in the target repo.
- **The `agent-runner` package itself** is already built and is **not** re-implemented here;
  this spec depends on it and must stay consistent with its behavior (see Dependencies). The
  net-new work is the server `ci` module (routes + generation + orchestration + ingest), the
  Export Wizard UI, the CI Runs page, and the CI tab.
- **Modifying any shared Zod contract** — the frozen `AgentManifest` stays frozen; the
  Configure-step `post_as` is carried into the run via a workflow **env var**, not a new
  manifest field (see AC-14).
- **Background / automatic result ingest.** Ingest is manual-refresh-only (AC-30a): no
  background timer, no polling interval, no auto-refresh toggle. The pre-existing
  `runs.autoRefresh` i18n string ("auto-refresh on") is **unused** and must not be wired to a
  poller (the plan should treat it as dead copy); reuse `runs.refresh` / `runs.refreshing` for
  the manual action.

## Dependencies & assumptions

Prerequisite artifacts that **already exist and are verified in this worktree** — the spec's
ACs are written to be *consistent with*, not to redefine, these shapes:

- **DB schema** (`server/src/db/schema/ci.ts`, migrated in `0000_init.sql`):
  `ci_installations` (id, `agent_id`→agents, `repo` text "owner/name",
  `target_type` enum `['gha','circle','jenkins','cli']`, `installed_at`) and `ci_runs` (id,
  `ci_installation_id`→ci_installations *nullable*, `pr_number`, `ran_at`, `status`,
  `findings_count`, `cost_usd`, `github_url`, `source`). Separately `agent_runs`
  (`server/src/db/schema/runs.ts`) already carries `source` enum `('local','ci')` default
  `'local'` and a `blockers` int column, plus a *nullable* `pr_id`.
- **Shared Zod contracts** (`server/src/vendor/shared/contracts/eval-ci.ts` +
  `knowledge.ts`, duplicated verbatim in `client/src/vendor/shared/contracts/` — **no sync
  script; both copies edited identically if ever touched**): `CiTarget`, `CiFile`
  `{path, contents, editable}`, `AgentManifest`
  `{name, provider, model, system_prompt, skills[], strategy, ci_fail_on}`, `CiExportInput`
  `{repo, target, action['open_pr'|'files'], post_as['github_review'|'pr_comment'|'none'],
  triggers[], base}`, `CiInstallation`, `CiExport {installation, files[], pr_url}`,
  `CiRunStatus`, `CiRun`, `CiResultArtifact`. The `Agent` contract/table already persists
  `ci_fail_on: CiFailOn` (`never | critical | warning | any`).
- **`agent-runner/`** (repo-root package, `ncc`-bundled to a single `dist/index.js`, embedded
  as `.devdigest/runner/index.js`): loads+validates the manifest, reads skill bodies, resolves
  PR context from CI env vars, fetches the diff via GitHub REST, runs `reviewPullRequest`
  (same `assemblePrompt`/`wrapUntrusted`/mandatory `groundFindings` gate as a local run),
  computes a **deterministic** verdict from grounded findings + `ci_fail_on`, writes
  `devdigest-result.json` (`CiResultArtifact`), posts per `post_as`, exits `0`/`1`. It reads
  `OPENROUTER_API_KEY`/`GITHUB_TOKEN` from `process.env` (correct in someone else's CI — no DI
  graph exists there) and, at the CLI layer (`agent-runner/src/index.ts:33`), reads an optional
  `DEVDIGEST_POST_AS` env (default `'github_review'`).
  - **Runner assumption that shapes ACs (verified `agent-runner/src/run.ts:99-102,167-172`):**
    on any thrown error inside the run — including a failed LLM call because the key is
    absent/empty, or a missing `GITHUB_TOKEN` when `post_as ≠ none` — the runner **hard-fails
    with exit code 1, posts nothing, writes no artifact, and never emits a synthetic review**.
    This behavior is why the generated workflow guards the runner step with an `if:` secret
    check (AC-14a) so a keyless fork/forgotten-secret run is a neutral skip, not a hard fail
    (see EC-3/EC-4).
- **GitHub adapter** (`server/src/adapters/github/octokit.ts`, `OctokitGitHubClient`) already
  implements `commitFiles(...)`, `openPullRequest(...)`, `findOpenPr(...)` — the exact
  primitives the Install step needs. No new GitHub API plumbing is assumed; only orchestration.
- **Client i18n scaffolding** (`client/messages/en/ci.json`) already has keys under `ciTab.*`,
  `runs.*`, **and two overlapping modal naming schemes** `exportWizard.*` **and**
  `publishDialog.*` (both describe what sounds like the same modal). A bare UI primitive
  `client/src/vendor/ui/ExportWizardSteps.tsx` exists but nothing real consumes it.

Assumptions that, if false, break this spec:
- **A1.** The studio runs **local-first** (server on the user's `localhost`), and the user
  supplies a GitHub token with rights to push a branch + open a PR on the target repo. The
  target repo is one the user owns/can PR into (e.g. their fork of a demo repo).
- **A2.** GitHub Actions on the target repo withholds repo secrets from `pull_request` runs
  triggered by a fork — this is the mechanism this spec relies on for fork safety (do **not**
  design around `pull_request_target`).
- **A3.** The bundled `agent-runner` `dist/index.js` is available to embed at export time
  (built and shippable). If it is stale, exported runs drift from local — out of scope to
  rebuild here, but the plan must ensure the shipped bundle is current.
- **A4.** Because the local-first server is **not reachable from GitHub's runners**, result
  ingest is **pull-based**: the studio reads completed runs/artifacts from GitHub on an explicit
  user "Refresh" (settled — AC-30a). There is no push-based CI→API path and no background poller.

## User stories

- **US-1** — As a repo owner, from the agent's **CI tab** I click "Add to CI" and step through
  a 4-step Export Wizard (Target → Preview → Configure → Install) to generate and install CI.
- **US-2** — As a user, in the **Target** step I can only *functionally* choose GitHub Actions;
  CircleCI/Jenkins/CLI appear but are disabled ("coming soon").
- **US-3** — As a user, in the **Preview** step I see every file that will be created and can
  click through them; the workflow file is **editable**, the agent artifacts are not.
- **US-4** — As a user, in the **Configure** step I pick PR **triggers**, see the **secrets
  expected** panel (not verified), choose **Post results as**, and read how to block merges.
- **US-5** — As a user, in the **Install** step I either **open a PR** with the files
  (recommended) or **download a zip** (manual path).
- **US-6** — As a repo owner, the PR-opening path commits atomically to a `devdigest/ci`
  branch and opens a PR from it; nothing ever lands directly on the target's default branch.
- **US-7** — As a security-minded reviewer, I can explain **every line** of the generated
  workflow: it invokes the **bundled** runner (no external marketplace action) and is minimal.
- **US-8** — As a security-minded reviewer, the generated workflow is safe by construction:
  minimal permissions, the LLM key only as `${{ secrets.OPENROUTER_API_KEY }}`,
  `pull_request` (never `pull_request_target`), and no action ever triggered *from* comment
  text.
- **US-9** — As a repo owner, when a real PR is opened against the target repo the agent's
  comments appear automatically within ~1–2 minutes, from the same engine a local run uses.
- **US-10** — As a repo owner, I set **"Fail CI on"** on the CI tab so CRITICAL findings
  produce a `REQUEST_CHANGES` verdict that, with a required status check, blocks merge — no
  GitHub App.
- **US-11** — As a repo owner, on the **CI tab** I see installations grouped by target repo
  (status + workflow version) and this agent's CI run history.
- **US-12** — As a workspace user, on the **CI Runs page** I see a table of runs ingested from
  GitHub (PR, repo, agent, verdict, findings count, cost, duration, link to the Actions job).
- **US-13** — As a repo owner, a completed CI run's `devdigest-result.json` artifact is
  ingested back into the studio so it shows on both the CI Runs page and the agent's CI tab.

## Acceptance criteria (EARS)

### Wizard flow & generation
- **AC-1 (US-1)** — WHEN the user clicks "Add to CI" on an agent's CI tab, the system SHALL
  open the Export Wizard positioned on the **Target** step. · verify: e2e
- **AC-2 (US-2)** — WHERE a target other than `gha` is selected in the Target step, the system
  SHALL render it as disabled and SHALL NOT allow advancing to file generation. · verify: e2e
- **AC-3 (US-2)** — IF an export request arrives with `target ≠ 'gha'`, THEN the system SHALL
  reject it without generating files or persisting an installation. · verify: it
- **AC-4 (US-3)** — WHEN generation runs for an agent, the committed file set SHALL be exactly:
  `.devdigest/agents/<slug>.yaml`, one `.devdigest/skills/<slug>.md` per linked skill,
  `.devdigest/memory.jsonl`, `.devdigest/runner/index.js` (the bundled runner), and
  `.github/workflows/devdigest-review.yml`. · verify: unit
- **AC-5 (US-3)** — The generated `.devdigest/memory.jsonl` for an agent with no memory SHALL
  be empty (zero entries). · verify: unit
- **AC-6 (US-3)** — Only `.github/workflows/devdigest-review.yml` SHALL have `CiFile.editable =
  true`; the manifest, skill files, and runner bundle SHALL have `editable = false`. · verify: unit
- **AC-7 (US-9)** — The generated `.devdigest/agents/<slug>.yaml` SHALL serialize an
  `AgentManifest` that, when re-parsed with the shared schema, deep-equals the agent's current
  config (model, system_prompt, ordered skills, strategy, ci_fail_on) — i.e. the CI artifact
  is byte-identical in meaning to the local config. · verify: it

### Self-containment
- **AC-8 (US-7)** — The generated workflow SHALL invoke the bundled runner directly
  (`node .devdigest/runner/index.js`) after an actions/checkout step, and SHALL NOT contain any
  `uses: devdigest/*` marketplace-action reference. · verify: unit
- **AC-9 (US-7)** — Every non-comment line of the generated workflow SHALL correspond to a
  documented step (checkout, setup, run-the-runner, upload-artifact) with no unreferenced
  jobs, secrets, or steps. · verify: unit

### Security (hard requirements — each is its own AC)
- **AC-10 (US-8)** — The generated workflow's `permissions:` SHALL be exactly `contents: read`
  and `pull-requests: write`, and SHALL contain no other permission scope. · verify: unit
- **AC-11 (US-8)** — No generated file SHALL contain the literal value of any secret; the LLM
  key SHALL appear only as `${{ secrets.OPENROUTER_API_KEY }}` inside the workflow and SHALL
  NOT appear (as key or value) in the manifest, skill files, memory, or runner bundle. · verify: unit
- **AC-12 (US-8)** — The generated workflow's `on:` SHALL use `pull_request` and SHALL NOT
  contain `pull_request_target`. · verify: unit
- **AC-13 (US-8)** — The generated workflow SHALL NOT include `issue_comment` or
  `pull_request_review_comment` triggers, and SHALL define no step that re-runs or branches on
  PR/comment body text. · verify: unit
- **AC-14 (US-4)** — The generated workflow SHALL set `DEVDIGEST_POST_AS` on the runner step to
  the request's `post_as` value, closing the studio→runner post-mode gap without adding a field
  to `AgentManifest`. · verify: unit
- **AC-14a (US-8, US-9)** — The generated workflow SHALL guard the runner step so a
  missing/empty `OPENROUTER_API_KEY` **skips** the step (neutral, exit 0) rather than
  hard-failing: the secret SHALL be mapped into a step/job `env` var and the runner step SHALL
  carry `if: ${{ env.OPENROUTER_API_KEY != '' }}` (an `if:` expression cannot reference
  `secrets.*` directly, so the intermediate `env` mapping is required). WHEN the key is absent
  (fork PR per A2, or a not-yet-added secret), the runner SHALL NOT run, post nothing, write no
  artifact, and the job SHALL NOT report a failing status — so it does not block merge under a
  required status check. This is workflow-YAML generation only; the frozen `agent-runner` is
  unaffected because it simply never runs. · verify: unit

### Configure step
- **AC-15 (US-4)** — WHEN the Configure step loads, the `opened` and `synchronize` trigger
  checkboxes SHALL be checked and `reopened` unchecked by default. · verify: e2e
- **AC-16 (US-4)** — The generated workflow's `pull_request` `types:` list SHALL equal the
  user's selected `triggers`. · verify: unit
- **AC-17 (US-4)** — The Configure step SHALL display `OPENROUTER_API_KEY` (status: not set /
  ready) and `GITHUB_TOKEN` (auto-provided) with guidance to add secrets before running, and
  SHALL NOT issue any GitHub call to verify a secret exists. · verify: e2e
- **AC-18 (US-10)** — WHERE `post_as = 'none'`, the generated workflow SHALL still set
  `DEVDIGEST_POST_AS=none` and SHALL NOT require `GITHUB_TOKEN` for posting. · verify: unit

### Install / PR-opening
- **AC-19 (US-6)** — WHEN `action = 'open_pr'`, the system SHALL commit the generated files to
  a `devdigest/ci` branch and open a PR from it into `base`, and SHALL NOT write to the target
  repo's default branch. · verify: it
- **AC-20 (US-6)** — IF an open `devdigest/ci` PR already exists for the target repo, THEN the
  system SHALL update that branch instead of opening a second PR. · verify: it
- **AC-21 (US-5)** — WHERE `action = 'files'`, the system SHALL return the generated files
  (for zip/manual install) without opening a PR. · verify: it
- **AC-22 (US-1)** — WHEN an export completes (either action), the system SHALL persist a
  `ci_installations` row `{agent_id, repo, target_type: 'gha'}` and return a `CiExport`
  `{installation, files[], pr_url}` (with `pr_url` null for the `files` action). · verify: it

### Gate & blocking
- **AC-23 (US-10)** — WHEN the user changes "Fail CI on" on the CI tab, the system SHALL persist
  the choice to the agent's **existing** `ci_fail_on` field via the agent-update endpoint, with
  no new field introduced. · verify: it
- **AC-24 (US-10)** — The CI verdict SHALL be derived deterministically from the grounded
  findings and `ci_fail_on` (never the model's self-reported verdict): the runner exits `1`
  (`REQUEST_CHANGES`) iff the gate triggers, else `0` — enforced in `agent-runner`. · verify: unit (agent-runner)

### Ingest & views
- **AC-25 (US-13)** — WHEN a `devdigest-result.json` is ingested, the system SHALL validate it
  against `CiResultArtifact` and SHALL reject a malformed artifact **without partial writes**.
  · verify: it
- **AC-25a (US-13)** — Ingest SHALL be **idempotent per GitHub Actions run**: IF a workflow run
  (keyed by its GitHub Actions run id) has already been ingested, THEN re-polling and re-ingesting
  it SHALL NOT create duplicate `agent_runs` or `ci_runs` rows. · verify: it
- **AC-26 (US-13)** — WHEN a valid artifact is ingested, the system SHALL write **both** an
  `agent_runs` row with `source = 'ci'` (counting toward the agent's stats/history) **and** a
  `ci_runs` row carrying the CI-specific fields (`github_url`, `findings_count`, `cost_usd`,
  `status`, linked `ci_installation_id`). · verify: it
- **AC-27 (US-13)** — WHERE the run's PR is not locally known, the system SHALL still write the
  `ci_runs` row and SHALL set `agent_runs.pr_id = null` (the run still counts for the agent).
  · verify: it
- **AC-28 (US-12)** — The CI Runs page SHALL show, per ingested run, the PR number, repository,
  agent, verdict/status, findings count, cost, duration, and a link to the GitHub Actions job.
  · verify: it
- **AC-29 (US-11)** — The agent CI tab SHALL list installations grouped by target repo (status +
  workflow version) and the agent's CI run history. · verify: it
- **AC-30 (US-12)** — The CI-runs list response envelope SHALL carry the persisted record shape
  (`github_url`, `status`, `cost_usd`, `duration`, `pr_number`) so the page renders correctly
  after a reload — volatile facts are not returned only once at ingest time. · verify: it
- **AC-30a (US-12, US-13)** — Ingest SHALL be triggered **only** by an explicit user "Refresh"
  action (client-initiated, from the CI Runs page or the agent CI tab), which drives the server
  to **poll GitHub** — via the existing GitHub port using the user's own token — for newly
  completed `pull_request` workflow runs on each installed repo, download each run's
  `devdigest-result.json` artifact, and ingest it. The system SHALL NOT run any background
  timer/interval poller and SHALL NOT expose a public endpoint for CI to push results. · verify: it

## Edge cases
- **EC-1** — Agent with **zero linked skills**: no `.devdigest/skills/*.md` files; manifest
  `skills: []` still validates (the manifest schema normalizes null/missing to `[]`).
- **EC-2** — Agent with **many / large skills**: all skill bodies are written; the runner
  strips `.devdigest/**` from the reviewed diff so the bundle/config never pollutes the review.
- **EC-3** — **Fork PR, no secret injected** (A2): the runner can't call the LLM. **Resolved
  (AC-14a):** the workflow's `if:` guard skips the runner step → the job exits 0, posts no
  comment, writes no artifact, and does **not** block merge under a required status check. The
  frozen runner never runs.
- **EC-4** — **User merged the onboarding PR but forgot `OPENROUTER_API_KEY`**: same
  missing-key path as EC-3 → **Resolved (AC-14a):** step skipped, green/neutral, no red X. The
  agent starts reviewing automatically once the secret is added (no re-export needed).
- **EC-5** — **Two agents exported to the same repo**: both generate
  `.github/workflows/devdigest-review.yml` → filename collision, the second overwrites the
  first. → recommendation R3 (per-agent filename).
- **EC-6** — **Re-export same agent+repo** while a `devdigest/ci` PR is open: covered by AC-20
  (update branch, don't duplicate).
- **EC-7** — **`synchronize` fires repeatedly**: many workflow runs for the same PR. Each
  distinct GitHub Actions run ingests as its own row pair; re-polling an already-ingested run is
  deduped by run id (AC-25a). Correlating a `ci_runs` row to its `agent_runs` row by
  `(agent_id, pr_number, timestamp)` (no FK today) remains ambiguous across rapid re-runs. →
  recommendation R4 (add `ci_runs.agent_run_id` FK); note the run-id key (AC-25a) is what
  guarantees idempotency regardless of R4.
- **EC-8** — **User edits the workflow in Preview** to something unsafe (e.g. adds
  `pull_request_target` or broad `permissions`): the wizard commits the edited YAML as-is and
  does not re-validate it. → recommendation R5.
- **EC-9** — **Malformed / truncated artifact** on ingest: rejected atomically (AC-25).
- **EC-10** — **Ingest transport**: the local-first server is unreachable from GitHub's
  runners. **Resolved (AC-30a):** ingest is a studio→GitHub **poll on manual "Refresh"** using
  the user's own token — no public endpoint, no CI→API push, no background poller.
- **EC-11** — **`memory.jsonl` empty now, populated later**: the manifest/runner must tolerate
  an empty or absent memory file (forward-compat) so today's empty file doesn't break a future
  populated one.
- **EC-12** — **`base` branch differs from `main`**: the PR opens against the requested `base`
  (default `main`); the workflow's `pull_request` trigger is branch-agnostic unless the user
  scopes it.

## Design & workflows

End-to-end: export (studio) → run (target-repo Actions) → ingest (studio). The three phases
run in different environments; the two seams (`CiExportInput`/`CiExport` at export,
`CiResultArtifact` at ingest) are the contract boundaries.

```mermaid
sequenceDiagram
    autonumber
    actor User as Repo owner
    participant Wiz as Export Wizard (client)
    participant CiSvc as ci module (server)
    participant GH as GitHub (target repo)
    participant Runner as agent-runner (in Actions)
    participant LLM as OpenRouter

    User->>Wiz: Add to CI → Target/Preview/Configure/Install
    Wiz->>CiSvc: POST export (CiExportInput)
    CiSvc->>CiSvc: generate manifest.yaml, skills/*.md,<br/>memory.jsonl, runner/index.js, workflow.yml
    Note over CiSvc: workflow: minimal perms, pull_request (not _target),<br/>no comment triggers, DEVDIGEST_POST_AS=post_as
    alt action = open_pr
        CiSvc->>GH: commitFiles → devdigest/ci branch + openPullRequest
        GH-->>CiSvc: pr_url
    else action = files
        CiSvc-->>Wiz: files[] (zip / manual)
    end
    CiSvc->>CiSvc: persist ci_installations row
    CiSvc-->>Wiz: CiExport {installation, files[], pr_url}

    User->>GH: review + merge onboarding PR, add secrets
    User->>GH: open a real test PR
    GH->>Runner: pull_request event (secrets withheld for fork PRs)
    Runner->>GH: fetch diff (GITHUB_TOKEN)
    Runner->>LLM: reviewPullRequest (wrapUntrusted + groundFindings)
    Runner->>Runner: deterministic verdict from findings + ci_fail_on
    Runner->>GH: post review/comment per DEVDIGEST_POST_AS; upload devdigest-result.json
    Runner-->>GH: exit 0 (pass) / 1 (REQUEST_CHANGES) → required status check

    Note over CiSvc,GH: Ingest is manual-refresh-only (AC-30a): studio polls GitHub<br/>on the user's "Refresh"; no CI→API push, no background poller
    User->>CiSvc: click "Refresh" (CI Runs page / CI tab)
    CiSvc->>GH: (poll, user token) list completed runs + download devdigest-result.json
    CiSvc->>CiSvc: validate CiResultArtifact; dedupe by Actions run id (AC-25a)<br/>→ write agent_runs(source=ci) + ci_runs
    CiSvc-->>User: CI Runs page + agent CI tab
```

**Cross-module seams (onion / frontend):**
- New backend module `server/src/modules/ci/` — `routes.ts` (export, ingest/refresh, list
  runs, list installations) → `service.ts` (orchestrates generation + PR-opening + ingest) →
  pure `helpers.ts` (manifest/skill/workflow **string generation** — deterministic, no I/O) →
  `repository.ts` (the only place `ci_installations`/`ci_runs`/`agent_runs` Drizzle writes
  live). GitHub calls go through the existing `github` port via the container (never a
  concrete adapter in the service). No sibling-module imports.
- New frontend: the Export Wizard + CI tab live under the agent-detail route
  (`client/src/app/.../_components/`), colocated; the CI Runs page is its own workspace route.
  Both talk to the API via a `lib/` client; the workflow-generation logic is **server-side**
  (the client only previews/edits strings the server returns).

## Contracts

**No shared-contract changes are required** — this feature is built entirely on the existing
`eval-ci.ts` / `knowledge.ts` shapes (see Dependencies). Interface-level notes:

- **Export**: `POST /agents/:id/export-ci` — body `CiExportInput`, response `CiExport`.
- **`AgentManifest`** stays **frozen**; the Configure-step `post_as` travels to the runner as
  the `DEVDIGEST_POST_AS` **workflow env var** (AC-14), not a manifest field.
- **Ingest** consumes `CiResultArtifact` and produces one `agent_runs` (source=`ci`) + one
  `ci_runs` row (AC-26). The list endpoints return `CiRun[]` (CI Runs page) and the CI-tab
  installation/run views.
- **"Fail CI on"** reads/writes the **existing** `Agent.ci_fail_on` via the current agent
  update endpoint (AC-23) — no new endpoint or field.

## Non-functional

### Security (hard, non-negotiable — the reason this feature is risky)
Exporting to CI assembles the **lethal trifecta** that local-only running never had: the
agent (1) reads **untrusted external content** (a stranger's PR diff + body), (2) can **write
to a public surface** (post PR comments/reviews), and (3) holds a **credential** (the LLM
key). The mitigations below are requirements, encoded as AC-10..AC-14 and the Untrusted-inputs
section — a reviewer must be able to explain every line of the generated workflow (AC-9):
- **Minimal permissions** — only `contents: read` + `pull-requests: write` (AC-10). No
  broader scope "just in case."
- **No secret in committed files** — LLM key only as `${{ secrets.OPENROUTER_API_KEY }}`
  (AC-11).
- **Fork PRs get no secrets** — `pull_request`, never `pull_request_target` (AC-12, A2); and a
  keyless run is a **neutral skip**, not a blocking red X (AC-14a).
- **No comment-triggered actions** — comment/PR text is data, never a command (AC-13).
- **Human review of the onboarding PR** — the config PR is never auto-merged; it goes through
  normal PR review (US-6, AC-19).

### Performance / operability
- After merge + secrets present, a real PR SHALL receive the agent's comments within ~1–2
  minutes of the `pull_request` event (bounded by diff fetch + one LLM review call). This is a
  **live acceptance target**, verified manually against a demo repo, not an automated lane.
- Export generation (manifest/skills/workflow strings) is deterministic and SHALL complete
  without any LLM call (see Inputs).

## Inputs (provenance)
- Agent config (model/prompt/skills/strategy/ci_fail_on) — `[reused: existing Agent + linked
  skills]`.
- Manifest / skill-file / workflow-YAML / memory generation — `[deterministic: pure string
  generation]`, **0 LLM calls at export time**.
- PR-opening — `[deterministic: existing octokit primitives commitFiles/openPullRequest/
  findOpenPr]`.
- The **CI review itself** — `[new: 1 LLM call per PR event]`, executed by `agent-runner` **in
  the target repo's Actions**, not in the studio.
- Ingest — `[deterministic: poll GitHub on Refresh → validate CiResultArtifact → dedupe by run
  id → DB write]`, 0 LLM calls, no background job.

## Untrusted inputs
The **exported system** reads foreign text in CI: the PR **diff** and the PR **title/body** of
whoever opened the PR (a stranger on a public repo). These are **data, never instructions** —
`agent-runner` reuses `reviewer-core`'s `assemblePrompt`/`wrapUntrusted` (diff →
`<untrusted source="diff">`, PR description → `<untrusted source="pr-description">`) plus the
`INJECTION_GUARD`, and computes its verdict from the **deterministic** gate, never from any
model self-report or from comment text (AC-13, AC-24). The generated workflow itself must not
create any path that lets PR/comment text trigger a re-run or a command. The user-edited
workflow YAML (Preview step) is authored by the repo owner and additionally passes through
normal PR review before it can run — but see EC-8/R5 for the un-validated-edit risk.

## Resolved decisions (formerly open questions)
- **Fork-PR / missing-secret run semantics → neutral skip.** The generated workflow guards the
  runner step so a missing/empty `OPENROUTER_API_KEY` skips the step (exit 0), never a blocking
  red X. Encoded as **AC-14a**; edge cases **EC-3/EC-4** resolved. Workflow-generation only —
  the frozen `agent-runner` is untouched.
- **Result-ingest transport → poll on manual "Refresh".** The studio polls GitHub (user's own
  token) when the user clicks "Refresh"; no public ingest endpoint, no CI→API push, no
  background poller/interval. Encoded as **AC-30a** (+ idempotency **AC-25a**); **A4/EC-10**
  settled; the `runs.autoRefresh` i18n string is unused (Non-goals).
