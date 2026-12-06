import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeKenkuStorage } from '../src/shared/kenku-storage';
test('Reverse transfer preserves settings, soundboards and metadata', () => {
  const oldRoot = { settings: JSON.stringify({ discordToken: 'MUST-STAY-LOCAL', volume: .5 }), bookmarks: JSON.stringify({ bookmarks: { byId: {}, allIds: [] } }), _persist: '{"version":4,"rehydrated":true}' };
  const incoming = { bookmarks: JSON.stringify({ bookmarks: { byId: { b: { id: 'b', title: 'Web', url: 'https://example.com', icon: '' } }, allIds: ['b'] } }) };
  const result = JSON.parse(mergeKenkuStorage('persist:root', JSON.stringify(oldRoot), JSON.stringify(incoming)));
  assert.equal(result.settings, oldRoot.settings); assert.equal(result._persist, oldRoot._persist);
  const items = JSON.parse(result.bookmarks).bookmarks; assert.equal(items.allIds.length, 1); assert.notEqual(items.allIds[0], 'b');
  const oldPlayer = { playlists: JSON.stringify({ playlists: { byId: {}, allIds: [] }, tracks: {} }), soundboards: '{"keep":"unchanged"}', _persist: '{"version":1,"rehydrated":true}' };
  const addPlayer = { playlists: JSON.stringify({ playlists: { byId: { p: { id: 'p', title: 'A', background: '', tracks: ['t'] } }, allIds: ['p'] }, tracks: { t: { id: 't', title: 'T', url: 'file://C:/a.mp3' } } }) };
  const updated = JSON.parse(mergeKenkuStorage('persist:player', JSON.stringify(oldPlayer), JSON.stringify(addPlayer)));
  assert.equal(updated.soundboards, oldPlayer.soundboards); assert.equal(updated._persist, oldPlayer._persist);
  const slice = JSON.parse(updated.playlists); const p = slice.playlists.byId[slice.playlists.allIds[0]]; assert.ok(slice.tracks[p.tracks[0]]);
});
test('Repeated reverse import appends without ID collisions', () => {
  const raw = JSON.stringify({ bookmarks: JSON.stringify({ bookmarks: { byId: { b: { id: 'b', title: 'Web', url: 'https://example.com', icon: '' } }, allIds: ['b'] } }) });
  const once = mergeKenkuStorage('persist:root', raw, raw); const twice = mergeKenkuStorage('persist:root', once, raw);
  const ids = JSON.parse(JSON.parse(twice).bookmarks).bookmarks.allIds; assert.equal(ids.length, 3); assert.equal(new Set(ids).size, 3);
});
