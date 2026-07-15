import { stringify as stringifyYaml } from 'yaml';
import { AgentManifest } from '@devdigest/shared';
import type { CiManifestSource } from './types.js';

/**
 * Pure manifest generation (AC-7): agent config + linked-skill slugs →
 * `AgentManifest` → deterministic YAML text, written to
 * `.devdigest/agents/<slug>.yaml`. The SAME `AgentManifest` Zod schema
 * validates on the way out here and on the way in inside `agent-runner`
 * (`agent-runner/src/manifest.ts`) — one contract, two consumers, so the
 * artifact that runs in CI can never silently drift from the studio's config.
 *
 * No I/O here — the caller (service.ts) supplies plain values and writes the
 * resulting string to a `CiFile` (`helpers.ts#buildCiFiles`).
 */

/** Build + Zod-validate the `AgentManifest` for one agent (AC-7). Field order
 *  matches the contract's declaration order (`name, provider, model,
 *  system_prompt, skills, strategy, ci_fail_on`) so the serialized YAML is
 *  stable/deterministic across runs of the same config. */
export function buildAgentManifest(source: CiManifestSource): AgentManifest {
  return AgentManifest.parse({
    name: source.name,
    provider: source.provider,
    model: source.model,
    system_prompt: source.systemPrompt,
    skills: source.skillSlugs,
    strategy: source.strategy,
    ci_fail_on: source.ciFailOn,
  });
}

/**
 * Serialize an already-validated `AgentManifest` to YAML text. Uses the
 * object's own (insertion-ordered) keys — `buildAgentManifest` controls that
 * order — so re-parsing (`AgentManifest.parse(parseYaml(text))`) always
 * deep-equals the manifest that produced it (AC-7's round-trip requirement).
 */
export function serializeManifestYaml(manifest: AgentManifest): string {
  return stringifyYaml(manifest, { indent: 2, lineWidth: 0 });
}

/** Convenience: build + serialize in one call. */
export function buildAgentManifestYaml(source: CiManifestSource): string {
  return serializeManifestYaml(buildAgentManifest(source));
}
