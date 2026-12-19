'use strict';

// Preload (`node --require`) for the process-level tests of scripts/ci/report-nightly-red.js
// (M10.7 — docs/superpowers/specs/2026-12-14-m10.7-nightly-triage-v2-design.md §6): replaces
// child_process.spawnSync, so the real script file runs without a real `gh` or the network, on
// Windows and ubuntu alike (spawnSync without a shell does not find a .cmd stub on Windows).
// GH_STUB_LOG: file that gets one JSON argv per call. GH_STUB_REPLIES: JSON { list, rest } of
// { status, stdout }. Every other way to start a process throws.

const fs = require('node:fs');
const childProcess = /** @type {any} */ (require('node:child_process'));

for (const name of ['spawn', 'exec', 'execFile', 'execSync', 'execFileSync', 'fork']) {
  childProcess[name] = () => { throw new Error(`ghSpawnStub: unexpected child_process.${name}`); };
}

/** @param {string} command @param {string[]} args */
childProcess.spawnSync = (command, args) => {
  const { GH_STUB_LOG: log, GH_STUB_REPLIES: replies } = process.env;
  if (!log || !replies) throw new Error('ghSpawnStub: GH_STUB_LOG/GH_STUB_REPLIES missing');
  fs.appendFileSync(log, `${JSON.stringify([command, ...args])}\n`);
  const { list, rest } = JSON.parse(replies);
  return args[0] === 'issue' && args[1] === 'list' ? list : rest;
};
