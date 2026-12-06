import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { localMedia } from '../src/main/local-media';

test('Serves the exact audio bytes requested during a seek', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'ldc-media-'));
  const file = path.join(folder, 'audio.mp3');
  const bytes = Buffer.from('0123456789');
  try {
    await writeFile(file, bytes);
    function request(range?: string, method = 'GET') {
      return localMedia(new Request('ldc-media://track/fixture', { method, headers: range ? { Range: range } : {} }), file);
    }
    const initial = await request('bytes=0-');
    assert.equal(initial.status, 206);
    assert.equal(initial.headers.get('Accept-Ranges'), 'bytes');
    assert.equal(initial.headers.get('Access-Control-Allow-Origin'), '*');
    assert.equal(initial.headers.get('Content-Type'), 'audio/mpeg');
    assert.deepEqual(Buffer.from(await initial.arrayBuffer()), bytes);

    for (const [range, start, end] of [['bytes=7-', 7, 9], ['bytes=2-4', 2, 4], ['bytes=-4', 6, 9], ['bytes=8-100', 8, 9]] as const) {
      const response = await request(range);
      assert.equal(response.status, 206);
      assert.equal(response.headers.get('Content-Range'), `bytes ${start}-${end}/10`);
      assert.equal(response.headers.get('Content-Length'), String(end - start + 1));
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes.subarray(start, end + 1));
    }

    const unsatisfiable = await request('bytes=10-');
    assert.equal(unsatisfiable.status, 416);
    assert.equal(unsatisfiable.headers.get('Content-Range'), 'bytes */10');
    const head = await request(undefined, 'HEAD');
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('Content-Length'), '10');
    assert.equal(head.body, null);
    const full = await request();
    assert.equal(full.status, 200);
    assert.deepEqual(Buffer.from(await full.arrayBuffer()), bytes);
  } finally { await rm(folder, { recursive: true, force: true }); }
});
