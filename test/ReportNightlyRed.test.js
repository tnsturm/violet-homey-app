'use strict';

// Behaviour of scripts/ci/report-nightly-red.js (M10.7 — /ship review 2026-12-14, finding 3):
// the list/create/comment decision of the CI `report` job, tested with an injected `gh`
// runner so it runs the same under Node on Windows and on ubuntu CI (no bash, no stub binary).

const { test } = require('node:test');
const assert = require('node:assert');
const { reportNightlyRed, ISSUE_TITLE } = require('../scripts/ci/report-nightly-red');

const RUN_URL = 'https://github.com/o/r/actions/runs/42';

/**
 * Fake `gh`: records every call; answers `issue list` with `listResult`, everything else with `rest`.
 * @param {{ status: number | null, stdout: string }} listResult
 * @param {{ status: number | null, stdout: string }} [rest]
 */
function fakeGh(listResult, rest = { status: 0, stdout: '' }) {
  /** @type {string[][]} */
  const calls = [];
  /** @param {string[]} args */
  const run = (args) => {
    calls.push(args);
    return args[0] === 'issue' && args[1] === 'list' ? listResult : rest;
  };
  return { run, calls };
}

/** @param {string[][]} calls @param {string} sub */
const callsOf = (calls, sub) => calls.filter((c) => c[0] === 'issue' && c[1] === sub);

test('report-nightly-red: no open issue with the title -> create it with the run URL', () => {
  const gh = fakeGh({ status: 0, stdout: JSON.stringify([{ number: 7, title: 'CI nightly red (old)' }]) });
  const r = reportNightlyRed(gh.run, RUN_URL);
  assert.deepStrictEqual(r, { ok: true, action: 'created' });
  const created = callsOf(gh.calls, 'create');
  assert.strictEqual(created.length, 1);
  assert.deepStrictEqual(created[0].slice(2, 4), ['--title', ISSUE_TITLE]);
  assert.ok(created[0].join(' ').includes(RUN_URL), 'create body carries the run URL');
  assert.strictEqual(callsOf(gh.calls, 'comment').length, 0);
});

test('report-nightly-red: an open issue with the exact title -> comment on it, never create', () => {
  const gh = fakeGh({ status: 0, stdout: JSON.stringify([{ number: 3, title: 'other' }, { number: 12, title: ISSUE_TITLE }]) });
  const r = reportNightlyRed(gh.run, RUN_URL);
  assert.deepStrictEqual(r, { ok: true, action: 'commented', number: 12 });
  const commented = callsOf(gh.calls, 'comment');
  assert.strictEqual(commented.length, 1);
  assert.strictEqual(commented[0][2], '12');
  assert.ok(commented[0].join(' ').includes(RUN_URL), 'comment body carries the run URL');
  assert.strictEqual(callsOf(gh.calls, 'create').length, 0);
});

test('report-nightly-red: the list asks for open issues as JSON', () => {
  const gh = fakeGh({ status: 0, stdout: '[]' });
  reportNightlyRed(gh.run, RUN_URL);
  const list = callsOf(gh.calls, 'list')[0];
  assert.ok(list.includes('--state') && list[list.indexOf('--state') + 1] === 'open');
  assert.ok(list.includes('--json') && list[list.indexOf('--json') + 1] === 'number,title');
});

test('report-nightly-red: a failed `gh issue list` -> not ok and no create/comment', () => {
  // stdout '[]' on purpose: the exit status alone must decide, not an unparsable output.
  const gh = fakeGh({ status: 1, stdout: '[]' });
  const r = reportNightlyRed(gh.run, RUN_URL);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(gh.calls.length, 1, 'only the list call');
});

test('report-nightly-red: gh not startable (status null) -> not ok and no create', () => {
  const gh = fakeGh({ status: null, stdout: '[]' });
  assert.strictEqual(reportNightlyRed(gh.run, RUN_URL).ok, false);
  assert.strictEqual(gh.calls.length, 1);
});

test('report-nightly-red: unparsable or non-array list output -> not ok and no create', () => {
  for (const stdout of ['not json', '{"number":1}', '']) {
    const gh = fakeGh({ status: 0, stdout });
    assert.strictEqual(reportNightlyRed(gh.run, RUN_URL).ok, false, `stdout=${stdout}`);
    assert.strictEqual(gh.calls.length, 1, `stdout=${stdout}`);
  }
});

test('report-nightly-red: a failed create or comment -> not ok', () => {
  const none = fakeGh({ status: 0, stdout: '[]' }, { status: 1, stdout: '' });
  assert.strictEqual(reportNightlyRed(none.run, RUN_URL).ok, false);
  const open = fakeGh({ status: 0, stdout: JSON.stringify([{ number: 5, title: ISSUE_TITLE }]) }, { status: 1, stdout: '' });
  assert.strictEqual(reportNightlyRed(open.run, RUN_URL).ok, false);
});

test('report-nightly-red: missing run URL -> not ok and no gh call at all', () => {
  for (const url of ['', undefined]) {
    const gh = fakeGh({ status: 0, stdout: '[]' });
    assert.strictEqual(reportNightlyRed(gh.run, url).ok, false);
    assert.strictEqual(gh.calls.length, 0);
  }
});
