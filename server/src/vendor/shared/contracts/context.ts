import { z } from 'zod';

/**
 * Project Context Folder (SPEC-01). A maintainer manually attaches repo
 * markdown documents (under configurable specs/docs/insights roots) to an
 * agent and/or a skill — storing only paths + order, never text. At run
 * time the resolved documents are injected into the existing reviewer-core
 * `specs` prompt slot (see trace.ts `SpecRead` / `PromptAssembly.specs`).
 */

// Fixed badge enum; a repo's custom root folder names map to one of these
// three (Q4 — RepoContextRoots below holds the per-repo name→type mapping).
export const ContextFolderType = z.enum(['specs', 'docs', 'insights']);
export type ContextFolderType = z.infer<typeof ContextFolderType>;

/** A discovered repo markdown document — what the Project Context page and
    the agent/skill editor rows list (read-only, derived from the clone). */
export const ContextDocument = z.object({
  path: z.string(), // repo-relative, e.g. "specs/public-api.md"
  folderType: ContextFolderType,
  bytes: z.number().int(),
  tokens: z.number().int(), // deterministic estimate, no model call
  usedByAgents: z.number().int(), // display-only, derived from attachments
});
export type ContextDocument = z.infer<typeof ContextDocument>;

/** Attachment metadata stored on an agent or a skill — path + significant
    order, never the document's text. Mirrors the `agent_skills.order`
    precedent. */
export const ContextAttachment = z.object({
  path: z.string(), // repo-relative path into the clone
  order: z.number().int(), // ascending injection order
});
export type ContextAttachment = z.infer<typeof ContextAttachment>;

/** Per-repo configuration mapping root folder names to the fixed
    `ContextFolderType` enum (Q4). Discovery scans the union of these names
    at any depth; defaults to `{specs:["specs"],docs:["docs"],insights:["insights"]}`. */
export const RepoContextRoots = z.object({
  specs: z.array(z.string()),
  docs: z.array(z.string()),
  insights: z.array(z.string()),
});
export type RepoContextRoots = z.infer<typeof RepoContextRoots>;
