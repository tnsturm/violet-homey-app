'use strict';

// Behaviour of scripts/ci/report-nightly-red.js (M10.7 — /ship review 2026-12-14, finding 3):
// the list/create/comment decision of the CI `report` job, tested with an injected `gh` runner;
// and the script as a process (last section): exit code, RUN_URL from env, mapping of the
// spawnSync result. Never the real `gh`, no network; same on Windows and on ubuntu CI.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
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

// --- The real script file as a child process: its exit code is what makes the report job red. ---

const SCRIPT = path.join(__dirname, '..', 'scripts', 'ci', 'report-nightly-red.js');
const STUB = path.join(__dirname, 'helpers', 'ghSpawnStub.js');
const OK = { status: 0, stdout: '' };
const FAILED = { status: 1, stdout: '' };
const NONE_OPEN = { status: 0, stdout: '[]' };
const ONE_OPEN = { status: 0, stdout: JSON.stringify([{ number: 12, title: ISSUE_TITLE }]) };

/**
 * Run the script with a fresh, minimal env. PATH is an empty directory, so a real `gh` is
 * unreachable even without the stub.
 * @param {{ replies?: { list: object, rest: object }, runUrl?: string }} opts no `replies` = no stub
 * @returns {{ exit: number | null, calls: string[][], output: string }}
 */
function runScript({ replies, runUrl }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nightly-red-'));
  try {
    const log = path.join(dir, 'calls.log');
    const emptyPath = path.join(dir, 'bin');
    fs.mkdirSync(emptyPath);
    fs.writeFileSync(log, '');
    /** @type {NodeJS.ProcessEnv} */
    const env = { PATH: emptyPath, GH_STUB_LOG: log, GH_STUB_REPLIES: JSON.stringify(replies) };
    if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
    if (runUrl !== undefined) env.RUN_URL = runUrl;
    const r = spawnSync(process.execPath, [...(replies ? ['--require', STUB] : []), SCRIPT],
      { cwd: dir, env, encoding: 'utf8', timeout: 30000 });
    const calls = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    return { exit: r.status, calls, output: r.stdout + r.stderr };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** @type {[string, { list: object, rest: object }, number, string[]][]} */
const PROCESS_CASES = [
  // '[]' on the failing lists: the status alone must decide, else a duplicate would be created.
  ['list fails -> exit 1, no create', { list: { status: 1, stdout: '[]' }, rest: OK }, 1, ['list']],
  ['list killed (status null) -> exit 1, no create', { list: { status: null, stdout: '[]' }, rest: OK }, 1, ['list']],
  ['no open issue -> create, exit 0', { list: NONE_OPEN, rest: OK }, 0, ['list', 'create']],
  ['open issue -> comment, exit 0', { list: ONE_OPEN, rest: OK }, 0, ['list', 'comment']],
  ['create fails -> exit 1', { list: NONE_OPEN, rest: FAILED }, 1, ['list', 'create']],
  ['comment fails -> exit 1', { list: ONE_OPEN, rest: FAILED }, 1, ['list', 'comment']],
];

for (const [name, replies, exit, subs] of PROCESS_CASES) {
  test(`report-nightly-red process: ${name}`, () => {
    const r = runScript({ replies, runUrl: RUN_URL });
    assert.strictEqual(r.exit, exit, r.output);
    assert.deepStrictEqual(r.calls.map((c) => c.slice(0, 3)), subs.map((s) => ['gh', 'issue', s]));
    if (subs.length === 2) assert.ok(r.calls[1].join(' ').includes(RUN_URL), 'body carries RUN_URL from env');
    if (subs[1] === 'comment') assert.strictEqual(r.calls[1][3], '12');
  });
}

test('report-nightly-red process: RUN_URL missing -> exit 1, no gh call', () => {
  const r = runScript({ replies: { list: NONE_OPEN, rest: OK } });
  assert.strictEqual(r.exit, 1, r.output);
  assert.match(r.output, /RUN_URL missing/);
  assert.deepStrictEqual(r.calls, []);
});

test('report-nightly-red process: gh not found (real spawnSync, empty PATH) -> exit 1', () => {
  const r = runScript({ runUrl: RUN_URL });
  assert.strictEqual(r.exit, 1, r.output);
  assert.match(r.output, /gh issue list failed \(status null\)/);
});
