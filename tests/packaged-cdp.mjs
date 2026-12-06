import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const folder = path.resolve('test-results', 'packaged-cdp'); await mkdir(folder, { recursive: true });
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(path.resolve('release/win-unpacked/Lost Dice Radio.exe'), ['--inspect=0', '--remote-debugging-port=0', `--user-data-dir=${path.join(folder, 'profile')}`], { env, windowsHide: true });
let stderr = ''; child.stderr.on('data', b => { stderr += b.toString(); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let browser; let ws;
const report = {};
try {
  for (let i = 0; i < 100 && !stderr.includes('DevTools listening on'); i++) await sleep(100);
  const endpoint = /DevTools listening on (ws:\/\/\S+)/.exec(stderr)?.[1];
  if (!endpoint) throw Error(stderr);
  browser = await chromium.connectOverCDP(endpoint);
  const pages = browser.contexts().flatMap(c => c.pages());
  report.pages = pages.map(p => p.url());
  const ui = pages.find(p => p.url().endsWith('/index.html'));
  if (!ui) throw Error('No application page');
  await ui.locator('#create-playlist').waitFor({ timeout: 10000 });
  await ui.screenshot({ path: path.join(folder, 'app.png'), scale: 'css' });
  const inspector = /Debugger listening on (ws:\/\/\S+)/.exec(stderr)?.[1];
  ws = new WebSocket(inspector); await new Promise((resolve,reject) => { ws.onopen = resolve; ws.onerror = reject; });
  const response = new Promise(resolve => { ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id === 1) resolve(m); }; });
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: `(() => { const r = process.mainModule.require.bind(process.mainModule); const e = r('electron'); const O = r('opusscript'); const enc = new O(48000,2,O.Application.AUDIO); const size = enc.encode(Buffer.alloc(3840),960).length; enc.delete(); return {packaged:e.app.isPackaged,dave:typeof r('@snazzah/davey').DAVESession,opusPacketBytes:size,secureStorage:e.safeStorage.isEncryptionAvailable(),electron:process.versions.electron}; })()`, returnByValue: true } }));
  const result = await Promise.race([response, sleep(10000).then(() => { throw Error('Inspector timeout'); })]); report.runtime = result;
  if (result.result?.exceptionDetails) throw Error('Packaged dependency check failed');
  assert.equal(result.result.result.value.packaged, true);
  assert.equal(result.result.result.value.dave, 'function');
  assert.ok(result.result.result.value.opusPacketBytes > 0);
  report.result = 'passed';
} catch (e) { report.result = 'failed'; report.error = e.message; report.stderr = stderr; process.exitCode = 1; }
finally { ws?.close(); await browser?.close(); child.kill(); await writeFile(path.join(folder, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2)); }
