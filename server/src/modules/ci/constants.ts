/**
 * Constants for the `ci` module (Export to CI, SPEC-04). Paths mirror what
 * `agent-runner` expects to find in the target repo's working tree
 * (`agent-runner/src/manifest.ts`/`skills.ts`) — keep these in sync with that
 * package's (frozen) path assumptions if either side ever changes.
 */

/** Branch the "open a PR" install path commits onto (AC-19/AC-20). */
export const CI_BRANCH = 'devdigest/ci';

/** Generated workflow file — the ONLY file with `CiFile.editable = true` (AC-6). */
export const WORKFLOW_PATH = '.github/workflows/devdigest-review.yml';

/** Bundled runner script (`agent-runner`'s ncc-built `dist/index.js`), invoked
 *  by the workflow as `node .devdigest/runner/index.js` (AC-8). */
export const RUNNER_PATH = '.devdigest/runner/index.js';

/** Directory holding the single `<slug>.yaml` agent manifest. */
export const MANIFEST_DIR = '.devdigest/agents';

/** Directory holding one `<slug>.md` file per linked skill. */
export const SKILLS_DIR = '.devdigest/skills';

/** Reserved, generated EMPTY for a fresh agent (AC-5) — populated by a later feature. */
export const MEMORY_PATH = '.devdigest/memory.jsonl';

/** PR / commit copy for the "open_pr" install path (US-6). */
export const CI_PR_TITLE = 'Add DevDigest CI review';
export const CI_COMMIT_MESSAGE = 'chore: add DevDigest CI review workflow';
export const CI_PR_BODY = [
  'This PR was opened by DevDigest’s **Export to CI** wizard.',
  '',
  'It adds a self-contained GitHub Actions workflow that runs the configured',
  'DevDigest review agent on every pull request. Nothing in this PR reads or',
  'writes secrets directly — the workflow references',
  '`${{ secrets.OPENROUTER_API_KEY }}` only inside the runner step’s `env:`.',
  '',
  'Review this PR like any other change before merging. After merging, add the',
  '`OPENROUTER_API_KEY` repository secret (see the workflow file) to start',
  'receiving automated reviews.',
].join('\n');

/** Name of the uploaded GitHub Actions artifact (AC-30a ingest target). */
export const RESULT_ARTIFACT_NAME = 'devdigest-result';
/** Filename the runner writes inside that artifact (matches `agent-runner`'s default). */
export const RESULT_FILE_NAME = 'devdigest-result.json';

/** Default PR triggers when a request doesn't specify any (mirrors `CiExportInput`'s Zod default). */
export const DEFAULT_TRIGGERS = ['opened', 'synchronize', 'reopened'];
