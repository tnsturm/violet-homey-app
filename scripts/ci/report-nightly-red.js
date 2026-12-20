#!/usr/bin/env node
'use strict';

// Report a non-green nightly CI run (M10.7 — spec
// docs/superpowers/specs/2026-12-14-m10.7-nightly-triage-v2-design.md §6, threat note T6/T7):
// open the issue "CI nightly red", or comment on it if it is already open. Called by the
// `report` job in .github/workflows/ci.yml with GH_TOKEN (the job's GITHUB_TOKEN), GH_REPO
// and RUN_URL in env. A failed `gh issue list` fails the job and never creates a duplicate
// (/ship review 2026-12-14, findings 2+3). No dependencies. test/ReportNightlyRed.test.js tests
// the decision with an injected gh runner, and this file as a child process (exit code, gh
// calls) with child_process.spawnSync stubbed. The real gh CLI is not exercised by any test.

const { spawnSync } = require('node:child_process');

const ISSUE_TITLE = 'CI nightly red';

/**
 * @typedef {{ status: number | null, stdout: string }} GhResult
 * @typedef {(args: string[]) => GhResult} GhRunner
 * @typedef {{ ok: true, action: 'created' } | { ok: true, action: 'commented', number: number } | { ok: false, error: string }} ReportResult
 */

/**
 * Number of the first open issue titled exactly ISSUE_TITLE, 0 if none, null if the list
 * output is not a JSON array.
 * @param {string} stdout
 * @returns {number | null}
 */
function findOpenIssue(stdout) {
  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  for (const item of parsed) {
    if (item && item.title === ISSUE_TITLE && Number.isInteger(item.number) && item.number > 0) {
      return item.number;
    }
  }
  return 0;
}

/**
 * @param {GhRunner} runGh
 * @param {string | undefined} runUrl
 * @returns {ReportResult}
 */
function reportNightlyRed(runGh, runUrl) {
  if (typeof runUrl !== 'string' || runUrl === '') return { ok: false, error: 'RUN_URL missing' };

  const list = runGh(['issue', 'list', '--state', 'open', '--limit', '200', '--json', 'number,title']);
  if (list.status !== 0) return { ok: false, error: `gh issue list failed (status ${list.status})` };
  const number = findOpenIssue(list.stdout);
  if (number === null) return { ok: false, error: 'gh issue list returned no JSON array' };

  if (number > 0) {
    const c = runGh(['issue', 'comment', String(number), '--body', `Nightly-Cron-Lauf erneut nicht gruen: ${runUrl}`]);
    if (c.status !== 0) return { ok: false, error: `gh issue comment failed (status ${c.status})` };
    return { ok: true, action: 'commented', number };
  }
  const c = runGh(['issue', 'create', '--title', ISSUE_TITLE, '--body', `Nightly-Cron-Lauf nicht gruen (failure oder cancelled): ${runUrl}`]);
  if (c.status !== 0) return { ok: false, error: `gh issue create failed (status ${c.status})` };
  return { ok: true, action: 'created' };
}

/** @type {GhRunner} */
function spawnGh(args) {
  const r = spawnSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  return { status: r.status, stdout: r.stdout || '' };
}

if (require.main === module) {
  const result = reportNightlyRed(spawnGh, process.env.RUN_URL);
  if (result.ok) {
    console.log(result.action === 'commented' ? `commented on #${result.number}` : `created "${ISSUE_TITLE}"`);
  } else {
    console.error(`report-nightly-red: ${result.error}`);
    process.exitCode = 1;
  }
}

module.exports = { reportNightlyRed, findOpenIssue, ISSUE_TITLE };
