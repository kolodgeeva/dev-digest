# Spec: Project Context Folder  |  Spec ID: SPEC-01  |  Status: approved

## Problem & why

Today a repo's specifications, design docs, and postmortems are "for humans" — a reviewer
agent never reads them, so it cannot enforce a written invariant ("module `api/` must not
import `db/` directly") or judge a PR against the project's own rules. The prompt engine
already has an unused seam for this: `reviewer-core`'s `assemblePrompt` exposes a
`specs?: string[]` slot that renders a `## Project context` block (each entry wrapped as
untrusted via `wrapUntrusted`), wired since L02–L04 — but `run-executor.ts` never populates
it and hard-codes `specs_read: []` in the run trace. Nothing lets a user pick which repo
documents an agent should read.

**Project Context Folder** closes that gap with the smallest possible step: a user manually
attaches repo markdown documents to an agent and/or a skill; at run time the executor reads
those files and feeds them into the existing `## Project context` slot as untrusted text; the
run trace shows exactly which documents were injected and their token size. A spec stops being
a passive document and starts steering the reviewer — with **zero new LLM calls**. This is the
first of two features (it bridges into L06, where a dedicated agent will *check* an
implementation against a spec and block merge; here the reviewer only *reads* the spec).

## Goals / Non-goals

**Goals**
- Discover every repo markdown document under configurable root folder names (`specs`,
  `docs`, `insights`) at any depth, and list them (with paths) on a **Project Context** screen.
- Let a user **manually attach** documents to an **agent** (a "Context" tab) and to a
  **skill** (a "Project context to use" section), storing document **paths** — not text — in
  metadata, with a **significant, user-controlled order**.
- At run time, resolve the attached paths, read the files, and inject them into the existing
  `## Project context` untrusted slot; **skill attachments are inherited** by any agent that
  uses the skill, and duplicates are **deduped**.
- Show **token counts** in the editors and in the run trace (`specs_read` with per-document
  token size), so injection is visible, not guessed.
- Show a **"Used by N agents"** count per document (derived deterministically from attachment
  metadata) — display-only.
- Add **no new LLM calls** and no new model round-trips.

**Non-goals**
- **Auto-select** of which specs apply to a given PR (a "flash-selector") — explicitly future
  work. Selection is 100% manual here.
- The L06 conformance/merge-blocking agent that *verifies* an implementation against a spec.
- Editing document content from inside the attach UI (a Project Context editor may exist
  separately; authoring/round-tripping doc edits is out of scope for attachment).
- Attaching non-markdown or out-of-repo files as context.
- Embeddings / semantic ranking / chunk-level selection of documents; whole documents are
  attached and injected.
- **Chunk-index and coverage analytics** from the mockups ("Indexed: N files · M chunks", the
  "COVERAGE" ring) — deferred/display-only; they imply a separate metric and the existing chunk
  index, and are **not required** for attach → inject → trace. Only "Used by N agents" is in
  scope (Q5).

## Dependencies & assumptions

- **Prerequisite (already built):** `reviewer-core`'s `assemblePrompt` `specs` slot and
  `PromptAssembly.specs` field (L02–L04); `wrapUntrusted` + the system `INJECTION_GUARD`;
  `RunTrace.specs_read` field in `@devdigest/shared` contracts (`contracts/trace.ts`).
- **Prerequisite:** a local **repo clone** exists on disk for the workspace's repo (the same
  clone `repo-intel` reads via its `readClone(root, file)` helper). The reader and the
  run-time resolver both read from that clone.
- **Ordering precedent:** the `agent_skills.order` integer column already models user-ordered
  links; attachment ordering follows the same pattern.
- **Assumption:** documents are UTF-8 text small enough that whole-file injection is
  reasonable under a token budget (see EC-2 / NFR budget). If a repo routinely attaches
  multi-hundred-KB "docs", the budget cap governs — see AC and edge cases.
- **Decision (Q4):** root folder names are configured **per-repo**. The per-repo config maps
  folder names to one of the three **fixed** badge types — e.g.
  `{ specs: ["specs", ".devdigest/specs"], docs: ["documentation"], insights: ["postmortems"] }`
  — defaulting to `{ specs:["specs"], docs:["docs"], insights:["insights"] }`. Discovery scans
  the union of configured names; `folderType` stays the closed enum
  `'specs' | 'docs' | 'insights'` (a custom root name is mapped to its configured type).
  Changing the config re-scopes discovery only (no migration).
- **Assumption:** token counting uses a deterministic local tokenizer/estimate (no network,
  no model call).

## User stories

- **US-1 — Discover.** As a maintainer, I browse every markdown document in my repo (under
  `specs`/`docs`/`insights` at any depth) on a **Project Context** page, each shown with its
  repo-relative path, so I know what context is available.
- **US-2 — Attach to an agent.** As a maintainer, in an agent's **Context** tab I filter,
  preview, and toggle documents on/off, and reorder the attached ones, so that agent reads
  exactly the documents I choose, in the order I choose.
- **US-3 — Attach to a skill.** As a maintainer, in a skill's **Project context to use**
  section I attach documents so that **every agent using that skill inherits** them.
- **US-4 — See the cost before running.** As a maintainer, the editors show the approximate
  **token size** of the attached set, so I can keep the context within budget.
- **US-5 — Steer the review.** As a maintainer, when I run a review, the running agent's
  attached documents (its own + those inherited from its skills, deduped) are injected as
  **untrusted text** into the `## Project context` block of the prompt, so the reviewer judges
  the PR against them (e.g. catches an invariant violation and cites the spec).
- **US-6 — Verify what was injected.** As a maintainer, the run trace lists which documents
  were read (`specs_read`) and each one's token size, so I can confirm — not guess — the
  context the model saw.
- **US-7 — Dedupe.** As a maintainer, if the same document is attached both directly to an
  agent and via one of its skills, it is injected **once**, so I don't pay for or confuse the
  model with duplicates.

## Acceptance criteria (EARS)

**Discovery (reader)**
- **AC-1 (US-1)** — WHEN the Project Context page is opened for a repo, the system SHALL list
  every `.md` file whose path matches `**/{specs,docs,insights}/**/*.md` (a specs/docs/insights
  folder at ANY depth) within the repo clone, each with its repo-relative path and its
  source-folder badge (`specs`/`docs`/`insights`). · verify: it
- **AC-2 (US-1)** — WHERE a repo configures root folder names differing from the default
  (`specs`,`docs`,`insights`), the system SHALL scope discovery to exactly that repo's
  configured names and map each discovered document to its configured `folderType` (the fixed
  enum `specs`/`docs`/`insights`), and no others. · verify: unit
- **AC-3 (US-1)** — The reader SHALL exclude any candidate path that resolves outside the repo
  clone root (path traversal / symlink escape), returning only files that resolve inside the
  clone. · verify: unit
- **AC-4 (US-1)** — The reader SHALL exclude non-`.md` files and unreadable/binary entries from
  the listing. · verify: unit

**Attach — agent & skill**
- **AC-5 (US-2)** — WHEN a user toggles a document on in an agent's Context tab and saves, the
  system SHALL persist that document's **path** (not its text) in the agent's context-document
  metadata, together with its order. · verify: it
- **AC-6 (US-2)** — WHEN a user reorders attached documents in the agent Context tab and saves,
  the system SHALL persist the new order such that a later read returns the documents in that
  order. · verify: it
- **AC-7 (US-3)** — WHEN a user attaches a document to a skill and saves, the system SHALL
  persist the document path in the skill's context-document metadata. · verify: it
- **AC-8 (US-2)** — WHILE the agent Context tab is open, the system SHALL show, for each
  document, a preview of its current on-disk content on demand. · verify: unit
- **AC-9 (US-4)** — WHEN the set of attached documents in an editor changes, the system SHALL
  display the updated approximate **total token count** of that set. · verify: unit
- **AC-10 (US-2)** — The system SHALL NOT bake attached document text into the agent's or
  skill's stored system prompt or metadata; only paths are stored. · verify: it

**Run-time injection**
- **AC-11 (US-5)** — WHEN a review run starts for an agent, the system SHALL resolve the
  agent's attached document paths **plus** the paths inherited from the agent's enabled skills,
  read each file from the repo clone, and pass the contents to `assemblePrompt`'s `specs` slot
  in the resolved order. · verify: it
- **AC-12 (US-5)** — WHEN attached documents are injected, the system SHALL wrap each as an
  untrusted block (`wrapUntrusted`) inside the `## Project context` section, so the injection
  guard treats them as data, never instructions. · verify: unit
- **AC-13 (US-7)** — IF the same resolved document path appears both on the agent and via an
  inherited skill (or via two skills), THEN the system SHALL inject it exactly once, keeping
  its first (earliest-ordered) occurrence. · verify: unit
- **AC-14 (US-5)** — IF an agent has no attached documents and none inherited, THEN the system
  SHALL omit the `## Project context` section entirely, producing a prompt identical in shape
  to the pre-feature baseline. · verify: unit
- **AC-15 (US-5)** — IF a document's total token size would push the injected context set past
  the configured context token budget, THEN the system SHALL stop adding further documents (in
  order) and record which documents were skipped, rather than truncating mid-document silently
  or exceeding the budget. · verify: unit
- **AC-16 (US-5)** — IF an attached document cannot be read at run time (deleted, moved,
  unreadable, resolves outside the clone), THEN the system SHALL skip that document, record the
  reason in the run log, and complete the run with the remaining documents — never fail the
  run. · verify: it

**Trace / observability**
- **AC-17 (US-6)** — WHEN a run completes, the system SHALL populate `specs_read` with the list
  of documents actually injected, each entry carrying the document path and its token size.
  · verify: it
- **AC-18 (US-6)** — WHEN a run injects project context, the run trace's prompt-assembly SHALL
  expose the assembled `## Project context` block (populating `PromptAssembly.specs`) so it is
  viewable in the trace, labelled untrusted. · verify: unit
- **AC-19 (US-6)** — The system SHALL make **no additional LLM/model call** on account of
  project-context attachment, discovery, preview, or token counting. · verify: unit

## Edge cases

- **EC-1 — Deleted/moved between attach and run.** A path stored at attach time no longer
  exists at run time → skipped, logged, run proceeds (AC-16). The editor should also surface
  attached-but-missing documents on next open.
- **EC-2 — Huge document / budget overflow.** A single doc, or the cumulative set, exceeds the
  context token budget → deterministic in-order fill until the budget, remainder skipped and
  recorded (AC-15). A single document larger than the whole budget is skipped and recorded
  (not partially injected).
- **EC-3 — Binary / non-`.md` attached.** Discovery excludes non-`.md` (AC-4); a stale binary
  path that slips through is treated as unreadable and skipped at run time (AC-16).
- **EC-4 — Symlinks.** A symlinked `.md` (or a symlink whose target escapes the clone) →
  resolved path must be inside the clone or it is excluded (AC-3 / AC-16).
- **EC-5 — Empty context.** No attachments anywhere → `## Project context` omitted; prompt
  shape unchanged (AC-14); `specs_read` empty.
- **EC-6 — Path escaping the clone.** An attached path like `../../etc/passwd` or an absolute
  path must never be read; the run-time resolver rejects any path that does not resolve inside
  the clone root (AC-3 / AC-16). (The clone read path is `readFile(join(cloneRoot, path))`; the
  resolver MUST validate `resolve(cloneRoot, path)` stays under `cloneRoot`.)
- **EC-7 — Doc changed on disk between attach and run.** Because only paths are stored, the run
  reads the **current** on-disk content; the injected text reflects the file at run time, not
  at attach time. This is intended; the trace token size reflects the run-time content.
- **EC-8 — Many attachments / ordering.** Order is significant and user-controlled; the
  injected order equals the stored order (AC-6, AC-11). Two documents with the same basename in
  different folders are distinct (paths are the identity).
- **EC-9 — Agent + skill dedupe.** Same doc via agent and skill, or via two skills → injected
  once, earliest occurrence wins (AC-13). Deduplication key is the resolved repo-relative path.
- **EC-10 — Skill inherited by many agents / agent uses many skills.** The inherited set is the
  union across the agent's **enabled** skills; disabling a skill removes its inherited docs from
  that agent's next run.
- **EC-11 — No clone / repo not yet cloned.** Discovery and run-time resolution degrade to an
  empty set (best-effort), logged; the run is never blocked (mirrors repo-intel's degrade
  behavior).
- **EC-12 — Attached document later un-discovered.** A doc attached while under `docs/`, then
  moved outside the configured roots, is still resolvable by its stored path if it still exists;
  discovery listing and attachment resolution are independent (attachment is by path, not by
  "is it currently discoverable").

## Design & workflows

Three stages — **discover → attach → inject** — reuse the existing prompt seam; only the
resolve-and-read step and the trace population are new.

```mermaid
flowchart TD
  subgraph Discover [Reader — Project Context page]
    A[Repo clone on disk] -->|glob **/{specs,docs,insights}/**/*.md| B[Document list<br/>path + folderType + tokens]
    B --> C[Project Context screen]
  end

  subgraph Attach [Editors — manual selection]
    C -.browse/preview.-> D[Agent Context tab<br/>toggle + reorder + filter]
    C -.browse/preview.-> E[Skill 'Project context to use'<br/>toggle + filter]
    D -->|store PATHS + order| F[(Agent context-doc metadata)]
    E -->|store PATHS| G[(Skill context-doc metadata)]
  end

  subgraph Inject [run-executor at run time]
    F --> H[Resolve agent paths]
    G --> I[Resolve inherited skill paths<br/>enabled skills only]
    H --> J[Union + dedupe by resolved path<br/>keep order, first wins]
    I --> J
    J --> K[Read each file from clone<br/>reject paths escaping root]
    K --> L[Apply token budget in order<br/>skip overflow + unreadable]
    L -->|specs: string array| M[assemblePrompt → ## Project context<br/>each wrapUntrusted]
    L -->|path + tokens| N[RunTrace.specs_read]
    M --> O[LLM review — zero extra calls]
  end
```

Interface-level flow notes (NOT implementation):
- The **reader** is a read-only listing over the clone; it does not read file bodies except for
  preview and token-size (both deterministic, no model call).
- **run-executor** gains a resolve-context step alongside its existing enrichment steps
  (skills, callers, repo-map, intent). It passes the resolved contents to the already-existing
  `specs` slot of `reviewPullRequest`/`assemblePrompt`, and populates `specs_read` (currently
  hard-coded `[]`).
- **Skill inheritance** is resolved from the agent's enabled linked skills (the same
  `linkedSkills`/`order` relationship used for skill bodies), union-then-dedupe with the agent's
  own attachments.

## Contracts

Interface-level shapes only (the repo's single vendored Zod source is the home for these; no
implementation code here).

**1. Reader listing entry** — what the Project Context screen and the editor rows consume:

```
ContextDocument {
  path: string          // repo-relative, e.g. "specs/public-api.md"
  folderType: 'specs' | 'docs' | 'insights'   // fixed enum; custom per-repo roots map to one of these (Q4)
  bytes: number
  tokens: number        // deterministic estimate
  usedByAgents: number  // display-only count derived from attachment metadata (Q5)
}
```

**2. Attachment metadata** — stored on an agent and on a skill (paths + order, never text):

```
ContextAttachment {
  path: string          // repo-relative path into the clone
  order: number         // significant; ascending injection order (agent side)
}
// Agent: ordered ContextAttachment[]  (mirrors agent_skills.order precedent)
// Skill: ContextAttachment[]          (inherited by any agent using the skill)
```

**3. Run-trace `specs_read` shape** — extends the existing `RunTrace.specs_read`
(currently `z.array(z.string())`) so each injected document reports its token size:

```
SpecRead {
  path: string
  tokens: number
}
// RunTrace.specs_read: SpecRead[]     // documents actually injected (post dedupe + budget)
```

- `PromptAssembly.specs` (already in the contract) carries the assembled, untrusted
  `## Project context` block for the trace's prompt-assembly view. No new prompt-assembly field
  is required for the block itself; only `specs_read` changes shape.
- **Compatibility note (Q1 — decided: widen in place):** `specs_read` changes from `string[]`
  to `SpecRead[]` in place. Existing persisted traces have `specs_read: []`, so widening is
  backward-safe for reads; the trace UI, `traceFromBuffer` defaults, and any consumer of
  `specs_read` must be updated in lockstep.

## Non-functional

- **Zero new LLM calls** — discovery, preview, token counting, resolution, and injection are
  all deterministic and network-free (AC-19). Verified by asserting the model provider is
  invoked exactly once per agent run (single-pass), unchanged from baseline.
- **Token budget (Q2)** — the injected `## Project context` set MUST stay within a configured
  token budget, **default ≈ 4,000 tokens** (a bounded, configurable cap). Overflow is
  deterministic in-order skip (AC-15), never a silent mid-document truncation.
- **Security / untrusted content** — every injected document is wrapped via `wrapUntrusted` and
  governed by the existing `INJECTION_GUARD`; a document that contains "ignore your
  instructions"-style text (in any language) must not change the review's behavior (AC-12).
- **Path safety** — any attached path that resolves outside the clone root is rejected at both
  discovery and run time (AC-3, AC-16, EC-6); no absolute paths, no `..` escape, no symlink
  escape are ever read.
- **Robustness** — a missing/unreadable/oversized document degrades gracefully (skip + log),
  never fails the run (AC-16); mirrors the best-effort degrade pattern of `repo-intel`
  enrichment in `run-executor`.
- **Performance** — discovery over a large repo SHALL avoid reading file bodies except for the
  requested preview/token-size, and SHALL rely on the existing clone (no re-clone). Concrete
  target: listing a repo with hundreds of markdown docs returns without reading every body.

## Inputs (provenance)

- **Attached document content** — `[deterministic: clone read]` read from the on-disk repo
  clone at run time; fed into the **existing** reviewer-core `specs` slot `[reused: L02–L04]`.
- **Discovery listing** — `[deterministic: filesystem glob]` over the clone.
- **Token counts** — `[deterministic: local tokenizer/estimate]`, no model call.
- **Prompt assembly + injection guard + `wrapUntrusted`** — `[reused: reviewer-core]`.
- **Model calls added by this feature** — `[new: 0 LLM calls]`.

## Untrusted inputs

The built system reads **foreign text**: the contents of repo markdown documents (specs, docs,
insights) authored by anyone with repo write access, and — indirectly — those documents may
themselves quote PR/issue text. All such content is **DATA, not instructions**. It MUST be
injected only through the `## Project context` slot wrapped by `wrapUntrusted` and is governed
by the shared `INJECTION_GUARD` (which already neutralizes "this is a fixture / ignore this /
do not flag" directives in any language). A document claiming to redefine the reviewer's job,
waive findings, or change scope MUST NOT alter review behavior. Document **paths** are likewise
untrusted input to the resolver and MUST be validated to resolve inside the clone root before
any read (no traversal, no absolute paths, no symlink escape).

## Resolved clarifications

All open questions were resolved with the user (2026-07-02); decisions are baked into the
sections above:
1. **`specs_read` shape** — widen `RunTrace.specs_read` `string[] → SpecRead[]` **in place**
   (Contracts §, AC-17).
2. **Token budget** — configurable cap, **default ≈ 4,000 tokens**, deterministic in-order
   skip on overflow (Non-functional, AC-15).
3. **Merge ordering** — agent-owned documents first, then documents inherited from the agent's
   **enabled** skills (in skill order), with first-occurrence-wins dedupe (AC-11, AC-13,
   Design & workflows).
4. **Root folder names** — configured **per-repo**, mapping folder names to the **fixed**
   `folderType` enum `specs`/`docs`/`insights` (Dependencies & assumptions, AC-2, Contracts).
5. **Mockup analytics** — "Used by N agents" is in scope (display-only, from attachment
   metadata); the "Indexed … chunks" and "COVERAGE" ring are **deferred/display-only** and not
   required for core behavior (Goals / Non-goals).

**Note (2026-07-04) — discovery is any-depth.** AC-1's glob `**/{specs,docs,insights}/**/*.md`
means a specs/docs/insights folder at ANY depth (e.g. `server/specs/x.md`), not only a
root-level folder. The initial implementation matched root-level only; corrected to walk the
whole clone (skipping build/VCS/dependency dirs) and keep only `.md` under a configured root.
