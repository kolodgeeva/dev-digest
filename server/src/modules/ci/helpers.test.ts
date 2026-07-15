import { describe, it, expect } from 'vitest';
import {
  buildCiFiles,
  countCiBlockers,
  deriveCiRunStatus,
  parseRepoFullName,
  slugify,
  toCiInstallationDto,
  toCiRunDto,
} from './helpers.js';

describe('buildCiFiles — exact file set (AC-4, AC-5, AC-6)', () => {
  const base = {
    agentSlug: 'security-reviewer',
    manifestYaml: 'name: Security Reviewer\n',
    skills: [
      { slug: 'owasp-top-10', body: '# OWASP Top 10\n' },
      { slug: 'secret-scanning', body: '# Secret scanning\n' },
    ],
    runnerBundle: 'console.log("bundled runner");',
    workflowYaml: 'name: DevDigest Review\n',
  };

  it('produces exactly the spec-required paths, one file per linked skill', () => {
    const files = buildCiFiles(base);
    expect(files.map((f) => f.path)).toEqual([
      '.devdigest/agents/security-reviewer.yaml',
      '.devdigest/skills/owasp-top-10.md',
      '.devdigest/skills/secret-scanning.md',
      '.devdigest/memory.jsonl',
      '.devdigest/runner/index.js',
      '.github/workflows/devdigest-review.yml',
    ]);
  });

  it('memory.jsonl is empty for a fresh agent (AC-5)', () => {
    const files = buildCiFiles(base);
    const memory = files.find((f) => f.path === '.devdigest/memory.jsonl');
    expect(memory?.contents).toBe('');
  });

  it('ONLY the workflow file is editable (AC-6)', () => {
    const files = buildCiFiles(base);
    for (const f of files) {
      expect(f.editable).toBe(f.path === '.github/workflows/devdigest-review.yml');
    }
  });

  it('zero linked skills → no skill files, still exactly 5 files (EC-1)', () => {
    const files = buildCiFiles({ ...base, skills: [] });
    expect(files.map((f) => f.path)).toEqual([
      '.devdigest/agents/security-reviewer.yaml',
      '.devdigest/memory.jsonl',
      '.devdigest/runner/index.js',
      '.github/workflows/devdigest-review.yml',
    ]);
  });

  it('carries the runner bundle text and workflow text through unchanged', () => {
    const files = buildCiFiles(base);
    expect(files.find((f) => f.path === '.devdigest/runner/index.js')?.contents).toBe(base.runnerBundle);
    expect(files.find((f) => f.path.endsWith('devdigest-review.yml'))?.contents).toBe(base.workflowYaml);
  });
});

describe('slugify', () => {
  it('lowercases, replaces non-alphanumerics, trims dashes', () => {
    expect(slugify('Security Reviewer!', 'fallback')).toBe('security-reviewer');
  });

  it('falls back when the name has no slug-able characters', () => {
    expect(slugify('🎉🎉🎉', 'agent-id-123')).toBe('agent-id-123');
  });
});

describe('parseRepoFullName', () => {
  it('parses "owner/name"', () => {
    expect(parseRepoFullName('acme/payments-api')).toEqual({ owner: 'acme', name: 'payments-api' });
  });

  it('throws on malformed input', () => {
    expect(() => parseRepoFullName('not-a-repo')).toThrow();
    expect(() => parseRepoFullName('a/')).toThrow();
  });
});

describe('countCiBlockers / deriveCiRunStatus', () => {
  const artifact = { critical: 1, warning: 2, suggestion: 3, findings_count: 6 };

  it('critical gate only counts critical findings', () => {
    expect(countCiBlockers(artifact, 'critical')).toBe(1);
  });

  it('warning gate counts critical + warning', () => {
    expect(countCiBlockers(artifact, 'warning')).toBe(3);
  });

  it('any gate counts everything', () => {
    expect(countCiBlockers(artifact, 'any')).toBe(6);
  });

  it('never gate always 0', () => {
    expect(countCiBlockers(artifact, 'never')).toBe(0);
  });

  it('zero findings → no_findings status regardless of gate', () => {
    expect(deriveCiRunStatus({ ...artifact, findings_count: 0, critical: 0, warning: 0, suggestion: 0 } as never, 'any')).toBe(
      'no_findings',
    );
  });

  it('gate triggered → failed; not triggered → succeeded', () => {
    expect(deriveCiRunStatus(artifact as never, 'critical')).toBe('failed');
    expect(deriveCiRunStatus(artifact as never, 'never')).toBe('succeeded');
  });
});

describe('DTO mappers', () => {
  it('toCiInstallationDto maps row fields + ISO date', () => {
    const row = {
      id: 'inst-1',
      agentId: 'agent-1',
      repo: 'acme/payments-api',
      targetType: 'gha' as const,
      installedAt: new Date('2026-07-01T00:00:00Z'),
    };
    expect(toCiInstallationDto(row)).toEqual({
      id: 'inst-1',
      agent_id: 'agent-1',
      repo: 'acme/payments-api',
      target_type: 'gha',
      installed_at: '2026-07-01T00:00:00.000Z',
    });
  });

  it('toCiRunDto converts duration_ms to duration_s and defaults agent to null', () => {
    const row = {
      id: 'run-1',
      ciInstallationId: 'inst-1',
      prNumber: 42,
      ranAt: new Date('2026-07-01T00:00:00Z'),
      status: 'succeeded',
      findingsCount: 3,
      costUsd: 0.02,
      githubUrl: 'https://github.com/acme/payments-api/actions/runs/1',
      source: 'ci',
      durationMs: 4500,
      agentName: null,
      repo: 'acme/payments-api',
    };
    expect(toCiRunDto(row)).toEqual({
      id: 'run-1',
      ci_installation_id: 'inst-1',
      pr_number: 42,
      ran_at: '2026-07-01T00:00:00.000Z',
      status: 'succeeded',
      findings_count: 3,
      cost_usd: 0.02,
      github_url: 'https://github.com/acme/payments-api/actions/runs/1',
      source: 'ci',
      agent: null,
      duration_s: 4.5,
      repo: 'acme/payments-api',
    });
  });
});
