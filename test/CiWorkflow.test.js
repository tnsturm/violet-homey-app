'use strict';

// CI workflow invariants (M10.7 — spec
// docs/superpowers/specs/2026-12-14-m10.7-nightly-triage-v2-design.md §6, threat note
// docs/superpowers/security/2026-12-14-m10.7-nightly-write-path-threat-note.md T6):
// a red nightly cron run opens (or comments on) the issue "CI nightly red", using only
// the job's GITHUB_TOKEN. The step itself only runs on GitHub, so this test pins its
// shape in .github/workflows/ci.yml. Read as text on purpose: runtime deps stay {} and
// a YAML parser as devDependency is not worth it for a handful of line checks.
// The checkout is CRLF on Windows — lines are split on /\r?\n/, never $-anchored on raw text.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const text = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'ci.yml'), 'utf8');
const lines = text.split(/\r?\n/);

const ISSUE_TITLE = 'CI nightly red';
const IF_CONDITION = "if: failure() && github.event_name == 'schedule'";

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
 * Text of the last step of the (single) job: from the last `      - ` line to EOF.
 * @returns {string}
 */
function lastStep() {
  let start = -1;
  lines.forEach((l, i) => { if (/^ {6}- /.test(l)) start = i; });
  assert.notStrictEqual(start, -1, 'no steps found in ci.yml');
  return lines.slice(start).join('\n');
}

test('ci.yml: workflow permissions are exactly contents: read + issues: write', () => {
  const perms = topLevelPermissions();
  assert.ok(perms, 'top-level `permissions:` block missing');
  assert.deepStrictEqual([...perms].sort(), ['contents: read', 'issues: write']);
});

test('ci.yml: the last step reports a red scheduled run (exact if: condition)', () => {
  const step = lastStep();
  assert.ok(step.split('\n').some((l) => l.trim() === IF_CONDITION),
    `last step must carry \`${IF_CONDITION}\``);
});

test('ci.yml: the last step opens or comments on the issue "CI nightly red" with the run URL', () => {
  const step = lastStep();
  assert.ok(step.includes(`"${ISSUE_TITLE}"`), `issue title "${ISSUE_TITLE}" missing`);
  assert.match(step, /gh issue list\b/);
  assert.match(step, /gh issue create\b/);
  assert.match(step, /gh issue comment\b/);
  assert.ok(step.includes('${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}'),
    'run URL (server_url/repository/actions/runs/run_id) missing');
});

test('ci.yml: the report step authenticates with GITHUB_TOKEN via GH_TOKEN', () => {
  const step = lastStep();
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
