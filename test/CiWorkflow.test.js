'use strict';

// CI workflow invariants (M10.7 — spec
// docs/superpowers/specs/2026-12-14-m10.7-nightly-triage-v2-design.md §6, threat note
// docs/superpowers/security/2026-12-14-m10.7-nightly-write-path-threat-note.md T6/T7):
// a non-green nightly cron run (failure OR cancelled, e.g. by timeout-minutes) opens (or
// comments on) the issue "CI nightly red", using only the GITHUB_TOKEN. The reporting lives
// in a separate job `report` (needs: ci, if: always() && ...): an `if: failure()` step inside
// the ci job is skipped when that job is cancelled by its timeout (/ship review 2026-12-14).
// The jobs only run on GitHub, so this test pins the text of .github/workflows/ci.yml:
// the report job completely (REPORT_JOB), write access everywhere else (EXPECTED_ACCESS), and
// secret references. Not pinned: the steps of the ci job, the triggers, and workflow-level keys
// such as `env:`. Read as text on purpose: a YAML parser as devDependency is not worth it.
// The checkout is CRLF on Windows — codeLines() and mutate() handle both line endings.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const text = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'ci.yml'), 'utf8');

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
 * Who may write, outside the report job (which REPORT_JOB pins completely):
 * - jobKeys: every line after `jobs:` indented by at most two spaces, so an extra job in any
 *   style (block, flow, quoted key) and any later top-level key shows up;
 * - workflowPermissions: the lines of the top-level `permissions:` block;
 * - words: every `permissions` / `write` (any case) before the report job, wherever it stands.
 * Text matching has a limit: a key spelled with YAML escapes ("\x70ermissions") is not seen.
 * @param {string} t workflow text
 */
function writeAccess(t) {
  const code = codeLines(t);
  const report = code.indexOf('  report:');
  const head = report === -1 ? code : code.slice(0, report);
  const block = head.slice(head.indexOf('permissions:') + 1);
  const end = block.findIndex((l) => !l.startsWith(' '));
  return {
    jobKeys: code.slice(code.indexOf('jobs:') + 1).filter((l) => /^ {0,2}\S/.test(l)),
    workflowPermissions: end === -1 ? block : block.slice(0, end),
    words: head.join('\n').match(/permissions|write/gi) ?? [],
  };
}

// One token per job: `issues: write` at workflow level or on the ci job would reach npm ci/audit
// and npx homey on every event (/ship review 2026-12-14, finding 4).
const EXPECTED_ACCESS = {
  jobKeys: ['  ci:', '  report:'],
  workflowPermissions: ['  contents: read'],
  words: ['permissions'], // the key of the workflow-level block, nothing else
};

test('ci.yml: jobs are exactly ci and report; outside report the only permission is contents: read', () => {
  assert.deepStrictEqual(writeAccess(text), EXPECTED_ACCESS);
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
  const top = 'permissions:\n  contents: read\n';
  const ci = '    timeout-minutes: 10\n';
  const mutants = [
    mutate(ci, `${ci}    permissions: write-all\n`),
    mutate(ci, `${ci}    permissions:\n      contents: write\n`),
    mutate(ci, `${ci}    Permissions: write-all\n`),
    mutate(ci, `${ci}    "permissions": write-all\n`),
    mutate(ci, `${ci}    # comment\r    permissions: write-all\n`),
    mutate(top, 'permissions: write-all\n'),
    mutate(top, `${top}  issues: write\n`),
    mutate(top, `${top}  issues: read\n`),
    mutate(top, ''),
    mutate('\njobs:\n', '\njobs:\n  evil: { runs-on: ubuntu-latest, permissions: write-all, steps: [{ run: npm ci }] }\n'),
    mutate('\njobs:\n', '\njobs:\n  extra:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm ci\n'),
    mutate('\njobs:\n', '\njobs:\n  "extra":\n    runs-on: ubuntu-latest\n'),
  ];
  mutants.forEach((t, i) => assert.notDeepStrictEqual(writeAccess(t), EXPECTED_ACCESS, `mutant ${i} not caught`));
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
  const code = codeLines(text);
  const ci = code.slice(code.indexOf('  ci:'), code.indexOf('  report:')).join('\n');
  assert.ok(!/gh issue\b/.test(ci), 'no gh issue call inside the ci job');
  assert.ok(!/failure\(\)/.test(ci), 'no failure() step condition inside the ci job');
});

test('ci.yml: every `secrets` reference (any case) is exactly secrets.GITHUB_TOKEN', () => {
  assert.deepStrictEqual(secretViolations(text), []);
});
