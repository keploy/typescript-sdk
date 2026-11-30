import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const childProcess = require('node:child_process');
const axios = require('axios');

async function runKeploy(port) {
  const originalSpawn = childProcess.spawn;
  const originalCreate = axios.create;
  const originalSetTimeout = globalThis.setTimeout;
  const commands = [];
  const urls = [];
  const callbacks = [];
  const runDir = mkdtempSync(join(tmpdir(), 'keploy-port-'));
  const report = join(runDir, 'keploy', 'reports', 'run-1', 'set-1-report.yaml');
  mkdirSync(join(runDir, 'keploy', 'reports', 'run-1'), { recursive: true });
  writeFileSync(report, '');

  childProcess.spawn = (command) => {
    commands.push(command);
    const process = new EventEmitter();
    process.stdout = new EventEmitter();
    process.stderr = new EventEmitter();
    return process;
  };
  axios.create = ({ baseURL }) => {
    urls.push(baseURL);
    return {
      post: async (_path, { query }) => {
        const data = query === '{ testSets }' ? { testSets: ['set-1'] }
          : query.includes('startHooks') ? { startHooks: { appId: '1', testRunId: 'run-1' } }
          : query.includes('runTestSet') ? { runTestSet: true }
          : query.includes('startApp') ? { startApp: true }
          : query.includes('testSetStatus') ? { testSetStatus: { status: 'PASSED' } }
          : query.includes('stopApp') ? { stopApp: true }
          : { stopHooks: true };
        return { status: 200, data: { data } };
      },
    };
  };
  globalThis.setTimeout = (callback, _delay, ...args) => originalSetTimeout(callback, 0, ...args);

  try {
    const { Test } = require('../dist/keployCli.js');
    await Test('npm start', { delay: 0, debug: false, port, path: runDir }, (err, result) => {
      callbacks.push({ err, result });
    });
    return { commands, urls, callbacks };
  } finally {
    childProcess.spawn = originalSpawn;
    axios.create = originalCreate;
    globalThis.setTimeout = originalSetTimeout;
    rmSync(runDir, { recursive: true, force: true });
  }
}

test('Test uses the configured port for the Keploy process and GraphQL client', async () => {
  const { commands, urls, callbacks } = await runKeploy(7211);

  assert.match(commands[0], /--port 7211/);
  assert.ok(urls.length > 1);
  assert.ok(urls.every((url) => url === 'http://localhost:7211/query'));
  assert.deepEqual(callbacks, [{ err: null, result: true }]);
});

test('Test uses the default Keploy port when the configured port is undefined or 0', async () => {
  for (const port of [undefined, 0]) {
    const { commands, urls, callbacks } = await runKeploy(port);

    assert.match(commands[0], /--port 6789/);
    assert.ok(urls.length > 1);
    assert.ok(urls.every((url) => url === 'http://localhost:6789/query'));
    assert.deepEqual(callbacks, [{ err: null, result: true }]);
  }
});

test('Test rejects invalid ports before starting Keploy', async () => {
  for (const port of [-1, 65536, 1.5, NaN, '', false, null, '7211; echo injected']) {
    const { commands, urls, callbacks } = await runKeploy(port);

    assert.deepEqual(commands, []);
    assert.deepEqual(urls, []);
    assert.equal(callbacks.length, 1);
    assert.match(callbacks[0].err.message, /port must be an integer between 1 and 65535/);
    assert.equal(callbacks[0].result, false);
  }
});
