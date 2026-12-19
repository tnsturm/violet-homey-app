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

// The whole report job, comments and blank lines aside: the only job with a write token, so every
// line in it is approved here (whitelist). Only the checkout version may move (see CHECKOUT).
const REPORT_JOB = `
  report:
    name: Issue bei nicht-gruenem Nightly-Lauf
    needs: ci
    if: always() && github.event_name == 'schedule' && needs.ci.result != 'success'
    runs-on: ubuntu-latest
    timeout-minutes: 5
    permissions:
      contents: read
      issues: write
    steps:
      - uses: actions/checkout@<ref>
        with:
          persist-credentials: false
      - name: Issue "CI nightly red" anlegen oder kommentieren
        env:
          GH_TOKEN: \${{ secrets.GITHUB_TOKEN }}
          GH_REPO: \${{ github.repository }}
          RUN_URL: \${{ github.server_url }}/\${{ github.repository }}/actions/runs/\${{ github.run_id }}
        run: node scripts/ci/report-nightly-red.js
`.split('\n').slice(1, -1);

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

/**
 * Non-blank lines of a workflow text without full-line comments, right-trimmed. Splits on lone
 * CR too: YAML treats it as a line break, so it could end a comment early.
 * @param {string} t
 * @returns {string[]}
 */
function codeLines(t) {
  return t.split(/\r\n|\r|\n/).map((l) => l.trimEnd()).filter((l) => l !== '' && !/^\s*#/.test(l));
}

// Dependabot bumps the ref in ci.yml only: any version tag or commit SHA (with its `# vN` comment).
const CHECKOUT = /^( *- uses: actions\/checkout)@(?:v\d+(?:\.\d+){0,2}|[0-9a-f]{40}(?: +# v[\d.]+)?)$/;

/**
 * Code lines from `  report:` to the end of the file (report is the last job on purpose: nothing
 * can hide behind it), with the version of actions/checkout replaced by `<ref>`.
 * @param {string} t workflow text
 * @returns {string[]}
 */
function reportJob(t) {
  const code = codeLines(t);
  const at = code.indexOf('  report:');
  return at === -1 ? [] : code.slice(at).map((l) => l.replace(CHECKOUT, '$1@<ref>'));
}

/**
 * ci.yml (LF) with one replacement; fails if the anchor is gone, so a mutant never tests nothing.
 * @param {string} from @param {string} to
 * @returns {string}
 */
function mutate(from, to) {
  const t = text.replace(/\r\n/g, '\n');
  assert.ok(t.includes(from), `mutant anchor missing: ${from}`);
  return t.replace(from, () => to);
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

test('ci.yml: the report job is exactly the approved one and the last thing in the file', () => {
  assert.deepStrictEqual(reportJob(text), REPORT_JOB);
});

test('guards: any extra, changed or removed line in or after the report job is caught', () => {
  const run = '        run: node scripts/ci/report-nightly-red.js\n';
  const mutants = [
    mutate(run, `${run}      - run: npm ci\n`),
    mutate(run, `${run}      - run: npx --yes some-third-party-cli\n`),
    mutate(run, `${run}  # comment\n      - run: npm ci\n`),
    mutate(run, `${run}  # comment\r      - run: npm ci\n`),
    mutate(run, `${run}  other:\n    runs-on: ubuntu-latest\n`),
    mutate('RUN_URL: ', 'RUNURL: '),
    mutate('GH_REPO: ', 'GHREPO: '),
    mutate('    needs: ci\n', ''),
    mutate("    if: always() && github.event_name == 'schedule'", "    if: failure() && github.event_name == 'schedule'"),
    mutate('persist-credentials: false', 'persist-credentials: true'),
    mutate('      issues: write\n', '      issues: write\n      pull-requests: write\n'),
  ];
  mutants.forEach((t, i) => assert.notDeepStrictEqual(reportJob(t), REPORT_JOB, `mutant ${i} not caught`));
});

test('guards: a new checkout version stays green, any other action goes red', () => {
  const report = text.replace(/\r\n/g, '\n').split('\n  report:\n')[1];
  /** @param {string} uses @returns {string[]} report job with another checkout line */
  const withUses = (uses) => reportJob(mutate(report, report.replace(/- uses: .*/, `- uses: ${uses}`)));
  const sha = '0123456789abcdef0123456789abcdef01234567';
  for (const ref of ['v8', 'v8.1.0', sha, `${sha} # v8.1.0`]) {
    assert.deepStrictEqual(withUses(`actions/checkout@${ref}`), REPORT_JOB);
  }
  for (const other of ['evil/checkout@v7', 'actions/checkout-x@v7', 'actions/cache@v7', 'actions/checkout@main']) {
    assert.notDeepStrictEqual(withUses(other), REPORT_JOB, other);
  }
});

test('ci.yml: the ci job does not report itself (a cancelled job skips its own steps)', () => {
  const ci = jobLines('ci').join('\n');
  assert.ok(!/gh issue\b/.test(ci), 'no gh issue call inside the ci job');
  assert.ok(!/failure\(\)/.test(ci), 'no failure() step condition inside the ci job');
});

test('ci.yml: every `secrets` reference (any case) is exactly secrets.GITHUB_TOKEN', () => {
  assert.deepStrictEqual(secretViolations(text), []);
});
