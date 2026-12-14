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

/**
 * Lines of the job-level `permissions:` block of job `name` (block style, trimmed), or null.
 * @param {string} name
 * @returns {string[] | null}
 */
function jobPermissions(name) {
  const job = jobLines(name);
  const start = job.findIndex((l) => l === '    permissions:');
  if (start === -1) return null;
  const body = [];
  for (let i = start + 1; i < job.length; i++) {
    const l = job[i];
    if (l.trim() === '' || /^\s*#/.test(l)) continue;
    if (!/^ {6}\S/.test(l)) break;
    body.push(l.trim());
  }
  return body;
}

/**
 * Every occurrence of the word `secrets` (case-insensitive, like GitHub expressions) that is
 * not exactly `secrets.GITHUB_TOKEN` followed by a non-identifier character.
 * @param {string} t workflow text
 * @returns {string[]} offending snippets (empty = clean)
 */
function secretViolations(t) {
  /** @type {string[]} */
  const bad = [];
  const re = /secrets/gi;
  let m;
  while ((m = re.exec(t)) !== null) {
    const at = m.index;
    const ok = t.startsWith('secrets.GITHUB_TOKEN', at) && !/[A-Za-z0-9_]/.test(t.charAt(at + 20) || ' ');
    if (!ok) bad.push(t.slice(Math.max(0, at - 10), at + 30));
  }
  return bad;
}

/**
 * Every `permissions:` key in the workflow (any indentation, key case-insensitive, inline value
 * or block), with its owner: indentation 0 = workflow, 4 = the enclosing job, anything else is
 * reported with its line number so it fails the exact comparison.
 * @param {string} t workflow text
 * @returns {{ owner: string, scopes: string[] }[]}
 */
function permissionsBlocks(t) {
  const ls = t.split(/\r?\n/);
  /** @type {{ owner: string, scopes: string[] }[]} */
  const out = [];
  let job = '';
  ls.forEach((l, i) => {
    const jm = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(l);
    if (jm) job = jm[1];
    const pm = /^( *)permissions\s*:\s*(.*)$/i.exec(l);
    if (!pm) return;
    const indent = pm[1].length;
    const owner = indent === 0 ? 'workflow' : indent === 4 ? `job ${job}` : `line ${i + 1} (indent ${indent})`;
    const inline = pm[2].replace(/\s+#.*$/, '').trim();
    /** @type {string[]} */
    const scopes = inline === '' ? [] : [`<inline> ${inline}`];
    for (let k = i + 1; k < ls.length; k++) {
      const c = ls[k];
      if (c.trim() === '' || /^\s*#/.test(c)) continue;
      if ((/^( *)/.exec(c) || ['', ''])[1].length <= indent) break;
      scopes.push(c.trim());
    }
    out.push({ owner, scopes: inline === '' ? [...scopes].sort() : scopes });
  });
  return out;
}

// /ship review 2026-12-14, finding 4: one token per job, so `issues: write` at workflow level
// reached every step on every event (npm ci/audit, npx homey). Only the report job gets it.
// Finding 5: every `permissions:` key in the file (any indentation, inline or block) is
// enumerated, so a job-level `permissions: write-all` cannot slip past a top-level-only check.
const EXPECTED_PERMISSIONS = [
  { owner: 'workflow', scopes: ['contents: read'] },
  { owner: 'job report', scopes: ['contents: read', 'issues: write'] },
];

test('ci.yml: permissions are exactly workflow contents: read + report job contents: read/issues: write', () => {
  assert.deepStrictEqual(permissionsBlocks(text), EXPECTED_PERMISSIONS);
});

test('ci.yml: the ci job has no permissions key and no write scope', () => {
  assert.deepStrictEqual(permissionsBlocks(text).filter((b) => b.owner === 'job ci'), []);
  const ci = jobLines('ci').filter((l) => !/^\s*#/.test(l));
  assert.ok(!ci.some((l) => /permissions/i.test(l)), 'no permissions key in the ci job');
  assert.ok(!ci.some((l) => /:\s*write\b|write-all/i.test(l)), 'no write scope in the ci job');
});

// The guards must catch what GitHub accepts: expressions are case-insensitive, and
// toJson(secrets) / join(secrets.*) / secrets['X'] dump or index the whole context.
test('guards: secret mutants of ci.yml are caught', () => {
  const step = '      - run: npm test\n';
  assert.ok(text.replace(/\r\n/g, '\n').includes(step), 'anchor step missing');
  const mutants = [
    '${{ toJson(secrets) }}', '${{ TOJSON(SECRETS) }}', '${{ join(secrets.*, \',\') }}',
    '${{ SECRETS.NPM_TOKEN }}', '${{ Secrets.GITHUB_TOKEN_X }}', "${{ secrets['NPM'] }}",
    '${{ secrets.github_token }}', '${{ secrets . NPM }}',
  ];
  for (const m of mutants) {
    const t = text.replace(/\r\n/g, '\n').replace(step, `${step}        env:\n          X: ${m}\n`);
    assert.notDeepStrictEqual(secretViolations(t), [], `not caught: ${m}`);
  }
});

test('guards: permission mutants of ci.yml are caught', () => {
  const t0 = text.replace(/\r\n/g, '\n');
  const anchor = '    timeout-minutes: 10\n';
  assert.ok(t0.includes(anchor), 'anchor in ci job missing');
  const mutants = [
    t0.replace(anchor, `${anchor}    permissions: write-all\n`),
    t0.replace(anchor, `${anchor}    permissions:\n      contents: write\n`),
    t0.replace(anchor, `${anchor}    Permissions: write-all\n`),
    t0.replace('permissions:\n  contents: read\n', 'permissions: write-all\n'),
    t0.replace('permissions:\n  contents: read\n', 'permissions:\n  contents: read\n  issues: write\n'),
    t0.replace('      issues: write\n', '      issues: write\n      pull-requests: write\n'),
    t0.replace('          persist-credentials: false\n', '          persist-credentials: false\n        permissions: write-all\n'),
  ];
  mutants.forEach((t, i) => {
    assert.notStrictEqual(t, t0, `mutant ${i} did not apply`);
    assert.notDeepStrictEqual(permissionsBlocks(t), EXPECTED_PERMISSIONS, `mutant ${i} not caught`);
  });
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

test('ci.yml: the report job passes the run URL to the report script', () => {
  const step = reportJob();
  assert.ok(step.includes('${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}'),
    'run URL (server_url/repository/actions/runs/run_id) missing');
});

test('ci.yml: the report job authenticates with GITHUB_TOKEN via GH_TOKEN', () => {
  const step = reportJob();
  assert.ok(step.split('\n').some((l) => l.trim() === 'GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}'),
    'GH_TOKEN must be set from secrets.GITHUB_TOKEN');
});

test('ci.yml: every `secrets` reference (any case) is exactly secrets.GITHUB_TOKEN', () => {
  assert.deepStrictEqual(secretViolations(text), []);
});

test('ci.yml: a failed `gh issue list` fails the report step instead of creating a duplicate', () => {
  // /ship review 2026-12-14, finding 2: `num=$(gh issue list ... | head -n 1)` under the default
  // `bash -e` (no pipefail) took the exit code of `head`, so a failed list looked like "no open
  // issue" and created a duplicate. The list must not be piped, and the step runs with pipefail.
  // Since finding 3 the behaviour itself is tested in test/ReportNightlyRed.test.js
  // ("a failed `gh issue list` -> not ok and no create/comment"); this pin stays as a guard.
  const job = jobLines('report');
  assert.ok(!job.some((l) => /\|\s*head\b/.test(l)), 'no `| head` after gh issue list');
});

test('ci.yml: the report job runs the tested script scripts/ci/report-nightly-red.js', () => {
  // /ship review 2026-12-14, finding 3: the decision logic lives in a script with behaviour
  // tests (test/ReportNightlyRed.test.js), not as untested inline shell.
  const job = jobLines('report');
  assert.ok(job.some((l) => l.trim() === '- uses: actions/checkout@v7'), 'report job checks out the repo');
  assert.ok(job.some((l) => l.trim() === 'run: node scripts/ci/report-nightly-red.js'),
    'report job runs `node scripts/ci/report-nightly-red.js`');
  assert.ok(!job.some((l) => !/^\s*#/.test(l) && /\bgh issue\b/.test(l)), 'no inline gh issue calls left in the job');
});
