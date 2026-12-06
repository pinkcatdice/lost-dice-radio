import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Storage } from '../src/main/storage';

test('Loads an empty or saved library and can retry after invalid data', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'ldc-startup-'));
  const profile = path.join(directory, 'profile');
  const file = path.join(profile, 'library.json');
  const firstRun = new Storage(profile);
  const saved = {
    version: 1,
    folders: [{ id: 'folder', title: 'Музыка' }],
    playlists: [{ id: 'playlist', title: 'Таверна', background: '', color: '#f1a9fd', folderId: 'folder', tracks: [
      { id: 'local', title: 'Аудио', url: 'file:///C:/music/tavern.mp3', kind: 'file' },
      { id: 'link', title: 'Видео', url: 'https://example.invalid/video', kind: 'web' }
    ] }],
    bookmarks: [{ id: 'bookmark', title: 'Сайт', url: 'https://example.invalid', icon: '' }]
  };
  try {
    assert.equal(await firstRun.init(), null);
    assert.deepEqual(firstRun.library, { version: 1, playlists: [], bookmarks: [] });
    const invalid = '{"version":1,"playlists":[';
    await writeFile(file, invalid);
    const returning = new Storage(profile);
    assert.equal(await returning.init(), 'invalid-library');
    assert.equal(await readFile(file, 'utf8'), invalid);
    await writeFile(file, JSON.stringify(saved));
    assert.equal(await returning.init(), null);
    assert.deepEqual(returning.library, saved);
    assert.equal(await new Storage(file).init(), 'data-unavailable');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

