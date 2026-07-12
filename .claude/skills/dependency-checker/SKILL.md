---
name: dependency-checker
description: "Audits dependencies across every DevDigest package (server, client, reviewer-core, mcp-server, e2e, evals — each has its own standalone package.json + lockfile, this is NOT an npm/pnpm workspace). Produces a structured 5-section report: Scope, a Mermaid dependency diagram, an installed-size breakdown, prioritized findings (P0/P1/P2/Info), and a Summary of top action items. Findings cover: version drift of the same dependency across packages, lockfile-convention violations, oversized dependencies, vendor/shared contract divergence, internal cross-package imports that bypass a package's public entry point (via tsconfig path alias or raw relative path), and possibly-unused direct dependencies. Use this whenever the user asks to analyze/audit/map dependencies, wants a dependency diagram or size breakdown, asks 'what's making node_modules so big', asks which packages share (or duplicate) a dependency, asks about internal vs external dependencies, or wants advice on pruning/deduping packages. Trigger phrases: \"analyze dependencies\", \"dependency audit\", \"map our dependencies\", \"how big are our node_modules\", \"which packages are duplicated\", \"dependency diagram\", \"dependency report\", \"check our dependencies\". Not for vulnerability/CVE scanning — that's the `security` skill."
allowed-tools: Bash, Read, Grep, Glob, Skill
metadata:
  version: 2.0.0
---

# Dependency Checker

Maps and audits dependencies across DevDigest's packages so heavy, duplicated, drifting, or
convention-violating dependencies are visible **before** they cause bloat or breakage. This repo
is deliberately **not** a workspace — `server/`, `client/`, `reviewer-core/`, `mcp-server/`,
`e2e/`, `evals/` each carry an independent `package.json` + lockfile. Internal sharing happens two
ways, and telling them apart matters:

- **`*/vendor/shared`** — a physically vendored copy of the shared contracts (only `client` and
  `server` each hold their own copy; it must stay byte-identical to the source, per CLAUDE.md's
  do-not-touch rule).
- **tsconfig `paths` aliases** — e.g. `server/tsconfig.json` maps `@devdigest/reviewer-core` to
  `../reviewer-core/src/index.ts`. This is how one package depends on another's *source*
  directly (no `workspace:*`, no npm entry for it) — and it is exactly the kind of internal
  dependency that's invisible to `package.json`-only analysis.

That independence is exactly what lets the same npm dependency drift to different versions, or
an internal alias get bypassed, unnoticed — this skill's job is to surface both.

- For **security vulnerabilities / CVEs** in dependencies → use the `security` skill
  (`pnpm audit` territory). This skill only covers size, drift, convention, and internal coupling
  — it deliberately does not duplicate vuln scanning.
- For **diagram syntax** → this skill relies on the `mermaid-diagram` skill for the actual
  Mermaid grammar; invoke it (via the `Skill` tool) rather than reinventing diagram syntax here.

Everything here runs **offline** — no registry/bundlephobia lookups, no network calls. Sizes
come from what's actually installed on disk (`node_modules`), matching this repo's "no outbound
calls beyond GitHub + the LLM" posture (`CLAUDE.md`).

## Procedure

### Step 1 — Run the scan script

```sh
node .claude/skills/dependency-checker/scripts/scan-dependencies.mjs <repo-root>
```

This does all the deterministic, error-prone work in one pass so you don't hand-parse
`package.json`/`tsconfig.json` files, eyeball `du` output, or grep imports by hand. It
auto-discovers every top-level directory with a `package.json` (no hardcoded package list, so it
keeps working if a package is added, renamed, or removed) and, per package, reports:

- `name`, `version`, `lockfile` (which lockfile is actually present — `pnpm-lock.yaml` /
  `package-lock.json` / `yarn.lock` / `none`), whether `node_modules` is installed.
- Direct + dev dependency counts and their raw version ranges (`dependencies`, `devDependencies`).
- Total installed `node_modules` size, and the top 10 heaviest **direct** dependencies on disk
  (bytes + human-readable) — this is the on-disk footprint, not npm registry package size.
- `internalAliases` — cross-package tsconfig path aliases this package declares (parsed from its
  `tsconfig.json`, resolved to which sibling package they actually point at).
- `internalUsage` — how those aliases (and raw relative imports) are actually used in source:
  `clean` (bare alias import — the intended, public-entry-point usage), `subpathBypass` (importing
  a deep path *through* the alias instead of the bare entry — e.g. `@devdigest/x/internal/foo`),
  and `rawRelativeCrossPackage` (a file importing another package's source by a raw relative path
  like `../../server/src/...`, bypassing any declared alias entirely — the most severe case,
  since nothing in `tsconfig.json` documents that dependency exists).
- `possiblyUnusedDependencies` — direct (`dependencies`, not `devDependencies`) entries with no
  import found anywhere in that package's own source and no mention in its `package.json` scripts.
  **This is a heuristic lead, not a fact** — regex-based import scanning misses bin-only usage
  (e.g. a CLI tool invoked by a different binary name than its package name), dynamic
  `require(variable)`, and config-file-only use. Always phrase this as "confirm before removing,"
  never as "this is dead code."

Also computed once, across all packages: **duplicated versions** (any dependency name whose
version range differs between two packages) and a **vendor/shared divergence check**
(byte-for-byte diff between every pair of `*/src/vendor/shared` copies found).

Read the JSON it prints; everything below is built from it. If a package shows
`"installed": false`, note that in Scope and skip it in the size breakdown — don't guess a size.

If the data is already given to you inline (e.g. someone pastes `package.json` contents, `du`
output, or grep results directly into the prompt) instead of asking you to run the script, don't
insist on tool access — treat the inlined data as equivalent script output and reason from it the
same way: version strings → duplicated-versions check, "imports X by relative path" → the
`rawRelativeCrossPackage` case, "declared but never imported" → `possiblyUnusedDependencies`, etc.

### Step 2 — Write the Scope section

List every package the scan covered (from `packages[].dir` + `.name`), and call out any that
were skipped or partial (not installed → no size data). This is the reader's map of what "the
repo's dependencies" means here — six independent trees, not one.

### Step 3 — Build the Mermaid diagram

Invoke the `mermaid-diagram` skill for syntax help, then build a `flowchart LR` with one subgraph
per internal package. Inside each subgraph, list only that package's top 3–5 heaviest direct
dependencies (from `topDeps`) — showing every dependency makes the diagram unreadable. Then add
edges **between packages** for every entry in `internalUsage.clean` (e.g. `mcp-server` →
`server` via `@devdigest/shared`, `server` → `reviewer-core` via `@devdigest/reviewer-core`) —
these are real internal dependencies and are the most important edges in the graph, more
important than any single external package. Don't draw an edge for a dependency that isn't
actually used (an alias defined in `tsconfig.json` but never imported is dead config, not a real
edge — check `internalUsage.clean` before drawing, not just `internalAliases`).

### Step 4 — Build the size breakdown

Merge every package's `topDeps` into one list, combine entries for the same dependency name (sum
bytes, list which packages carry it), sort descending, and keep the top ~15. This answers "what's
actually making `node_modules` big" in terms of **installed footprint** — registry package size
was intentionally out of scope (offline only, no network calls).

### Step 5 — Turn the JSON into prioritized findings

Map the script's output to findings using four tiers, most severe first — **P0, P1, P2, Info**
(use these exact labels; every finding must carry one):

| Tier | Meaning | Trigger from the JSON |
|---|---|---|
| **P0** | Violates a repo-stated invariant, or an undocumented internal coupling | `vendorShared.results[].diffContent` non-empty (client/server vendor/shared copies diverged — CLAUDE.md: "edit at the source, not the copies"); any `internalUsage.rawRelativeCrossPackage` entry in **non-test** source (a file reaches into another package's `src/` by raw relative path, with no alias documenting the dependency at all) |
| **P1** | Real drift/cost worth a deliberate decision | A package's `lockfile` isn't `pnpm-lock.yaml` (repo convention per `CLAUDE.md` is pnpm ≥10); a `duplicatedVersions` entry where the **major** version differs across packages; any `internalUsage.subpathBypass` entry (imports past the declared public entry point); a `possiblyUnusedDependencies` entry (framed as "confirm before removing," never as done); a single dependency dominating a package's `node_modules` (rule of thumb: >15% of that package's total, or >20MB absolute); a `rawRelativeCrossPackage` entry that's confined to **test files** (`*.test.ts`, `test/**`) — real coupling, but a much more common and lower-risk pattern than production code doing it |
| **P2** | Worth aligning eventually, low urgency | `duplicatedVersions` entries that differ only in minor/patch (e.g. `^5.7.2` vs `^5.6.0`) — harmless today but worth aligning next time either is bumped |
| **Info** | Observation, no action needed | General footprint notes (e.g. a framework dependency expectedly dominating its package); a reminder that vulnerability scanning is a separate concern (`security` skill / `pnpm audit`) |

Don't invent findings the data doesn't support — if a category comes back empty, say so plainly
(under its tier or omitted) rather than padding the report. Every finding needs a concrete
`file`/package/dependency reference (never "some packages") and a one-line suggested action.

For every `duplicatedVersions` entry you report — P1 (major mismatch) or P2 (minor/patch only) —
name **every** package and its distinct version explicitly (e.g. "`zod`: `server` and
`reviewer-core` on `3.23.8`, `client` on `3.22.4`"), and say outright that this **is** version
drift. Don't just restate two of the versions and let the reader infer the third differs —
partial enumeration reads as "these match," which is the opposite of the finding.

### Step 6 — Write the Summary

Close with 3–5 concrete, actionable takeaways, ordered by priority (P0 first). This is not a
restatement of every finding — it's "if you only fix N things, fix these," each naming the
specific package/file/dependency involved.

## Report structure

**ALWAYS** answer with this exact five-section template — never free-form prose. Keep tables
tight; if a section has nothing to report, keep the heading and write one line ("none found")
rather than dropping it.

```markdown
## Scope

Analyzed: server, client, reviewer-core, mcp-server, e2e, evals.
(Note any package skipped or partial here, e.g. "e2e: node_modules not installed, size omitted.")

## Dependency diagram

```mermaid
flowchart LR
  ...
```

## Size breakdown

| Rank | Dependency | Size | Used by |
|---|---|---|---|
| 1 | tsx | 41M | server, mcp-server, reviewer-core, evals |
| ...

## Findings & Priorities

### P0 — [finding title]
- **What**: ...
- **Why it matters**: ...
- **Action**: ...

### P1 — [finding title]
...

### P2 — [finding title]
...

### Info
...

## Summary

1. [P0] ...
2. [P1] ...
3. ...
```
