import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { LivePCM } from '../src/main/discord';
const require = createRequire(import.meta.url);
test('Worklet emits exact 20ms stereo signed PCM and clips samples', () => {
  let Processor: any; const messages: any[] = [];
  const sandbox = { AudioWorkletProcessor: class { port = { postMessage: (m: any) => messages.push(m) }; }, registerProcessor: (_: string, p: any) => { Processor = p; }, ArrayBuffer, DataView, Math };
  vm.runInNewContext(readFileSync('src/renderer/pcm-worklet.js', 'utf8'), sandbox);
  const processor = new Processor();
  for (let i = 0; i < 8; i++) processor.process([[new Float32Array(128).fill(2), new Float32Array(128).fill(-2)]], [[new Float32Array(128), new Float32Array(128)]]);
  assert.equal(messages.length, 1); assert.equal(messages[0].pcm.byteLength, 3840);
  const bytes = new DataView(messages[0].pcm); assert.equal(bytes.getInt16(0, true), 32767); assert.equal(bytes.getInt16(2, true), -32768);
});
test('Live PCM queue stays bounded under backpressure', () => {
  const stream = new LivePCM(); for (let i = 0; i < 5000; i++) stream.enqueue(Buffer.alloc(3840));
  assert.ok(stream.readableLength <= 3840 * 3); assert.ok(stream.dropped > 4900); stream.destroy();
});
test('Installed Opus encoder handles 48k stereo frame', () => {
  const Opus = require('opusscript'); const encoder = new Opus(48000, 2, Opus.Application.AUDIO);
  const encoded = encoder.encode(Buffer.alloc(3840), 960); assert.ok(encoded.length > 0); encoder.delete();
});
test('Installed DAVE native binding loads', () => { const dave = require('@snazzah/davey'); assert.equal(typeof dave.DAVESession, 'function'); });
