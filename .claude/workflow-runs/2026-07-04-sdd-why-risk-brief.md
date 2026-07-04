# Workflow Retro: /sdd — why-risk-brief  |  2026-07-04
Workflow: /sdd why-risk-brief · Branch: L05 · Consumed: SPEC-02 (`specs/2026-07-04-why-risk-brief.md`) + `.claude/plans/why-risk-brief.md` · Landed: `0132213` (spec) + `69e2020` (impl)

## Run summary
- Agents launched: **6** (Slice A inline + 2 parallel implementers + architecture-reviewer + plan-verifier + 1 bug-gate fix inline). pr-self-review run twice but not spawned (INLINE, via hook).
- Subagent tokens (summed): — (session compacted; per-agent notifications not preserved)
- Session tokens (est., `/context` mid-session): **~51.6k** (after compaction; pre-compaction was ~300k+)
- Review→fix rounds: **1 arch round (0 findings, clean first pass)** + **1 bug-gate CRITICAL (path traversal) → inline fix → PASS**
- Duration: —

## Agent timeline
| # | Agent | Mode | Tokens | Tool calls | Duration | Outcome |
|---|-------|------|--------|-----------|----------|---------|
| 1 | Plan review (orchestrator) | INLINE | — | ~10 | — | Caught 3 plan gaps before /sdd |
| 2 | Slice A — contracts + schema + routes registration | INLINE | — | ~25 | — | clean |
| 3 | implementer — Slice B (server: service/grounding/schemas) | SPAWN·parallel | — | — | — | clean; bug gate later caught path traversal |
| 4 | implementer — Slice C (client: PrBriefCard + useBrief) | SPAWN·parallel | — | — | — | clean typecheck; design mismatches found post-commit |
| 5 | architecture-reviewer | SPAWN | — | — | — | 0 findings, 1 round |
| 6 | pr-self-review (bug gate) | INLINE | — | — | — | 1 CRITICAL: path traversal in grounding.ts |
| 7 | grounding.ts fix | INLINE | — | ~5 | — | isSafeRepoPath pre-pass added |
| 8 | pr-self-review (second pass) | INLINE | — | — | — | PASS |
| 9 | plan-verifier | SPAWN | — | — | — | 25/25 ACs, 16/16 tasks COVERED; 5 MISSING = Slice D tests (expected) |

## What went well / hard
- **Plan review before /sdd** — the manual plan-review session caught the GET-envelope gap (bare `RiskBrief | null` can't support AC-25 staleness or AC-20 cost on reload), the missing e2e AC-15 coverage, and the endpoint-accessor ownership hole. All three were folded into the plan BEFORE implementation. This avoided at least one arch-review iteration that would have flagged the wrong GET shape.
- **Slice A inline** — contracts + schema + route registration (~25 edits) correctly kept inline instead of spawning a cold implementer. Saved ~130k tokens vs the SPEC-01 Slice A spawn.
- **Slice B (server)** — complex surface (service, grounding, schemas, repository extensions, migration) landed clean on first pass. The plan's explicit `file:line` pointers to `pull.repo.ts`, `container.ts`, and `INSIGHTS.md` shortcuts did the work.
- **Architecture review** — clean in one round with 0 findings; the sanctioned cross-module deviation (call `container.repoIntel.getBlastRadius` directly instead of `new BlastService`) was pre-decided in the plan and the implementer followed it.
- **Bug gate value** — the path-traversal CRITICAL was real: LLM-produced `ref.file` values flowed unchecked into `readFile(join(clonePath, file))`. The pr-self-review gate caught it before commit. isSafeRepoPath pre-pass is the right fix.
- **Design mismatches (hard)** — Slice C landed typesafe and logic-correct, but had 4 layout/UX divergences from the target design (wrong icon, section title, regenerate button placement, REVIEW FOCUS inside vs outside card). These required a separate post-implementation fix pass. Same root cause as SPEC-01 Slice C.

## Duplication & gaps
- **Duplicated:** `server/INSIGHTS.md` read by both Slice B implementer and architecture-reviewer. Plan-verifier also re-read the spec. Unavoidable given cold-start agents, but the plan citations kept re-exploration minimal.
- **Missed (design):** The prior retro (#4 recommendation) called out "attach the mockup to UI slices in the plan" — this was NOT applied. Result: the client implementer produced correct logic but wrong layout (icon, button placement, section structure). Post-commit fix required 6 file edits and a new `ReviewFocusSection` component.
- **Missed (grounding safety):** The plan task for `grounding.ts` described the fail-closed behavior and dedup requirements but said nothing about path-traversal prevention for LLM-produced file paths. The implementer produced the functional logic but omitted the safety pre-pass. Only the bug gate caught it. A plan-level note ("validate `ref.file` is repo-relative before any FS probe — see OWASP A05") would have landed it correctly the first time.
- **Slice D (tests) deferred** — expected per /sdd SKILL.md (test-writer OFF). plan-verifier correctly flagged the 5 missing test tasks as the expected consequence. Pattern is now 2 runs in a row with no tests written.

## Spawn-economy audit
- Slice A INLINE — correct (mechanical: 3 file edits to two contract files + route registration).
- Slices B ∥ C SPAWN parallel — correct (substantial, non-overlapping file sets).
- pr-self-review INLINE both times — correct (it's a skill invocation via the hook mechanism, not a full subagent spawn).
- plan-verifier SPAWN — correct (it needs its own read pass over the full plan+spec+code triple).
- No wasted fan-out. Spawn count dropped from 9 (SPEC-01) to 6 effective agents — efficiency gain directly from Slice A staying inline and no Explore agents needed (the plan was fully grounded).

## Rework / iteration cost
- **Costliest avoidable loop: design mismatches.** The SPEC-01 retro identified this as rec #4 ("attach the mockup to UI slices"). It was not applied. Cost this run: a separate session turn with 6 file edits + new `ReviewFocusSection` component + `briefHelpers.ts` extraction, plus a `styles.ts` refactor (removed `metaRight`, added 4 new style objects). Estimated ~15 min + ~8k tokens in the fix pass.
- **Second costliest: path traversal fix** — inline fix was fast (~5 edits), but required a re-run of pr-self-review. If the plan task had included the traversal guard note, this would have landed correct the first time (estimated saving: ~3 min + re-review cycle).

## Trend vs previous run
- vs `2026-07-04-sdd-project-context-folder.md`: agents 9→6 (−3), subagent tokens —/1.06M (compacted session; cannot compare), arch rounds 1→1 (same), post-implementation runtime bugs 4→0 (improved), design mismatches 1 redesign pass→1 fix pass (same class of problem).
- **Prior rec #4 applied? NO** — "Attach the mockup to UI slices in the plan." Design mismatches recurred. This is now the second consecutive run with this failure mode.
- **Prior rec #1 applied? Partial** — "runtime smoke gate for UI slices." No e2e boot added, but zero logic/runtime bugs this run (design-only mismatches). The recommendation remains valid for logic bugs; this run didn't trigger it.
- **Prior rec #5 (spec-creator SPEC-NN hardening)** — not tested this run (spec was authored manually in a separate session).

## Recommendations (proposed, not applied)
1. **Plan → UI slices: embed the design screenshot path or Figma link in the slice brief.** Two consecutive runs hit design mismatches after a correct-logic client implementer. The implementer doesn't know what the design looks like unless told. Add a `Design: <path-or-link>` field to the Slice C block in the plan template (implementation-planner should ask for it). *Expected saving:* the entire post-commit design-fix pass (~8k tokens + session time).
2. **Plan → grounding/security tasks: add an explicit OWASP A05 note for any module that joins LLM-produced paths with FS operations.** The plan described grounding semantics but not the path-traversal guard. The bug gate caught it, but a plan note would land it correctly on first pass. *Expected saving:* the bug-gate iteration + re-review cycle.
3. **Enable test-writer after /sdd** — this is now 2 consecutive runs with Slice D tests unwritten. If tests remain perpetually deferred, the AC coverage for `grounding.ts` path-safety and `PrBriefCard` skeleton/empty states is never automatically enforced. Either enable test-writer as the default in `/sdd` or explicitly accept untested coverage. *Expected saving:* future regression risk from unexercised code paths.
4. **Track design-mismatch recurrence explicitly in plan-verifier.** plan-verifier currently checks code → spec AC traceability but has no lens on design fidelity. Consider adding a "UI: design reference consulted?" check to the plan-verifier prompt so it flags when a UI slice has no attached design artifact. *Expected saving:* catches the missing-mockup earlier (at verify time, not post-commit).
