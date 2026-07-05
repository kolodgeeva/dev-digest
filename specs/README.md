# specs — feature specifications (SDD)

This top-level folder holds **feature specifications** for Spec-Driven Development: the
requirements document written **before** any implementation plan or code. A spec says
**what** must be true and **why**; it never contains implementation detail (that lives in
`.claude/plans/`) or code.

## What goes here

- **General / cross-cutting specs** — anything not owned by a single package.
- **Multi-module features** — features that touch more than one module (e.g. a flow that
  spans `repo-intel` → `reviews` → the client). This central folder is their home so the
  cross-module contract lives in one place instead of being split across packages.
- Single-module specs may optionally be nested under `specs/<module>/`.

Package-local `specs/` scaffolds (`server/specs/`, `client/specs/`, `reviewer-core/specs/`)
and the browser-flow `e2e/specs/` are **separate** and are not feature specs in this sense.

## Naming & numbering

- Filename: `<YYYY-MM-DD>-<kebab-slug>.md` — **today's date + the feature name**
  (e.g. `2026-07-02-pr-brief-card.md`). Single-module specs may be nested under
  `specs/<module>/`.
- The in-document **Spec ID** stays `SPEC-NN`, **globally auto-incremented** across the
  whole `specs/` tree (including module subfolders) — the counter never resets per folder.
  Filename orders specs by date; `SPEC-NN` is the stable ID for cross-references/Supersedes.

## Template

Specs are written in **English**. Every spec uses this body (see
`.claude/agents/spec-creator.md` for the authoring rules and EARS guidance); the optional
sections appear only when the feature warrants them:

```markdown
# Spec: <feature>  |  Spec ID: SPEC-NN  |  Status: draft|approved|implemented
Supersedes: <link, if it replaces an older spec's decision>

## Problem & why
## Goals / Non-goals
## Dependencies & assumptions  # prerequisite specs, flags, external systems; assumptions that, if false, break the spec
## User stories             # US-1, US-2…
## Acceptance criteria (EARS)  # AC-N (US-n) — one EARS statement · verify: unit|it|e2e
## Edge cases               # EC-1, EC-2…
## Design & workflows        # optional: diagrams, workflows, service-to-service communication
## Contracts                 # optional: schemas / data / API / event shapes at the boundary
## Non-functional
## Inputs (provenance)
## Untrusted inputs
## [NEEDS CLARIFICATION: …]
```

**Traceability & verification.** Stories, criteria, and edge cases carry stable IDs
(`US-N`, `AC-N`, `EC-N`); every `AC-N` cites the story it satisfies and the test lane
(`unit` / `it` / `e2e`) it will be checked in, so coverage is traceable end-to-end.

A spec may include schemas, workflows, cross-service communication, and interface-level
contracts — but **no implementation detail** (no code, no "write this function here"). How
to build it lives in `.claude/plans/`.

## How specs are written

Specs in this folder are authored by the **`spec-creator`** agent
(`.claude/agents/spec-creator.md`). Acceptance criteria are written in **EARS** (each a
single testable `WHEN/WHILE/IF…THEN/WHERE … SHALL` statement). The agent interviews you,
analyzes the design for gaps / corner cases / cross-module seams / UX, and writes only into
this folder. Its output is consumed by `implementation-planner`, which turns an approved
spec into a plan under `.claude/plans/`.

Lifecycle: `draft → approved → implemented` (tracked in the header `Status`).
