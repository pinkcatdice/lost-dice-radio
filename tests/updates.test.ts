import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import type { AppUpdater } from 'electron-updater';
import { createUpdates } from '../src/main/updates';
import type { UpdateStatus } from '../src/shared/api';

test('Download and restart require separate user actions and can be retried', async () => {
  const candidate = { isUpdateAvailable: true, updateInfo: { version: '0.8.1' } };
  let downloadFails = true;
  const installerCalls: boolean[][] = [];
  const updater = Object.assign(new EventEmitter(), {
    checkForUpdates: async () => candidate,
    downloadUpdate: async () => {
      updater.emit('download-progress', { percent: 43.2 });
      if (downloadFails) throw Error('Download failed');
    },
    quitAndInstall: (...flags: boolean[]) => installerCalls.push(flags)
  });
  const statuses: UpdateStatus[] = [];
  const installing: boolean[] = [];
  const options = updater as unknown as AppUpdater;
  const updates = createUpdates(options, status => statuses.push(status), state => installing.push(state));
  await updates.check();
  assert.equal(options.autoDownload, false);
  assert.equal(options.autoInstallOnAppQuit, false);
  assert.deepEqual(statuses, [{ state: 'available', version: '0.8.1' }]);
  updates.install();
  assert.equal(installerCalls.length, 0);
  await updates.download();
  assert.deepEqual(statuses.at(-2), { state: 'downloading', version: '0.8.1', percent: 43 });
  assert.deepEqual(updates.current(), { state: 'available', version: '0.8.1', failed: true });
  downloadFails = false;
  await updates.download();
  assert.deepEqual(updates.current(), { state: 'ready', version: '0.8.1' });
  assert.equal(installerCalls.length, 0);
  updates.install();
  updates.install();
  assert.deepEqual(installerCalls, [[true, true]]);
  updater.emit('error', new Error('Installer unavailable'));
  assert.deepEqual(installing, [true, false]);
  assert.deepEqual(updates.current(), { state: 'ready', version: '0.8.1', failed: true });
  updates.install();
  assert.equal(installerCalls.length, 2);
});
