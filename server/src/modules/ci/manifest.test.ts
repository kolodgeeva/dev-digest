import { describe, it, expect } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { AgentManifest } from '@devdigest/shared';
import { buildAgentManifest, buildAgentManifestYaml, serializeManifestYaml } from './manifest.js';

/**
 * Unit tests for the pure manifest generator (AC-7): the generated YAML,
 * re-parsed with the SAME `AgentManifest` schema the frozen agent-runner
 * validates against, must deep-equal the source config — the artifact that
 * runs in CI can never silently drift from the studio's config.
 */

const SOURCE = {
  name: 'Security Reviewer',
  provider: 'openrouter' as const,
  model: 'anthropic/claude-3.5-sonnet',
  systemPrompt: 'You are a careful security reviewer.',
  skillSlugs: ['owasp-top-10', 'secret-scanning'],
  strategy: 'single-pass' as const,
  ciFailOn: 'critical' as const,
};

describe('buildAgentManifest', () => {
  it('produces a schema-valid manifest with the expected field values', () => {
    const manifest = buildAgentManifest(SOURCE);
    expect(manifest).toEqual({
      name: 'Security Reviewer',
      provider: 'openrouter',
      model: 'anthropic/claude-3.5-sonnet',
      system_prompt: 'You are a careful security reviewer.',
      skills: ['owasp-top-10', 'secret-scanning'],
      strategy: 'single-pass',
      ci_fail_on: 'critical',
    });
  });

  it('normalizes zero linked skills to an empty array (EC-1)', () => {
    const manifest = buildAgentManifest({ ...SOURCE, skillSlugs: [] });
    expect(manifest.skills).toEqual([]);
  });
});

describe('AC-7 — YAML round-trip deep-equals the source config', () => {
  it('re-parsing the serialized YAML with AgentManifest deep-equals the built manifest', () => {
    const manifest = buildAgentManifest(SOURCE);
    const yamlText = serializeManifestYaml(manifest);
    const reparsed = AgentManifest.parse(parseYaml(yamlText));
    expect(reparsed).toEqual(manifest);
  });

  it('buildAgentManifestYaml (build+serialize) round-trips identically', () => {
    const yamlText = buildAgentManifestYaml(SOURCE);
    const reparsed = AgentManifest.parse(parseYaml(yamlText));
    expect(reparsed).toEqual(buildAgentManifest(SOURCE));
  });

  it('is deterministic — same source produces byte-identical YAML across calls', () => {
    const a = buildAgentManifestYaml(SOURCE);
    const b = buildAgentManifestYaml(SOURCE);
    expect(a).toBe(b);
  });

  it('preserves skill order (order matters for the assembled prompt)', () => {
    const manifest = buildAgentManifest({ ...SOURCE, skillSlugs: ['b-skill', 'a-skill'] });
    const yamlText = serializeManifestYaml(manifest);
    const reparsed = AgentManifest.parse(parseYaml(yamlText));
    expect(reparsed.skills).toEqual(['b-skill', 'a-skill']);
  });
});
