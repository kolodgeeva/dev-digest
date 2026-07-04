# Workflow Retro: /sdd — project-context-folder  |  2026-07-04
Workflow: /sdd project-context-folder · Branch: L05 · Consumed: SPEC-01 (`specs/2026-07-02-project-context-folder.md`) + `.claude/plans/project-context-folder.md` · Landed: `8c4becd`

## Run summary
- Agents launched: **9** (2 Explore + spec-creator + implementation-planner + 3 implementers + architecture-reviewer + plan-verifier). Bug gate (`/code-review`) done **inline**, not spawned.
- Subagent tokens (summed): **~1.06M** · Session/orchestrator tokens (est., last `/context` ~239k + subsequent inline work → run `/context` for exact): **~300k+** · Cost: —
- Review→fix rounds: **1 arch round (0 findings)** + **1 bug-gate finding fixed** · Duration: ~59 min of subagent compute (B∥C overlapped → wall-clock less)

## Agent timeline
| # | Agent | Mode | Tokens | Tool calls | Duration | Outcome |
|---|-------|------|--------|-----------|----------|---------|
| 1 | Explore (agent defs) | SPAWN·parallel | 26,259 | 8 | 66s | clean (spec-creator build) |
| 2 | Explore (modules/specs) | SPAWN·parallel | 33,108 | 16 | 84s | clean (spec-creator build) |
| 3 | spec-creator | SPAWN | 78,987 | 16 | 270s | clean output, but **hallucinated SPEC-64** (fixed → SPEC-01) |
| 4 | implementation-planner | SPAWN | 101,517 | 29 | 337s | clean, 0 uncovered ACs |
| 5 | implementer — Slice A (contracts) | SPAWN | 135,923 | 42 | 285s | clean; also fixed pre-existing client `knowledge.ts` drift |
| 6 | implementer — Slice C (client) | SPAWN·parallel | 226,749 | 140 | 983s | landed green, but **most post-hoc runtime bugs** (see gaps) |
| 7 | implementer — Slice B (server) | SPAWN·parallel | 265,529 | 129 | 1128s | clean one-shot (typecheck+lint+unit+IT green) |
| 8 | architecture-reviewer | SPAWN | 90,832 | 20 | 163s | 0 findings, one round |
| 9 | plan-verifier | SPAWN | 101,005 | 53 | 245s | 17/17 tasks, 19/19 ACs COVERED |

## What went well / hard
- **Slice B (server)** — hardest surface (new module + migration + run-executor wiring) yet the cleanest: green on first pass, zero post-hoc bugs. Grounding the plan with `file:line` reuse pointers paid off.
- **implementation-planner** — excellent: verified the real seams (found `run-executor` hard-codes `specs_read: []`), reused `container.tokenizer`/`readClone`, full AC→task map. High leverage.
- **Slice C (client)** — heaviest (226k tok / 140 calls / 983s) AND lowest first-pass quality: shipped 4+ runtime bugs green (see gaps). Big UI surface (page + 2 tabs + trace + hooks + i18n) in one slice.
- **spec-creator** — good spec, but **guessed** the `SPEC-NN` instead of running the scan → SPEC-64. Hardened afterwards (§5 now forces the Bash command).

## Duplication & gaps
- **Duplicated:** Slices B & C and the reviewers each re-read shared references (`run-executor.ts`, `container.ts`, repo-intel `service.ts`, package `INSIGHTS.md`). The plan's cited `file:line` patterns mitigated most re-exploration.
- **Missed (the big one):** **typecheck + unit + arch-review + plan-verify ALL passed green, yet the feature had 4+ runtime-only bugs** the user hit by running the app: `MISSING_MESSAGE shell.nav.project-context` (nav crash on every route), agent `VALID_TABS` clamp (Context tab dead), skill `VALID_TABS` clamp, and the preview `{path,content}`-vs-`string` shape mismatch (this one code-review DID catch). None are type- or unit-visible.
- **Missed (semantics):** Slice B implemented **root-level** discovery though AC-1's glob is `**/{specs,docs,insights}/**/*.md` (**any depth**); plan-verifier marked AC-1 COVERED on presence, not glob semantics.
- **Missed (design fidelity):** Slice C built a flat list + modal; the mockup was a two-pane master-detail with inline preview → needed a full redesign pass.

## Spawn-economy audit
- All 3 slices `[SPAWN]` — correct (each substantial). No wasted fan-out; B∥C parallel was safe (non-overlapping files).
- Bug gate run **inline** (didn't spawn 8 `/code-review` finder agents) — good token economy given the session length.
- Minor: Slice C (983s) was a candidate to split (page / editors / trace), but they share client i18n + hooks → one slice avoided collisions. Acceptable trade.

## Rework / iteration cost
- **Costliest avoidable loop: the discovery-scope thrash.** Sequence: implemented root-level → I over-corrected to **all-`.md`** (contract `'other'`, whole-repo walk, badge, i18n, spec amendment) → user: "too many" → **full revert** to specs/docs/insights → then "but any depth". ~2 full edit+typecheck cycles on the same 6 files. The spec already said any-depth (AC-1) — landing it directly would have skipped both detours.
- The 4 runtime UI bugs were individually cheap (one diagnose+fix each) but recurred as a **class** (nav/tab/i18n wiring).

## Trend vs previous runs
- First retro under `/workflow-retro` — no prior run to compare. (Baseline for next time: ~9 agents, ~1.06M subagent tokens, 1 arch round.)

## Recommendations (proposed, not applied)
1. **/sdd → add a runtime smoke gate for UI slices.** typecheck+unit+arch+verify all passed while 4+ runtime bugs shipped. After client implementers, boot the app (or a minimal e2e) — or at minimum have the client implementer run the nav/tab checklist. *Expected saving:* the whole post-commit bug-fix tail the user drove.
2. **implementer (client): surface the `client/INSIGHTS.md` 2026-07-04 nav/tab checklist as a pre-flight** when a slice adds a nav item or an editor tab (nav.ts + `activeKeyFor` + `shell.nav.*` i18n + `VALID_TABS`). *Saving:* eliminates the recurring runtime-wiring class.
3. **plan/plan-verifier: verify AC *semantics*, not just presence.** The plan should quote the exact glob (`**/{...}/**/*.md`) in the task, and plan-verifier should check depth behavior — this would have caught root-level-only discovery. *Saving:* the any-depth fix round.
4. **Attach the mockup to UI slices in the plan** (or state "layout TBD"). The spec described behavior, not layout, so the implementer diverged → full redesign. *Saving:* the master-detail redesign pass.
5. **spec-creator: confirm the SPEC-NN hardening holds.** It guessed SPEC-64 this run; §5 now mandates the `rg` command. Watch the next spec to confirm no recurrence.
