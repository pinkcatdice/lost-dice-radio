import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyLibrary, exportKenku, importLibrary, librarySchema, mergeLibraries, webURL, type Library } from '../src/shared/library';
// Fixture follows the inspected Kenku 1.5.5 reducers and Redux Persist serializer,
// not a file alleged to have come from a nonexistent official Export menu.
const tracks = { t1: { id: 't1', title: 'Лес', url: 'file:///C:/Music/%D0%9B%D0%B5%D1%81.mp3' }, t2: { id: 't2', title: 'Дождь', url: 'file:///C:/Music/Rain.wav' } };
const playlists = { playlists: { byId: { p1: { id: 'p1', title: 'Приключение', background: 'forest', tracks: ['t2', 't1'] } }, allIds: ['p1'] }, tracks };
const bookmarks = { bookmarks: { byId: { b1: { id: 'b1', title: 'Музыка', url: 'https://www.youtube.com/playlist?list=abc', icon: '' } }, allIds: ['b1'] } };
const fixture = { 'persist:player': JSON.stringify({ playlists: JSON.stringify(playlists), soundboards: '{}', _persist: '{"version":1,"rehydrated":true}' }), 'persist:root': JSON.stringify({ bookmarks: JSON.stringify(bookmarks), settings: JSON.stringify({ discordToken: 'SECRET-NEVER-EXPORT' }), _persist: '{"version":4,"rehydrated":true}' }) };
test('Reads actual Kenku nested serializer and track order', () => {
  const result = importLibrary(fixture);
  assert.equal(result.library.playlists[0].title, 'Приключение');
  assert.deepEqual(result.library.playlists[0].tracks.map(t => t.title), ['Дождь', 'Лес']);
  assert.equal(result.library.bookmarks[0].url, bookmarks.bookmarks.byId.b1.url);
  assert.equal(result.warnings.length, 1);
  assert.ok(!JSON.stringify(result).includes('SECRET'));
});
test('Accepts separate persist:player and persist:root payloads', () => {
  assert.equal(importLibrary(fixture['persist:player']).library.playlists.length, 1);
  assert.equal(importLibrary(fixture['persist:root']).library.bookmarks.length, 1);
});
test('Kenku export has nested strings and expected reducer schema, no settings', () => {
  const lib = importLibrary(fixture).library;
  const { data } = exportKenku(lib);
  const p = JSON.parse(data['persist:player']);
  assert.equal(typeof p.playlists, 'string');
  assert.equal(JSON.parse(p.playlists).playlists.byId.p1.background, 'forest');
  assert.equal(JSON.parse(p._persist).version, 1);
  assert.ok(!('settings' in JSON.parse(data['persist:root'])));
  const round = importLibrary(data).library;
  assert.deepEqual(round.playlists[0].tracks.map(t => t.url), lib.playlists[0].tracks.map(t => t.url));
  assert.deepEqual(round.bookmarks, lib.bookmarks);
});
test('Web tracks export as bookmarks with explicit warning', () => {
  const lib = importLibrary(fixture).library;
  lib.playlists[0].tracks.push({ id: 'youtube', title: 'Web', url: 'https://www.youtube.com/watch?v=123', kind: 'web' });
  const result = exportKenku(lib); const round = importLibrary(result.data).library;
  assert.equal(result.warnings.length, 1); assert.equal(round.playlists[0].tracks.length, 2); assert.equal(round.bookmarks.length, 2);
});
test('Own format is lossless and strips unknown settings', () => {
  const lib = importLibrary(fixture).library;
  assert.deepEqual(importLibrary(JSON.stringify(lib)).library, lib);
  const stripped = librarySchema.parse({ ...lib, token: 'SECRET', settings: { token: 'SECRET' } });
  assert.ok(!JSON.stringify(stripped).includes('SECRET'));
});
test('Merges without overwriting IDs or data', () => {
  const lib = importLibrary(fixture).library; const merged = mergeLibraries(lib, lib);
  assert.equal(merged.playlists.length, 2); assert.notEqual(merged.playlists[0].id, merged.playlists[1].id);
  assert.notEqual(merged.playlists[0].tracks[0].id, merged.playlists[1].tracks[0].id);
});
test('Rejects scripts, credentials, UNC, arbitrary files and malformed JSON', () => {
  for (const url of ['javascript:alert(1)', 'file:///C:/a.txt', 'file://server/a.mp3', 'file:////server/audio.wav', 'file:///%2Fserver/a.mp3', 'file:///Users/test/a%00.mp3', 'https://user:password@site.com']) {
    const lib: Library = { version: 1, playlists: [{ id: 'p', title: 'P', background: '', tracks: [{ id: 't', title: 'T', kind: 'file', url }] }], bookmarks: [] };
    assert.throws(() => importLibrary(lib));
  }
  assert.throws(() => importLibrary('{')); assert.throws(() => importLibrary({ nonsense: true }));
  assert.equal(webURL.safeParse('file:///C:/music.mp3').success, false);
});
test('Preserves local macOS audio paths and escaped characters during import and export', () => {
  const lib = importLibrary(fixture).library;
  const url = 'file:///Users/test/Music/Lost%20Dice%20%231.wav';
  lib.playlists[0].tracks[0].url = url;
  assert.equal(importLibrary(JSON.stringify(lib)).library.playlists[0].tracks[0].url, url);
  assert.equal(importLibrary(exportKenku(lib).data).library.playlists[0].tracks[0].url, url);
});
test('Rejects dangling Kenku references and duplicate IDs', () => {
  const invalid = structuredClone(playlists); invalid.playlists.byId.p1.tracks = ['missing'];
  assert.throws(() => importLibrary({ playlists: invalid }));
  const lib = importLibrary(fixture).library; lib.bookmarks.push(lib.bookmarks[0]);
  assert.throws(() => librarySchema.parse(lib));
});
test('Rejects prototype keys', () => {
  const bad = JSON.parse('{"bookmarks":{"bookmarks":{"allIds":["__proto__"],"byId":{"__proto__":{"id":"__proto__","title":"bad","url":"https://example.com","icon":""}}}}}');
  assert.throws(() => importLibrary(bad)); assert.equal(({} as any).polluted, undefined);
});
test('Empty collections can be transferred', () => assert.deepEqual(importLibrary(exportKenku(emptyLibrary()).data).library, emptyLibrary()));
test('Accepts the exact two-slash Windows file URL produced by Kenku encodeFilePath', () => {
  const data = structuredClone(playlists); data.tracks.t1.url = 'file://C:/Music/%D0%9B%D0%B5%D1%81%20%231.mp3';
  assert.equal(importLibrary({ playlists: data }).library.playlists[0].tracks[1].url, data.tracks.t1.url);
});
test('Web-track ID colliding with a bookmark does not lose data during export', () => {
  const lib = importLibrary(fixture).library;
  lib.playlists[0].tracks.push({ id: lib.bookmarks[0].id, kind: 'web', title: 'Second', url: 'https://example.com' });
  assert.equal(importLibrary(exportKenku(lib).data).library.bookmarks.length, 2);
});
test('Playlist folders and colors survive JSON transfer and get remapped on merge', () => {
  const root = importLibrary(fixture).library;
  const lib: Library = { ...root, folders: [{ id: 'game', title: 'Кампания' }], playlists: [{ ...root.playlists[0], color: '#f1a9fd', folderId: 'game' }] };
  assert.deepEqual(importLibrary(JSON.stringify(lib)).library, lib);
  const merged = mergeLibraries(lib, lib);
  assert.equal(merged.folders?.length, 2);
  assert.notEqual(merged.playlists[0].folderId, merged.playlists[1].folderId);
  assert.equal(merged.playlists[1].folderId, merged.folders?.[1].id);
  assert.equal(merged.playlists[1].color, '#f1a9fd');
  assert.equal(exportKenku(lib).warnings.length, 1);
  assert.throws(() => librarySchema.parse({ ...lib, folders: [] }));
  assert.throws(() => librarySchema.parse({ ...lib, playlists: [{ ...lib.playlists[0], color: 'red; display:none' }] }));
});
