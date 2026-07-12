# Design reference — Eval Pipeline (SPEC-03) follow-up

Screenshots from the 2026-07-09 review of SPEC-03 (Олександр Юдаєв), covering the parts of
the Eval Pipeline feature that shipped without a UI/API match to the intended design. Saved
here so the spec update, the implementation plan, and the implementers can all see the same
target — the prior round drifted from the design because it wasn't persisted anywhere.

| File | What it shows |
|---|---|
| `01-review-feedback-backend-frontend-new.png` | Reviewer note: missing `PUT /agents/:id/eval-cases/:caseId` (needed for case editing); intro to the two missing pages below |
| `02-review-feedback-evalcasemodal.png` | Reviewer note: `client/src/app/eval/[agentId]/page.tsx` (agent detail: run history, metric trend, compare) and the missing `EvalCaseModal` component (pre-filled from a finding; Run case / Save / Cancel) |
| `03-review-feedback-evalstab-skilleditor.png` | Reviewer note: `EvalsTab` needs per-case Run/Edit buttons + a "New eval case" button; `SkillEditor` needs its own `evals` tab mirroring `AgentEditor` |
| `04-current-state-findingcard-turn-into-eval-case.png` | **Current (shipped) state** — `FindingCard`'s "Turn into eval case" button calls `onCreateEvalCase()` directly, no modal |
| `05-target-eval-dashboard.png` | **Target** — `client/src/app/eval/page.tsx`, the Eval Dashboard: agents list with recall/precision/citation_accuracy + "Recent eval runs · all agents" table |
| `06-target-agent-eval-detail-page.png` | **Target** — `client/src/app/eval/[agentId]/page.tsx`: metric cards with deltas, a metric-trend line chart, a runs table with row-select checkboxes |
| `07-target-compare-runs-modal.png` | **Target** — "Compare runs · v6 → v7" modal opened from two selected rows on the detail page: per-metric deltas, cost, and a system-prompt diff (old vs new), with a "Promote v7" action |
| `08-target-agenteditor-evalstab.png` | **Target** — `AgentEditor`'s `Evals` tab: metric cards + an eval-cases list where each case has Run/Edit/Delete icon buttons and a pass/fail indicator, plus a "New eval case" button |
| `09-target-evalcasemodal.png` | **Target** — `EvalCaseModal` opened on an existing case (`stripe-key-leak`): Name field, Input tabs (Diff/Files/PR meta), Expected output editor with a "Finding skeleton" helper, last-run status, a "Run on save" toggle, and Cancel/Run case/Save actions |

Referenced from `specs/2026-07-07-eval-pipeline.md` (SPEC-03). Do not implement straight
from these — they're inputs to the spec update and then the implementation plan, per the
project's SDD flow (`spec-creator` → `implementation-planner` → `implementer`/`/sdd`).
