'use strict';

// CI workflow invariants (M10.7 — spec
// docs/superpowers/specs/2026-12-14-m10.7-nightly-triage-v2-design.md §6, threat note
// docs/superpowers/security/2026-12-14-m10.7-nightly-write-path-threat-note.md T6):
// a non-green nightly cron run (failure OR cancelled, e.g. by timeout-minutes) opens (or
// comments on) the issue "CI nightly red", using only the GITHUB_TOKEN. The reporting lives
// in a separate job `report` (needs: ci, if: always() && ...): an `if: failure()` step inside
// the ci job is skipped when that job is cancelled by its timeout (/ship review 2026-12-14).
// The job itself only runs on GitHub, so this test pins its shape in .github/workflows/ci.yml. Read as text on purpose: runtime deps stay {} and
// a YAML parser as devDependency is not worth it for a handful of line checks.
// The checkout is CRLF on Windows — lines are split on /\r?\n/, never $-anchored on raw text.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const text = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'ci.yml'), 'utf8');
const lines = text.split(/\r?\n/);

const ISSUE_TITLE = 'CI nightly red';
const IF_CONDITION = "if: always() && github.event_name == 'schedule' && needs.ci.result != 'success'";

/**
 * Lines of the top-level `permissions:` block (block style), without comments/blanks.
 * @returns {string[] | null}
 */
function topLevelPermissions() {
  const start = lines.findIndex((l) => /^permissions:\s*$/.test(l));
  if (start === -1) return null;
  const body = [];
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i];
    if (l.trim() === '' || /^\s*#/.test(l)) continue;
    if (!/^\s/.test(l)) break;
    body.push(l.trim());
  }
  return body;
}

/**
 * Lines of the job `name` under `jobs:` (two-space indented key) up to the next job or EOF.
 * @param {string} name
 * @returns {string[]}
 */
function jobLines(name) {
  const start = lines.findIndex((l) => l === `  ${name}:`);
  assert.notStrictEqual(start, -1, `job \`${name}\` missing in ci.yml`);
  const body = [];
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^ {0,2}\S/.test(l)) break; // next job, its leading comment, or a top-level key
    body.push(l);
  }
  return body;
}

/** @returns {string} text of the `report` job */
function reportJob() {
  return jobLines('report').join('\n');
}

test('ci.yml: workflow permissions are exactly contents: read + issues: write', () => {
  const perms = topLevelPermissions();
  assert.ok(perms, 'top-level `permissions:` block missing');
  assert.deepStrictEqual([...perms].sort(), ['contents: read', 'issues: write']);
});

test('ci.yml: the report job runs after ci on every non-green scheduled run (failure AND cancelled)', () => {
  const job = jobLines('report');
  assert.ok(job.some((l) => l === '    needs: ci'), 'report job must have `needs: ci` at job level');
  assert.ok(job.some((l) => l === `    ${IF_CONDITION}`),
    `report job must carry \`${IF_CONDITION}\` at job level`);
});

test('ci.yml: the ci job does not report itself (a cancelled job skips its own steps)', () => {
  const ci = jobLines('ci').join('\n');
  assert.ok(!/gh issue\b/.test(ci), 'no gh issue call inside the ci job');
  assert.ok(!/failure\(\)/.test(ci), 'no failure() step condition inside the ci job');
});

test('ci.yml: the report job opens or comments on the issue "CI nightly red" with the run URL', () => {
  const step = reportJob();
  assert.ok(step.includes(`"${ISSUE_TITLE}"`), `issue title "${ISSUE_TITLE}" missing`);
  assert.match(step, /gh issue list\b/);
  assert.match(step, /gh issue create\b/);
  assert.match(step, /gh issue comment\b/);
  assert.ok(step.includes('${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}'),
    'run URL (server_url/repository/actions/runs/run_id) missing');
});

test('ci.yml: the report job authenticates with GITHUB_TOKEN via GH_TOKEN', () => {
  const step = reportJob();
  assert.ok(step.split('\n').some((l) => l.trim() === 'GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}'),
    'GH_TOKEN must be set from secrets.GITHUB_TOKEN');
});

test('ci.yml: no secret other than GITHUB_TOKEN is referenced anywhere', () => {
  const refs = text.match(/secrets\.[A-Za-z0-9_]+/g) || [];
  const others = refs.filter((r) => r !== 'secrets.GITHUB_TOKEN');
  assert.deepStrictEqual(others, []);
  assert.ok(!/secrets\[/.test(text), 'no indexed secrets access');
  assert.ok(!/toJSON\(\s*secrets\s*\)/.test(text), 'no secrets dump');
});

test('ci.yml: a failed `gh issue list` fails the report step instead of creating a duplicate', () => {
  // /ship review 2026-12-14, finding 2: `num=$(gh issue list ... | head -n 1)` under the default
  // `bash -e` (no pipefail) took the exit code of `head`, so a failed list looked like "no open
  // issue" and created a duplicate. The list must not be piped, and the step runs with pipefail.
  const job = jobLines('report');
  assert.ok(!job.some((l) => /\|\s*head\b/.test(l)), 'no `| head` after gh issue list');
  assert.ok(job.some((l) => l.trim() === 'shell: bash'),
    'report step needs explicit `shell: bash` (bash --noprofile --norc -eo pipefail)');
});
