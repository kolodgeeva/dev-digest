import { describe, it, expect } from 'vitest';
import { buildWorkflowYaml } from './workflow.js';

/**
 * `workflow.test.ts` — the security ACCEPTANCE checks for the generated GHA
 * workflow (AC-8..18, AC-14a). These are literal-string assertions on
 * purpose: the whole point of this generator is that a reviewer can read
 * every line, so the test suite reads every line too.
 */

const DEFAULT_TRIGGERS = ['opened', 'synchronize', 'reopened'];

describe('buildWorkflowYaml', () => {
  it('sets EXACTLY contents:read + pull-requests:write, nothing else (AC-10)', () => {
    const yaml = buildWorkflowYaml({ triggers: DEFAULT_TRIGGERS, postAs: 'github_review' });
    expect(yaml).toContain('permissions:\n  contents: read\n  pull-requests: write\n');
    // No other scope anywhere (write-all, issues, actions, etc.)
    expect(yaml).not.toMatch(/permissions:\s*write-all/);
    expect(yaml).not.toMatch(/^\s+issues:/m);
    expect(yaml).not.toMatch(/^\s+actions:/m);
    expect(yaml).not.toMatch(/^\s+contents:\s*write/m);
  });

  it('uses pull_request, never pull_request_target (AC-12)', () => {
    const yaml = buildWorkflowYaml({ triggers: DEFAULT_TRIGGERS, postAs: 'github_review' });
    expect(yaml).toMatch(/^\s*pull_request:\s*$/m);
    expect(yaml).not.toContain('pull_request_target');
  });

  it('never includes comment triggers or body-branching (AC-13)', () => {
    const yaml = buildWorkflowYaml({ triggers: DEFAULT_TRIGGERS, postAs: 'github_review' });
    expect(yaml).not.toContain('issue_comment');
    expect(yaml).not.toContain('pull_request_review_comment');
    expect(yaml).not.toContain('github.event.comment');
  });

  it('references the LLM key ONLY as ${{ secrets.OPENROUTER_API_KEY }} (AC-11)', () => {
    const yaml = buildWorkflowYaml({ triggers: DEFAULT_TRIGGERS, postAs: 'github_review' });
    const matches = yaml.match(/secrets\.OPENROUTER_API_KEY/g) ?? [];
    expect(matches.length).toBe(1);
    expect(yaml).toContain('OPENROUTER_API_KEY: ${{ secrets.OPENROUTER_API_KEY }}');
  });

  it('maps the secret into env: then gates on env.OPENROUTER_API_KEY != \'\' (AC-14a)', () => {
    const yaml = buildWorkflowYaml({ triggers: DEFAULT_TRIGGERS, postAs: 'github_review' });
    expect(yaml).toContain("if: ${{ env.OPENROUTER_API_KEY != '' }}");
    // never a bare `if: secrets.*` (an if: expression can't reference secrets.* directly)
    expect(yaml).not.toMatch(/if:\s*\$\{\{\s*secrets\./);
  });

  it('sets DEVDIGEST_POST_AS to the requested post_as, including "none" (AC-14, AC-18)', () => {
    const github = buildWorkflowYaml({ triggers: DEFAULT_TRIGGERS, postAs: 'github_review' });
    expect(github).toContain('DEVDIGEST_POST_AS: github_review');

    const none = buildWorkflowYaml({ triggers: DEFAULT_TRIGGERS, postAs: 'none' });
    expect(none).toContain('DEVDIGEST_POST_AS: none');
    // GITHUB_TOKEN is auto-provided regardless — not "required" of the user.
    expect(none).toContain('GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}');
  });

  it('invokes the bundled runner directly, never a devdigest/* marketplace action (AC-8)', () => {
    const yaml = buildWorkflowYaml({ triggers: DEFAULT_TRIGGERS, postAs: 'github_review' });
    expect(yaml).toContain('run: node .devdigest/runner/index.js');
    expect(yaml).not.toMatch(/uses:\s*devdigest\//);
  });

  it('every step is preceded by a documenting comment (AC-9)', () => {
    const yaml = buildWorkflowYaml({ triggers: DEFAULT_TRIGGERS, postAs: 'github_review' });
    const lines = yaml.split('\n');
    const stepIdxs = lines.reduce<number[]>((acc, l, i) => {
      if (/^\s*-\s*name:/.test(l)) acc.push(i);
      return acc;
    }, []);
    expect(stepIdxs.length).toBeGreaterThan(0);
    for (const idx of stepIdxs) {
      // Scan upward for the nearest non-blank line — it must be a comment.
      let j = idx - 1;
      while (j >= 0 && lines[j]!.trim() === '') j--;
      expect(lines[j]!.trim().startsWith('#')).toBe(true);
    }
  });

  it('types: equals the caller\'s triggers, verbatim (AC-16)', () => {
    const yaml = buildWorkflowYaml({ triggers: ['opened', 'synchronize'], postAs: 'github_review' });
    expect(yaml).toContain('types:\n      - opened\n      - synchronize\n');
    expect(yaml).not.toContain('- reopened');
  });
});
