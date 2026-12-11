import { z } from 'zod';

const id = z.string().min(1).max(180).refine(v => !['__proto__', 'constructor', 'prototype'].includes(v), 'Недопустимый ID');
const title = z.string().min(1).max(500);
export const webURL = z.string().max(8192).refine(v => {
  try { const u = new URL(v); return ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password; } catch { return false; }
}, 'Нужен адрес http:// или https:// без пароля');
export const mediaURL = z.string().max(8192).refine(v => {
  if (webURL.safeParse(v).success) return true;
  try {
    const url = new URL(v);
    const pathname = decodeURIComponent(url.pathname);
    return url.protocol === 'file:' && !url.hostname && !url.search && !url.hash &&
      /^\/[^/]/.test(pathname) && !/[\\\0]/.test(pathname) && !/%(?:2f|5c)/i.test(url.pathname) &&
      /\.(mp3|wav|ogg|opus|flac|m4a|aac|webm|mp4)$/i.test(pathname);
  } catch { return false; }
}, 'Неподдерживаемый адрес аудио (сетевые файловые пути запрещены)');
export const trackSchema = z.object({ id, title, url: mediaURL, kind: z.enum(['file', 'web']) }).refine(t => (t.kind === 'file') === t.url.startsWith('file:'), 'Тип источника не соответствует адресу');
const color = z.string().regex(/^#[0-9a-f]{6}$/i).optional();
export const playlistSchema = z.object({ id, title, background: z.string().max(1000).default(''), tracks: z.array(trackSchema).max(10000), color, folderId: id.optional() });
export const bookmarkSchema = z.object({ id, title, url: webURL, icon: z.string().max(8192).default('') });
const rootEntrySchema = z.object({ kind: z.enum(['folder', 'playlist']), id });
export const librarySchema = z.object({ version: z.literal(1), playlists: z.array(playlistSchema).max(1000), bookmarks: z.array(bookmarkSchema).max(10000), folders: z.array(z.object({ id, title, color })).max(1000).optional(), rootOrder: z.array(rootEntrySchema).max(2000).optional() }).superRefine((v, ctx) => {
  const folders = new Set(v.folders?.map(folder => folder.id));
  for (const ids of [v.playlists.map(p => p.id), v.bookmarks.map(b => b.id), v.playlists.flatMap(p => p.tracks.map(t => t.id)), v.folders?.map(folder => folder.id) ?? []]) {
    if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', message: 'Повторяющиеся ID' });
  }
  if (v.playlists.some(p => p.folderId && !folders.has(p.folderId))) ctx.addIssue({ code: 'custom', message: 'Папка плейлиста не найдена' });
});
export type Library = z.infer<typeof librarySchema>;
export type Track = z.infer<typeof trackSchema>;
export type RootEntry = z.infer<typeof rootEntrySchema>;
export const emptyLibrary = (): Library => ({ version: 1, playlists: [], bookmarks: [] });

export const rootKey = (entry: RootEntry) => `${entry.kind}:${entry.id}`;
export function orderedRoot(library: Library): RootEntry[] {
  const folders = (library.folders ?? []).map(({ id }): RootEntry => ({ kind: 'folder', id }));
  const playlists = library.playlists.filter(playlist => !playlist.folderId).map(({ id }): RootEntry => ({ kind: 'playlist', id }));
  const available = new Map([...folders, ...playlists].map(entry => [rootKey(entry), entry]));
  const ordered: RootEntry[] = [];
  for (const entry of library.rootOrder ?? []) {
    if (available.delete(rootKey(entry))) ordered.push(entry);
  }
  return [...ordered, ...available.values()];
}

function decoded(v: unknown): any { return typeof v === 'string' ? JSON.parse(v) : v; }
function table(v: any, entity: z.ZodTypeAny): any[] {
  const t = z.object({ byId: z.record(id, entity), allIds: z.array(id).max(10000) }).parse(v);
  if (new Set(t.allIds).size !== t.allIds.length) throw Error('Повторяющиеся ID Kenku');
  return t.allIds.map(key => { const item = t.byId[key] as any; if (!item || item.id !== key) throw Error('Повреждённая ссылка Kenku'); return item; });
}
const kenkuTrack = z.object({ id, title, url: mediaURL });
const kenkuPlaylist = z.object({ id, title, background: z.string().max(1000), tracks: z.array(id).max(10000) });

/** Reads actual Redux Persist slices. The wrapper is our transfer envelope, not a Kenku export format. */
export function importLibrary(input: unknown): { library: Library; warnings: string[] } {
  let data = decoded(input);
  if (data?.version === 1 && Array.isArray(data.playlists)) return { library: librarySchema.parse(data), warnings: [] };
  const library = emptyLibrary();
  const warnings: string[] = [];
  let found = false;
  const player = decoded(data?.['persist:player'] ?? data?.player ?? (data?.playlists ? data : undefined));
  const root = decoded(data?.['persist:root'] ?? data?.root ?? (data?.bookmarks ? data : undefined));
  if (player?.playlists) {
    found = true;
    const slice = decoded(player.playlists);
    const tracks = z.record(id, kenkuTrack).parse(slice.tracks);
    library.playlists = table(slice.playlists, kenkuPlaylist).map(p => ({ ...p, tracks: p.tracks.map((key: string) => {
      const t = tracks[key];
      if (!t || t.id !== key) throw Error('Трек Kenku не найден');
      // Give shared Kenku tracks distinct identities in our per-playlist model.
      return { ...t, id: crypto.randomUUID(), kind: t.url.startsWith('file:') ? 'file' : 'web' };
    }) }));
    if (player.soundboards) warnings.push('Soundboards не переносятся: импортированы только плейлисты.');
  }
  if (root?.bookmarks) {
    found = true;
    library.bookmarks = table(decoded(root.bookmarks).bookmarks, bookmarkSchema);
  }
  if (!found) throw Error('Формат не распознан. Нужен JSON Lost Dice или срезы persist:player / persist:root Kenku.');
  return { library: librarySchema.parse(library), warnings };
}

export function exportKenku(input: Library): { data: Record<string, string>; warnings: string[] } {
  const library = librarySchema.parse(input); // Whitelist fields; never export arbitrary settings.
  const byId: Record<string, unknown> = Object.create(null);
  const tracks: Record<string, unknown> = Object.create(null);
  const bookmarks: Record<string, unknown> = Object.create(null);
  let webTracks = 0;
  for (const p of library.playlists) {
    const ids: string[] = [];
    for (const t of p.tracks) {
      if (t.kind === 'web') { // Kenku's file player cannot turn a YouTube page into audio.
        const bookmarkId = library.bookmarks.some(b => b.id === t.id) ? crypto.randomUUID() : t.id;
        bookmarks[bookmarkId] = { id: bookmarkId, title: t.title, url: t.url, icon: '' }; webTracks++; continue;
      }
      tracks[t.id] = { id: t.id, title: t.title, url: t.url }; ids.push(t.id);
    }
    byId[p.id] = { id: p.id, title: p.title, background: p.background, tracks: ids };
  }
  for (const b of library.bookmarks) bookmarks[b.id] = b;
  const warnings = [];
  if (webTracks) warnings.push(`Веб-треки (${webTracks}) перенесены в закладки: проигрыватель Kenku не воспроизводит YouTube-страницы как файлы.`);
  if (library.folders?.length || library.playlists.some(p => p.color)) warnings.push('Цвета и папки сохраняются в экспорте Lost Dice, а в Kenku плейлисты будут в общем списке.');
  return { data: {
    'persist:player': JSON.stringify({ playlists: JSON.stringify({ playlists: { byId, allIds: library.playlists.map(p => p.id) }, tracks }), _persist: JSON.stringify({ version: 1, rehydrated: true }) }),
    'persist:root': JSON.stringify({ bookmarks: JSON.stringify({ bookmarks: { byId: bookmarks, allIds: Object.keys(bookmarks) } }), _persist: JSON.stringify({ version: 4, rehydrated: true }) })
  }, warnings };
}

export function mergeLibraries(base: Library, incoming: Library): Library {
  // New IDs avoid overwriting existing user data on repeated imports.
  const folderIds = new Map(incoming.folders?.map(folder => [folder.id, crypto.randomUUID()]));
  const playlistIds = new Map(incoming.playlists.map(playlist => [playlist.id, crypto.randomUUID()]));
  const folders = [...base.folders ?? [], ...(incoming.folders ?? []).map(folder => ({ ...folder, id: folderIds.get(folder.id)! }))];
  return librarySchema.parse({
    version: 1,
    folders,
    ...(base.rootOrder || incoming.rootOrder ? {
      rootOrder: [...orderedRoot(base), ...orderedRoot(incoming).map(entry => ({
        kind: entry.kind, id: (entry.kind === 'folder' ? folderIds : playlistIds).get(entry.id)!
      }))]
    } : {}),
    playlists: [...base.playlists, ...incoming.playlists.map(p => ({
      ...p, id: playlistIds.get(p.id)!, folderId: p.folderId ? folderIds.get(p.folderId) : undefined,
      tracks: p.tracks.map(t => ({ ...t, id: crypto.randomUUID() }))
    }))],
    bookmarks: [...base.bookmarks, ...incoming.bookmarks.map(b => ({ ...b, id: crypto.randomUUID() }))]
  });
}
