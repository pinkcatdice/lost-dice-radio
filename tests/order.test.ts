import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adjacentIndex, moveRelative } from '../src/shared/order';
import { librarySchema, mergeLibraries, orderedRoot, rootKey } from '../src/shared/library';

test('Inserts above or below the target in either drag direction', () => {
  const original = ['a', 'b', 'c', 'd'];
  const key = (item: string) => item;
  assert.deepEqual(moveRelative(original, key, 'a', 'c', 'before'), ['b', 'a', 'c', 'd']);
  assert.deepEqual(moveRelative(original, key, 'a', 'c', 'after'), ['b', 'c', 'a', 'd']);
  assert.deepEqual(moveRelative(original, key, 'd', 'b', 'before'), ['a', 'd', 'b', 'c']);
  assert.deepEqual(moveRelative(original, key, 'd', 'b', 'after'), ['a', 'b', 'd', 'c']);
  assert.equal(moveRelative(original, key, 'b', 'a', 'after'), undefined);
  assert.equal(moveRelative(original, key, 'b', 'missing', 'after'), undefined);
  assert.deepEqual(original, ['a', 'b', 'c', 'd']);
});

test('Root order keeps folders and playlists mixed and remaps imported references', () => {
  const input = librarySchema.parse({ version: 1, folders: [{ id: 'f', title: 'Folder', color: '#aa66ff' }], bookmarks: [], playlists: [
    { id: 'p', title: 'Playlist', tracks: [] }, { id: 'nested', title: 'Nested', tracks: [], folderId: 'f' }
  ], rootOrder: [{ kind: 'playlist', id: 'p' }, { kind: 'playlist', id: 'p' }, { kind: 'playlist', id: 'nested' }] });
  assert.deepEqual(orderedRoot(input).map(rootKey), ['playlist:p', 'folder:f']);
  const combined = mergeLibraries(input, input);
  const order = orderedRoot(JSON.parse(JSON.stringify(combined)));
  assert.deepEqual(order.map(entry => entry.kind), ['playlist', 'folder', 'playlist', 'folder']);
  assert.equal(new Set(order.map(rootKey)).size, 4);
  assert.equal(combined.playlists[3].folderId, order[3].id);
  assert.equal(combined.folders?.find(folder => folder.id === order[3].id)?.color, '#aa66ff');
});

test('Repeats the same ordered list at its own boundaries', () => {
  assert.equal(adjacentIndex(1, 3, 1, false), 2);
  assert.equal(adjacentIndex(2, 3, 1, false), undefined);
  assert.equal(adjacentIndex(2, 3, 1, true), 0);
  assert.equal(adjacentIndex(0, 3, -1, true), 2);
  assert.equal(adjacentIndex(0, 1, 1, true), 0);
  assert.equal(adjacentIndex(-1, 0, 1, true), undefined);
  assert.equal(adjacentIndex(2, 3, 1, true, index => index !== 0), 1);
  assert.equal(adjacentIndex(0, 3, 1, false, index => index !== 1), 2);
  assert.equal(adjacentIndex(2, 3, 1, true, () => false), undefined);
});
