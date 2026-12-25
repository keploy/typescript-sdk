// Rows for the dedup middleware's use of the app's coverage counts
// (global.__coverage__, which nyc writes its report from when the app exits):
// it reads each request's lines from them and leaves them as they are.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);

test('the middleware leaves the coverage counts as the app made them', (t) => {
  // The middleware writes dedupData.yaml to the working directory.
  const cwd = process.cwd();
  const work = mkdtempSync(join(tmpdir(), 'sdk-dedup-'));
  process.chdir(work);
  t.after(() => {
    process.chdir(cwd);
    rmSync(work, { recursive: true, force: true });
    delete global.__coverage__;
  });

  const line = (n) => ({ start: { line: n, column: 0 }, end: { line: n, column: 1 } });
  // Statement 0 runs once, as the app starts; 1 is route a, 2 is route b.
  const counts = { 0: 1, 1: 0, 2: 0 };
  global.__coverage__ = { 'app.js': { statementMap: { 0: line(1), 1: line(2), 2: line(3) }, s: counts } };

  const handle = require('../dist/v2/dedup/middleware.js')();
  const request = (id, statement) => {
    const headers = { 'KEPLOY-TEST-ID': id, 'KEPLOY-TEST-SET-ID': 'test-set-0' };
    const res = new EventEmitter();
    handle({ get: (name) => headers[name] }, res, () => { counts[statement]++; });
    res.emit('finish');
  };
  request('test-1', 1);
  request('test-2', 2);
  request('test-3', 2);
  request('test-4', 1);

  // Every hit is still counted, so a report made now shows each line as run.
  assert.deepEqual(counts, { 0: 1, 1: 2, 2: 2 });

  // Each entry holds the lines its own request ran. The first also holds
  // those that ran as the app started.
  const entry = (id, lines) => `- id: test-set-0/${id}\n  executedLinesByFile:\n    app.js:\n${lines.map((n) => `      - ${n}\n`).join('')}`;
  assert.equal(
    readFileSync(join(work, 'dedupData.yaml'), 'utf8'),
    entry('test-1', [1, 2]) + entry('test-2', [3]) + entry('test-3', [3]) + entry('test-4', [2]),
  );
});
