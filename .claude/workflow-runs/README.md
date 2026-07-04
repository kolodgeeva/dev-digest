# workflow-runs — multi-agent run retrospectives

Per-run retrospective files written by the [`workflow-retro`](../skills/workflow-retro/SKILL.md)
skill, one per multi-agent workflow run (typically after `/sdd`).

- **Filename:** `<YYYY-MM-DD>-<workflow>-<slug>.md` (e.g. `2026-07-02-sdd-project-context-folder.md`).
- **Append-only across runs:** each run is its own file; past retros are never rewritten. A
  later run's `## Trend vs previous runs` section references the prior file.
- **What's inside:** agent timeline (order, mode, tokens, tool-calls, duration), totals, what was
  hard/easy, duplication & gaps, a spawn-economy audit, rework/iteration cost, trend vs the last
  run, and proposed (not applied) tuning for the agents/orchestration.
- **Zero LLM calls:** reconstructed from the session context + read-only `git`/filesystem.

Run `/workflow-retro` right after a workflow to add a file here.
