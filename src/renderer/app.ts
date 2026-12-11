import type { API, AmbientPalette, BrowserSelection, BrowserTab, BrowserTabId, Choice, TabSource, VoiceTarget } from '../shared/api';
import { emptyLibrary, webURL, librarySchema, orderedRoot, rootKey, type Library, type RootEntry, type Track } from '../shared/library';
import { adjacentIndex, moveRelative, type Edge } from '../shared/order';
import { rutubeVideo, videoStartTime, youtubeThumbnail, youtubeVideo } from '../shared/video';
import { AudioEngine, isInterrupted } from './audio';
import { focusSortedItem, playlistDropZone, sortableRow, trackDropZone } from './sortable';
const api: API = window.radio;
const audio = new AudioEngine();
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id)! as T;
const input = (id: string) => $<HTMLInputElement>(id);
const button = (id: string) => $<HTMLButtonElement>(id);
const select = (id: string) => $<HTMLSelectElement>(id);
let library: Library = emptyLibrary();
let selected: string | undefined;
let openFolder: string | undefined;
let playing: string | undefined;
let playingPlaylist: string | undefined;
let playingQueueEntry: string | undefined;
type QueueEntry = { id: string; trackId: string };
type Playable = { playlist: Library['playlists'][number]; track: Track; queueId?: string };
let queue: QueueEntry[] = [];
let queueRepeat = false;
const pages = ['library', 'browser', 'bookmarks'] as const;
let page: typeof pages[number] = 'library';
let opened = false;
let currentURL = '';
let currentTitle = '';
let repeat = localStorage.getItem('repeat-playlist') === 'on';
let repeatOne = localStorage.getItem('repeat-one') === 'on';
const webPreloadSeconds = 30;
let fadeSeconds = 2;
let browserSource: BrowserSelection = 'browser';
let browserTabs: BrowserTab[] = [{ id: 'browser', title: '', url: '', loading: false }];
let playbackSource: number | undefined;
let browserReady = false;
let browserSoundEnabled = localStorage.getItem('browser-sound') !== 'off';
let browserCapturePending: BrowserTabId | undefined;
let browserSoundError: BrowserTabId | undefined;
let suppressBrowserCapture = false;
let requestId = 0;
let pendingTrack: string | undefined;
let pendingQueueEntry: string | undefined;
let pendingAutomatic = false;
let triedBeforeEnd: string | undefined;
const failedAfterEnd = new Set<string>();
let seekPreview: number | undefined;
let seekRequest = 0;
let seekSource: HTMLAudioElement | TabSource | undefined;
let toastTimer: ReturnType<typeof setTimeout>;
function toast(message: string) { $('toast').textContent = message; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 9000); }
async function run(fn: () => unknown) { try { await fn(); } catch (error) { toast(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : 'Не удалось выполнить действие'); } }
function click(id: string, fn: () => unknown) { $(id).addEventListener('click', () => void run(fn)); }
click('window-minimize', () => api.windowAction('minimize'));
click('window-maximize', () => api.windowAction('toggle-maximize'));
click('window-close', () => api.windowAction('close'));
api.onWindowState(expanded => {
  const maximize = button('window-maximize');
  const label = expanded ? 'Восстановить окно' : 'Развернуть';
  maximize.toggleAttribute('data-expanded', expanded);
  maximize.title = label;
  maximize.setAttribute('aria-label', label);
});
let updateReady = false;
api.onUpdate(update => {
  $('update-banner').hidden = update.state === 'idle';
  if (update.state === 'idle') return;
  const action = button('update-action');
  const progress = $<HTMLProgressElement>('update-progress');
  const downloading = update.state === 'downloading';
  updateReady = update.state === 'ready';
  action.hidden = downloading;
  action.textContent = updateReady ? 'Установить и перезапустить' : 'Обновить приложение';
  progress.hidden = !downloading;
  if (downloading) progress.value = update.percent;
  const message = downloading ? 'Загружается обновление'
    : updateReady ? update.failed ? 'Установка не началась. Попробуйте ещё раз.' : `Версия ${update.version} готова к установке`
    : update.failed ? 'Обновление не загрузилось. Попробуйте ещё раз.' : `Доступна версия ${update.version}`;
  if ($('update-message').textContent !== message) $('update-message').textContent = message;
});
click('update-action', () => updateReady ? api.installUpdate() : api.downloadUpdate());
function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') { const e = document.createElement(tag); e.className = className; e.textContent = text; return e; }
function smallButton(text: string, title: string, fn: () => unknown, className = '') {
  const b = el('button', className, text);
  b.title = title;
  b.setAttribute('aria-label', title);
  b.onclick = () => void run(fn);
  return b;
}
function itemMenu(label: string, ...actions: HTMLButtonElement[]) {
  const menu = el('details', 'action-menu');
  const trigger = el('summary');
  trigger.title = label;
  trigger.setAttribute('aria-label', label);
  const content = el('div', 'menu-content');
  content.append(...actions);
  menu.append(trigger, content);
  return menu;
}
function closeMenus(except?: Element) {
  document.querySelectorAll<HTMLDetailsElement>('.action-menu[open]').forEach(menu => {
    if (menu !== except) menu.open = false;
  });
}
function positionMenu(menu: HTMLDetailsElement) {
  const container = menu.closest('.collection-page');
  const content = menu.querySelector<HTMLElement>('.menu-content');
  if (!menu.open || !container || !content) return;
  const viewport = container.getBoundingClientRect();
  const anchor = menu.getBoundingClientRect();
  const above = anchor.top - viewport.top - 9;
  const below = viewport.bottom - anchor.bottom - 9;
  const opensUp = below < content.scrollHeight + 2 && above > below;
  menu.toggleAttribute('data-open-up', opensUp);
  content.style.maxHeight = `${Math.max(0, Math.floor(opensUp ? above : below))}px`;
}
document.addEventListener('toggle', event => {
  const menu = event.target;
  if (!(menu instanceof HTMLDetailsElement) || !menu.matches('.action-menu[open]')) return;
  closeMenus(menu);
  positionMenu(menu);
}, true);
for (const name of ['library', 'bookmarks']) {
  $(`${name}-page`).addEventListener('scroll', () => {
    const menu = $(`${name}-page`).querySelector<HTMLDetailsElement>('.action-menu[open]');
    if (menu) positionMenu(menu);
  });
}
window.addEventListener('resize', () => {
  const menu = document.querySelector<HTMLDetailsElement>('.action-menu[open]');
  if (menu) positionMenu(menu);
});
document.addEventListener('click', event => {
  const target = event.target as Element;
  const menu = target.closest('.action-menu');
  const action = target.closest('.menu-content button');
  if (action && document.activeElement === action) menu?.querySelector('summary')?.focus();
  closeMenus(action ? undefined : menu ?? undefined);
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  const menu = document.querySelector<HTMLDetailsElement>('.action-menu[open]');
  if (menu) {
    closeMenus();
    menu.querySelector('summary')?.focus();
  }
});
async function persist() {
  if (library.rootOrder) library.rootOrder = orderedRoot(library);
  library = librarySchema.parse(library);
  pruneQueue();
  await api.save(library);
  render();
}
async function bounds() {
  const r = $('browser-slot').getBoundingClientRect();
  const visible = page === 'browser' && opened && !document.querySelector('dialog[open]');
  await api.browserBounds({ x: Math.max(0, Math.round(r.x)), y: Math.max(0, Math.round(r.y)), width: Math.floor(r.width), height: Math.floor(r.height), visible });
}
function showPage(next: typeof pages[number]) {
  page = next;
  closeMenus();
  for (const name of pages) {
    $(`${name}-page`).hidden = name !== next;
    const nav = $(`nav-${name}`);
    nav.classList.toggle('active', name === next);
    if (name === next) nav.setAttribute('aria-current', 'page');
    else nav.removeAttribute('aria-current');
  }
  $('player').hidden = next === 'browser';
  if (next === 'browser') { renderBrowserTabs(); maybeStartBrowserSound(); }
  requestAnimationFrame(() => void bounds());
}
function showMixer(visible: boolean) {
  $('mixer').hidden = !visible;
  $('toggle-mixer').setAttribute('aria-expanded', String(visible));
  $('toggle-mixer').title = visible ? 'Закрыть настройки трансляции' : 'Открыть настройки трансляции';
  void bounds();
}
click('toggle-mixer', () => showMixer($('mixer').hidden));
click('close-mixer', () => { showMixer(false); button('toggle-mixer').focus(); });
function showQueue(visible: boolean) {
  $('queue').hidden = !visible;
  $('toggle-queue').setAttribute('aria-expanded', String(visible));
  void bounds();
}
click('toggle-queue', () => showQueue($('queue').hidden));
click('close-queue', () => { showQueue(false); button('toggle-queue').focus(); });
let dialogSave: ((title: string, url: string) => Promise<void>) | undefined;
const editDialog = $<HTMLDialogElement>('edit-dialog');
let linkPreviewEnabled = false;
let previewURL = '';
let previewTicket = 0;
let metadataTimer: ReturnType<typeof setTimeout> | undefined;
let suggestedTitle = '';
let viewingPreview = false;
let playerTicket = 0;
function edit(title: string, value: string, url: string | null, save: (title: string, url: string) => Promise<void>, preview = false) {
  linkPreviewEnabled = preview;
  suggestedTitle = '';
  editDialog.toggleAttribute('data-link-preview', preview);
  $('dialog-title').textContent = title; input('edit-title').value = value; input('edit-url').value = url ?? '';
  $('edit-url-label').hidden = url === null; input('edit-url').required = url !== null; dialogSave = save;
  editDialog.showModal(); void bounds(); input(preview ? 'edit-url' : 'edit-title').focus();
}
function previewGeometry() {
  const r = $('link-preview-media').getBoundingClientRect();
  const d = editDialog.getBoundingClientRect();
  const visible = viewingPreview && editDialog.open && r.top >= Math.max(0, d.top) && r.bottom <= Math.min(innerHeight, d.bottom);
  return { x: Math.max(0, Math.ceil(r.left)), y: Math.max(0, Math.ceil(r.top)), width: Math.floor(r.width), height: Math.floor(r.height), visible };
}
function setPreviewPoster(url?: string) {
  const poster = $<HTMLImageElement>('link-preview-poster');
  poster.hidden = !url;
  if (url) poster.src = url;
  else poster.removeAttribute('src');
}
$<HTMLImageElement>('link-preview-poster').onerror = () => { $('link-preview-poster').hidden = true; };
async function closeLinkPlayer() {
  if (!viewingPreview) return;
  ++playerTicket;
  viewingPreview = false;
  $('link-preview-play').hidden = false;
  $('link-preview-close').hidden = true;
  await api.closeVideoPreview();
}
function refreshLinkPreview() {
  if (!linkPreviewEnabled || !editDialog.open) return;
  const url = input('edit-url').value.trim();
  if (url === previewURL) return;
  const ticket = ++previewTicket;
  previewURL = url;
  clearTimeout(metadataTimer);
  void run(closeLinkPlayer);
  if (suggestedTitle && input('edit-title').value === suggestedTitle) input('edit-title').value = '';
  suggestedTitle = '';
  const valid = webURL.safeParse(url).success;
  $('link-preview').hidden = !valid;
  if (!valid) { setPreviewPoster(); return; }
  const youtube = youtubeVideo(url);
  const rutube = rutubeVideo(url);
  const provider = youtube ? 'YouTube' : rutube ? 'RUTUBE' : new URL(url).hostname;
  const caption = $('link-preview-title');
  const status = $('link-preview-status');
  caption.textContent = youtube || rutube ? `Видео ${provider}` : provider;
  status.textContent = youtube || rutube ? 'Проверяем ссылку…' : 'Откройте предпросмотр, чтобы проверить ссылку';
  setPreviewPoster(youtubeThumbnail(url));
  if (!youtube && !rutube) return;
  metadataTimer = setTimeout(async () => {
    const data = await api.videoMetadata(url).catch(() => null);
    if (ticket !== previewTicket || !editDialog.open) return;
    if (!data) { status.textContent = `${provider} · название недоступно`; return; }
    caption.textContent = data.title;
    status.textContent = `${provider} · ролик найден`;
    if (data.poster) setPreviewPoster(data.poster);
    if (!input('edit-title').value.trim()) {
      suggestedTitle = data.title;
      input('edit-title').value = data.title;
    }
  }, 320);
}
input('edit-url').addEventListener('input', refreshLinkPreview);
click('link-preview-play', async () => {
  if (viewingPreview || !webURL.safeParse(previewURL).success) return;
  const ticket = ++playerTicket;
  viewingPreview = true;
  $('link-preview-play').hidden = true;
  $('link-preview-close').hidden = false;
  try {
    const url = previewURL;
    const title = await api.openVideoPreview(url, previewGeometry());
    if (ticket === playerTicket && title && !youtubeVideo(url) && !rutubeVideo(url)) {
      $('link-preview-title').textContent = title;
      $('link-preview-status').textContent = new URL(url).hostname;
      if (!input('edit-title').value.trim()) { suggestedTitle = title; input('edit-title').value = title; }
    }
  }
  catch {
    if (ticket !== playerTicket || !viewingPreview) return;
    await closeLinkPlayer();
    $('link-preview-status').textContent = 'Предпросмотр недоступен. Ссылку можно сохранить.';
  }
});
click('link-preview-close', async () => { await closeLinkPlayer(); button('link-preview-play').focus(); });
function syncPreviewBounds() {
  if (viewingPreview) void api.videoPreviewBounds(previewGeometry());
}
new ResizeObserver(syncPreviewBounds).observe($('link-preview-media'));
window.addEventListener('resize', syncPreviewBounds);
editDialog.addEventListener('scroll', syncPreviewBounds);
$('edit-form').addEventListener('submit', event => {
  event.preventDefault(); void run(async () => {
    const title = input('edit-title').value.trim(); if (!title) return;
    const url = input('edit-url').value.trim();
    if (!$('edit-url-label').hidden && !webURL.safeParse(url).success) throw Error('Укажите полный адрес https:// или http://');
    await closeLinkPlayer();
    await dialogSave?.(title, url); editDialog.close(); await bounds();
  });
});
editDialog.addEventListener('close', () => {
  ++previewTicket;
  previewURL = '';
  clearTimeout(metadataTimer);
  $('link-preview').hidden = true;
  setPreviewPoster();
  void run(async () => { await closeLinkPlayer(); await bounds(); });
});
click('edit-cancel', () => editDialog.close());
function createPlaylist() {
  edit('Новый плейлист', '', null, async title => {
    const p = { id: crypto.randomUUID(), title, background: '', tracks: [], folderId: openFolder };
    library.playlists.push(p);
    selected = p.id;
    await persist();
    showPage('library');
  });
}
click('create-playlist', createPlaylist);
click('library-back', () => { selected = undefined; render(); button('create-playlist').focus(); });
click('folders-back', () => { openFolder = undefined; render(); button('create-folder').focus(); });
click('create-folder', () => edit('Новая папка', '', null, async title => {
  const folder = { id: crypto.randomUUID(), title };
  (library.folders ??= []).push(folder);
  openFolder = folder.id;
  await persist();
}));
click('rename-folder', () => {
  const folder = library.folders?.find(folder => folder.id === openFolder);
  if (folder) edit('Название папки', folder.title, null, async title => { folder.title = title; await persist(); });
});
const deleteDialog = $<HTMLDialogElement>('delete-dialog');
let deleteTarget: RootEntry | undefined;
function getCollectionItem(entry: RootEntry): Library['playlists'][number] | NonNullable<Library['folders']>[number] | undefined {
  return entry.kind === 'folder'
    ? library.folders?.find(item => item.id === entry.id)
    : library.playlists.find(item => item.id === entry.id);
}
function askDelete(entry: RootEntry) {
  const item = getCollectionItem(entry);
  if (!item) return;
  const folder = entry.kind === 'folder';
  deleteTarget = entry;
  deleteDialog.returnValue = '';
  $('delete-title').textContent = `Удалить ${folder ? 'папку' : 'плейлист'} «${item.title}»?`;
  $('delete-description').textContent = folder ? 'Плейлисты вернутся в общий список.' : 'Аудиофайлы останутся на диске.';
  deleteDialog.showModal();
  void bounds();
}
deleteDialog.addEventListener('close', () => {
  const target = deleteTarget;
  deleteTarget = undefined;
  void bounds();
  if (target && deleteDialog.returnValue === 'delete') void run(() => deleteCollectionItem(target));
});
async function deleteCollectionItem(entry: RootEntry) {
  const { id, kind } = entry;
  if (kind === 'folder') {
    library.folders = library.folders?.filter(folder => folder.id !== id);
    for (const playlist of library.playlists) if (playlist.folderId === id) delete playlist.folderId;
    if (openFolder === id) openFolder = undefined;
  } else {
    library.playlists = library.playlists.filter(playlist => playlist.id !== id);
    if (playingPlaylist === id && audio.file) audio.file.loop = false;
    if (selected === id) selected = undefined;
  }
  await persist();
  if (audio.ended) advance(true);
  button('create-playlist').focus({ preventScroll: true });
}
click('delete-folder', () => { if (openFolder) askDelete({ kind: 'folder', id: openFolder }); });
const properties = $<HTMLDialogElement>('playlist-properties');
let propertiesTarget: RootEntry | undefined;
function editProperties(entry: RootEntry) {
  const item = getCollectionItem(entry);
  if (!item) return;
  propertiesTarget = entry;
  const playlist = 'tracks' in item;
  $('properties-title').textContent = playlist ? 'Цвет и папка' : 'Цвет папки';
  $('properties-folder-label').hidden = !playlist;
  if (playlist) {
    choices('playlist-folder', library.folders?.map(folder => ({ id: folder.id, name: folder.title })) ?? [], 'Без папки');
    select('playlist-folder').value = item.folderId ?? '';
  }
  input('custom-color').checked = Boolean(item.color);
  input('playlist-color').value = item.color ?? '#7f3fe4';
  input('playlist-color').disabled = !item.color;
  input('playlist-color').setAttribute('aria-label', playlist ? 'Цвет плейлиста' : 'Цвет папки');
  properties.showModal();
  void bounds();
}
click('style-folder', () => { if (openFolder) editProperties({ kind: 'folder', id: openFolder }); });
click('style-playlist', () => { if (selected) editProperties({ kind: 'playlist', id: selected }); });
input('custom-color').onchange = () => { input('playlist-color').disabled = !input('custom-color').checked; };
click('properties-cancel', () => properties.close());
properties.addEventListener('close', () => { propertiesTarget = undefined; void bounds(); });
$('properties-form').addEventListener('submit', event => {
  event.preventDefault();
  void run(async () => {
    const entry = propertiesTarget;
    const item = entry && getCollectionItem(entry);
    if (!entry || !item) return properties.close();
    const fromDetail = entry.kind === 'playlist' && selected === entry.id;
    item.color = input('custom-color').checked ? input('playlist-color').value : undefined;
    if ('tracks' in item) {
      item.folderId = select('playlist-folder').value || undefined;
      if (fromDetail) openFolder = item.folderId;
    }
    await persist();
    properties.close();
    if (fromDetail) button('add-files').focus();
    else {
      button('create-playlist').focus({ preventScroll: true });
      focusSortedItem(openFolder ? `folder:${openFolder}` : 'library-root', openFolder ? entry.id : rootKey(entry));
    }
  });
});
for (const name of pages) click(`nav-${name}`, () => showPage(name));

const plurals = new Intl.PluralRules('ru');
function trackCount(count: number) {
  const form = plurals.select(count);
  return `${count} ${form === 'one' ? 'трек' : form === 'few' ? 'трека' : 'треков'}`;
}

function startPlaylist() {
  return library.playlists.find(p => p.id === selected) ?? library.playlists.find(p => p.folderId === openFolder && p.tracks.length);
}

const key = (item: { id: string }) => item.id;
function replacePlaylistGroup(group: Library['playlists'], folderId: string | undefined) {
  let index = 0;
  library.playlists = library.playlists.map(playlist => playlist.folderId === folderId ? group[index++] : playlist);
}
async function moveRoot(from: string, to: string, edge: Edge) {
  const reordered = moveRelative(orderedRoot(library), rootKey, from, to, edge);
  if (!reordered) return;
  const folders = new Map(library.folders?.map(folder => [folder.id, folder]));
  const playlists = new Map(library.playlists.map(playlist => [playlist.id, playlist]));
  library.rootOrder = reordered;
  if (library.folders) library.folders = reordered.filter(entry => entry.kind === 'folder').map(entry => folders.get(entry.id)!);
  replacePlaylistGroup(reordered.filter(entry => entry.kind === 'playlist').map(entry => playlists.get(entry.id)!), undefined);
  await persist();
  focusSortedItem('library-root', from);
}
async function moveFolderPlaylist(folderId: string, from: string, to: string, edge: Edge) {
  const group = library.playlists.filter(playlist => playlist.folderId === folderId);
  const reordered = moveRelative(group, key, from, to, edge);
  if (!reordered) return;
  replacePlaylistGroup(reordered, folderId);
  await persist();
  focusSortedItem(`folder:${folderId}`, from);
}
async function putPlaylistInFolder(id: string, folderId?: string) {
  const playlist = library.playlists.find(item => item.id === id);
  if (!playlist || playlist.folderId === folderId || (folderId && !library.folders?.some(folder => folder.id === folderId))) return;
  if (folderId) playlist.folderId = folderId;
  else delete playlist.folderId;
  await persist();
  if (openFolder) button('folders-back').focus();
  else if (folderId) focusSortedItem('library-root', `folder:${folderId}`);
}
playlistDropZone($('folder-drop-out'), id => run(() => putPlaylistInFolder(id)));
async function moveTrack(playlistId: string, from: string, to: string, edge: Edge) {
  const playlist = library.playlists.find(item => item.id === playlistId);
  if (!playlist) return;
  const reordered = moveRelative(playlist.tracks, key, from, to, edge);
  if (!reordered) return;
  playlist.tracks = reordered;
  if (playingPlaylist === playlistId && !playingQueueEntry) resetAutomaticAdvance();
  await persist();
  focusSortedItem(`tracks:${playlistId}`, from);
}
function findTrack(trackId: string): Playable | undefined {
  for (const playlist of library.playlists) {
    const track = playlist.tracks.find(item => item.id === trackId);
    if (track) return { playlist, track };
  }
}
function storeQueue() { localStorage.setItem('playback-queue', JSON.stringify({ entries: queue, repeat: queueRepeat })); }
function pruneQueue() {
  if (!queue.length && !pendingTrack) return;
  const ids = new Set(library.playlists.flatMap(playlist => playlist.tracks.map(track => track.id)));
  const entries = queue.filter(entry => ids.has(entry.trackId));
  if (entries.length !== queue.length) { queue = entries; storeQueue(); }
  if (pendingTrack && !ids.has(pendingTrack)) {
    cancelPendingTrack();
    resetAutomaticAdvance();
  }
}
function restoreQueue() {
  try {
    const saved = JSON.parse(localStorage.getItem('playback-queue') ?? 'null');
    if (!saved) return;
    queueRepeat = saved.repeat === true;
    const seen = new Set<string>();
    if (Array.isArray(saved.entries)) queue = saved.entries.filter((entry: QueueEntry) => {
      if (!entry || typeof entry.id !== 'string' || typeof entry.trackId !== 'string' || seen.has(entry.id)) return false;
      seen.add(entry.id);
      return true;
    });
    pruneQueue();
  } catch { /* Start with an empty queue if its settings are invalid. */ }
}
function updateQueue() {
  storeQueue();
  renderQueue();
  updateTransportAvailability();
}
function addToQueue(trackId: string, target?: string, edge: Edge = 'after') {
  if (!findTrack(trackId)) return;
  const entry = { id: crypto.randomUUID(), trackId };
  const entries = [...queue, entry];
  queue = target ? moveRelative(entries, key, entry.id, target, edge) ?? entries : entries;
  if (playingQueueEntry) resetAutomaticAdvance();
  showQueue(true);
  updateQueue();
}
async function setQueue(entries: QueueEntry[]) {
  queue = entries;
  try {
    if (pendingQueueEntry && !queue.some(entry => entry.id === pendingQueueEntry)) cancelPendingTrack();
    if (playingQueueEntry && !queue.some(entry => entry.id === playingQueueEntry)) await stop();
    else if (playingQueueEntry) resetAutomaticAdvance();
  } finally { updateQueue(); }
}
function sortGrip(title: string) {
  const grip = smallButton('', `Изменить порядок: ${title}`, () => {}, 'sort-grip');
  grip.title = 'Перетащите или нажмите Alt + ↑ / ↓';
  return grip;
}
function renderQueue() {
  const list = $('queue-list');
  list.replaceChildren();
  $('queue-count').textContent = String(queue.length);
  $('queue-count').hidden = !queue.length;
  $('queue-clear').hidden = !queue.length;
  button('queue-repeat').setAttribute('aria-pressed', String(queueRepeat));
  if (!queue.length) {
    list.append(el('p', 'empty', 'Перетащите сюда треки или добавьте их через меню ⋯.'));
    return;
  }
  const tracks = new Map<string, Playable>();
  const wanted = new Set(queue.map(entry => entry.trackId));
  for (const playlist of library.playlists) for (const track of playlist.tracks) {
    if (wanted.has(track.id)) tracks.set(track.id, { playlist, track });
  }
  for (const entry of queue) {
    const item = tracks.get(entry.trackId);
    if (!item) continue;
    const active = entry.id === playingQueueEntry;
    const row = el('div', `queue-row${active ? ' active' : ''}`);
    const grip = sortGrip(item.track.title);
    const play = smallButton('', `Воспроизвести «${item.track.title}» из очереди`, () => playTrack(item.playlist.id, entry.trackId, false, entry.id), 'queue-track');
    if (active) play.setAttribute('aria-current', 'true');
    play.append(el('span', '', item.track.title), el('small', '', item.playlist.title));
    const remove = smallButton('×', `Убрать «${item.track.title}» из очереди`, () => setQueue(queue.filter(candidate => candidate.id !== entry.id)), 'icon-button queue-remove');
    row.append(grip, play, remove);
    sortableRow(row, grip, { group: 'queue', id: entry.id }, (source, target, edge) => run(async () => {
      if (source.trackId) { addToQueue(source.trackId, target, edge); return; }
      const reordered = moveRelative(queue, key, source.id, target, edge);
      if (!reordered) return;
      await setQueue(reordered);
      focusSortedItem('queue', source.id);
    }), { accept: source => Boolean(source.trackId) || (source.group === 'queue' && source.id !== entry.id) });
    list.append(row);
  }
}
trackDropZone($('queue-list'), id => run(() => addToQueue(id)));
trackDropZone($('toggle-queue'), id => run(() => addToQueue(id)));
click('queue-clear', () => setQueue([]));
click('queue-repeat', toggleQueueRepeat);

function updateTransportAvailability() {
  const activePlaylist = library.playlists.find(p => p.id === playingPlaylist);
  const hasQueue = Boolean(activePlaylist?.tracks.some(track => track.id === playing));
  const hasSource = audio.hasSource;
  button('prev').disabled = playingQueueEntry ? !targetTrack(-1, queueRepeat) : !hasQueue;
  button('next').disabled = playingQueueEntry ? !targetTrack(1, queueRepeat) : !hasQueue;
  button('stop').disabled = !pendingTrack && !hasSource && !hasQueue;
  button('play').disabled = !hasSource && !startPlaylist()?.tracks.length;
  button('queue-play').disabled = !queue.length;
  const repeatButton = button('repeat');
  repeatButton.title = playingQueueEntry ? 'Повтор очереди' : 'Повтор плейлиста';
  repeatButton.setAttribute('aria-label', repeatButton.title);
  repeatButton.setAttribute('aria-pressed', String(playingQueueEntry ? queueRepeat : repeat));
  button('repeat-one').setAttribute('aria-pressed', String(repeatOne));
}

function render() {
  const grid = $('playlist-grid');
  grid.replaceChildren();
  const folder = library.folders?.find(folder => folder.id === openFolder);
  if (!folder) openFolder = undefined;
  $('library-heading').textContent = folder?.title ?? 'Медиатека';
  $('folders-back').hidden = !folder;
  $('folder-drop-out').hidden = true;
  $('create-folder').hidden = Boolean(folder);
  $('folder-menu').hidden = !folder;
  $('library-menu').hidden = Boolean(folder);
  const counts = new Map<string, number>();
  for (const playlist of library.playlists) {
    if (playlist.folderId) counts.set(playlist.folderId, (counts.get(playlist.folderId) ?? 0) + 1);
  }
  const entries = folder
    ? library.playlists.filter(playlist => playlist.folderId === folder.id).map(({ id }): RootEntry => ({ kind: 'playlist', id }))
    : orderedRoot(library);
  const folders = new Map(library.folders?.map(item => [item.id, item]));
  const playlists = new Map(library.playlists.map(item => [item.id, item]));
  for (const entry of entries) {
    const isFolder = entry.kind === 'folder';
    const playlist = isFolder ? undefined : playlists.get(entry.id);
    const item = playlist ?? folders.get(entry.id)!;
    const card = el('div', `collection-item collection-row${isFolder ? ' folder-item' : ''}`);
    const open = el('button', 'collection-open');
    const color = item.color;
    if (color) { card.setAttribute('data-colored', ''); card.style.setProperty('--collection-color', color); }
    const copy = el('span', 'item-copy');
    const count = counts.get(item.id);
    copy.append(el('strong', '', item.title), el('small', '', playlist ? trackCount(playlist.tracks.length) : count ? `Плейлисты: ${count}` : 'Пустая папка'));
    const grip = el('span', 'sort-grip');
    grip.setAttribute('aria-hidden', 'true');
    grip.title = 'Перетащите или нажмите Alt + ↑ / ↓';
    const icon = el('span', isFolder ? 'item-icon folder-icon' : 'item-icon', isFolder ? '' : '♫');
    icon.setAttribute('aria-hidden', 'true');
    const arrow = el('span', 'item-arrow', '›');
    arrow.setAttribute('aria-hidden', 'true');
    open.append(grip, icon, copy, arrow);
    open.onclick = () => {
      if (isFolder) openFolder = item.id;
      else selected = item.id;
      render();
      button(isFolder ? 'folders-back' : 'library-back').focus();
    };
    const style = isFolder ? 'Цвет папки…' : 'Цвет и папка…';
    const remove = isFolder ? 'Удалить папку…' : 'Удалить плейлист…';
    card.append(open, itemMenu(`Действия с ${isFolder ? 'папкой' : 'плейлистом'} «${item.title}»`,
      smallButton(style, style, () => editProperties(entry)),
      smallButton(remove, remove, () => askDelete(entry), 'danger')
    ));
    const sortItem = { group: folder ? `folder:${folder.id}` : 'library-root', id: folder ? entry.id : rootKey(entry), playlistId: playlist?.id };
    sortableRow(card, open, sortItem, (source, target, edge) => run(() => folder
      ? moveFolderPlaylist(folder.id, source.id, target, edge)
      : moveRoot(source.id, target, edge)), {
        dropPlaylist: isFolder ? id => run(() => putPlaylistInFolder(id, item.id)) : undefined,
        onDrag: folder ? active => { $('folder-drop-out').hidden = !active; } : undefined
      });
    grid.append(card);
  }
  if (!grid.childElementCount) grid.append(el('p', 'empty', folder ? 'В папке пока нет плейлистов.' : 'Плейлистов пока нет.'));
  const p = library.playlists.find(p => p.id === selected);
  $('playlist-detail').hidden = !p;
  $('library-overview').hidden = !!p;
  if (p) {
    $('playlist-title').textContent = p.title; $('track-list').replaceChildren();
    p.tracks.forEach((t, i) => {
      const row = el('div', `track${t.id === playing ? ' active' : ''}`);
      const grip = sortGrip(t.title);
      const info = el('div', 'item-copy');
      const thumbnail = t.kind === 'web' ? youtubeThumbnail(t.url) : undefined;
      info.append(el('strong', '', t.title), el('small', '', t.kind === 'file' ? 'Локальный файл' : thumbnail ? 'YouTube' : rutubeVideo(t.url) ? 'RUTUBE' : new URL(t.url).hostname));
      const move = smallButton('Переместить выше', 'Переместить выше', () => i > 0 && moveTrack(p.id, t.id, p.tracks[i - 1].id, 'before'));
      move.disabled = i === 0;
      const menu = itemMenu(`Действия с треком «${t.title}»`,
        smallButton('Добавить в очередь', 'Добавить в очередь', () => addToQueue(t.id)), move,
        smallButton('Переименовать…', 'Переименовать', () => edit('Название трека', t.title, null, async title => { t.title = title; await persist(); })),
        smallButton('Убрать из плейлиста', 'Убрать из плейлиста', async () => { if (t.id === playing) await stop(); p.tracks.splice(i, 1); await persist(); }, 'danger')
      );
      row.append(grip, smallButton('▶', 'Воспроизвести', () => playTrack(p.id, t.id), 'icon-button track-play'));
      if (thumbnail) {
        const cover = el('img', 'track-thumbnail');
        cover.alt = '';
        cover.loading = 'lazy';
        cover.decoding = 'async';
        cover.referrerPolicy = 'no-referrer';
        cover.draggable = false;
        cover.onerror = () => { cover.hidden = true; };
        cover.src = thumbnail;
        row.append(cover);
      }
      row.append(info, menu);
      sortableRow(row, grip, { group: `tracks:${p.id}`, id: t.id, trackId: t.id }, (source, target, edge) => run(() => moveTrack(p.id, source.id, target, edge)));
      $('track-list').append(row);
    });
    if (!p.tracks.length) $('track-list').append(el('p', 'empty', 'Добавьте аудиофайл или ссылку.'));
  }
  $('bookmark-list').replaceChildren();
  for (const b of library.bookmarks) {
    const card = el('div', 'collection-item');
    const copy = el('div', 'item-copy');
    copy.append(el('strong', '', b.title), el('small', '', new URL(b.url).hostname));
    const menu = itemMenu(`Действия с закладкой «${b.title}»`,
      smallButton('Изменить…', 'Изменить закладку', () => edit('Закладка', b.title, b.url, async (title, url) => { b.title = title; b.url = url; await persist(); })),
      smallButton('Удалить', 'Удалить закладку', async () => { library.bookmarks = library.bookmarks.filter(item => item.id !== b.id); await persist(); }, 'danger')
    );
    card.append(el('span', 'item-icon', '☆'), copy, smallButton('Открыть', `Открыть ${b.title}`, () => openURL(b.url)), menu);
    $('bookmark-list').append(card);
  }
  if (!library.bookmarks.length) $('bookmark-list').append(el('div', 'empty', 'Сохраните любимые сайты кнопкой ☆ в браузере.'));
  renderQueue();
  updateTransportAvailability();
}
click('add-files', async () => { const p = library.playlists.find(p => p.id === selected); if (!p) return; const tracks = await api.addFiles(); p.tracks.push(...tracks); await persist(); });
click('add-web', () => {
  const playlistId = selected;
  edit('Добавить видео или ссылку', '', '', async (title, url) => {
    const playlist = library.playlists.find(item => item.id === playlistId);
    if (!playlist) return;
    playlist.tracks.push({ id: crypto.randomUUID(), title, url, kind: 'web' });
    await persist();
  }, true);
});
click('rename-playlist', () => { const p = library.playlists.find(p => p.id === selected); if (p) edit('Название плейлиста', p.title, null, async title => { p.title = title; await persist(); }); });
click('delete-playlist', () => { if (selected) askDelete({ kind: 'playlist', id: selected }); });
function addBookmark(title = '', url = '') { edit('Сохранить закладку', title, url, async (title, url) => { library.bookmarks.push({ id: crypto.randomUUID(), title, url, icon: '' }); await persist(); }); }
click('new-bookmark', () => addBookmark()); click('bookmark-current', () => addBookmark(currentTitle || currentURL, currentURL));
click('import', async () => { await stop(); const result = await api.importLibrary(); if (result) { library = result.library; render(); toast(['Медиатека импортирована.', ...result.warnings].join(' ')); } });
for (const [id, kenku] of [['export', false], ['kenku-export', true]] as const) click(id, async () => { const warnings = await api.exportLibrary(kenku); if (warnings.length) toast(warnings.join(' ')); });

async function openURL(url: string) {
  if (!webURL.safeParse(url).success) throw Error('Введите адрес сайта, начинающийся с http:// или https://.');
  opened = true; browserReady = false; browserSoundError = undefined;
  showPage('browser'); input('address').value = url; updateSourceUI();
  await bounds(); await api.navigate(url);
}
$('address-form').addEventListener('submit', e => { e.preventDefault(); void run(() => { let url = input('address').value.trim(); if (!/^\w+:/.test(url)) url = `https://${url}`; return openURL(url); }); });
click('open-youtube', () => openURL('https://www.youtube.com'));
click('open-w2g', () => openURL('https://w2g.tv'));
for (const action of ['back', 'forward', 'reload'] as const) click(action, () => api.browserAction(action));
click('new-browser-tab', async () => { await api.newBrowserTab(); input('address').focus(); });
$('browser-tab-list').addEventListener('wheel', event => {
  const list = $('browser-tab-list');
  if (event.deltaX || !event.deltaY || list.scrollWidth <= list.clientWidth) return;
  event.preventDefault();
  list.scrollLeft += event.deltaY;
}, { passive: false });
async function closeBrowserTab(id: BrowserTabId) {
  if (audio.tab === id) await stop();
  else if (browserCapturePending === id && !pendingTrack) cancelPendingTrack();
  await api.closeBrowserTab(id);
}
function renderBrowserTabs() {
  const list = $('browser-tab-list');
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.tabControl : undefined;
  let retainFocus: HTMLButtonElement | undefined;
  const rows = browserTabs.map(tab => {
    const active = tab.id === browserSource;
    const playingTab = tab.id === 'playing';
    const title = tab.title || (webURL.safeParse(tab.url).success ? new URL(tab.url).hostname : 'Новая вкладка');
    const row = el('div', 'browser-tab');
    row.toggleAttribute('data-active', active);
    row.toggleAttribute('data-playing', playingTab);
    const open = smallButton('', playingTab ? `Сейчас играет: ${title}` : title, () => api.selectBrowserTab(tab.id), 'browser-tab-select');
    open.dataset.tabControl = `open-${tab.id}`;
    if (active) open.setAttribute('aria-current', 'true');
    const mark = el('span', 'browser-tab-mark', playingTab ? '▶' : audio.tab === tab.id ? '♪' : '');
    mark.hidden = !mark.textContent;
    mark.setAttribute('aria-hidden', 'true');
    open.append(mark, el('span', 'browser-tab-name', title));
    row.append(open);
    if (open.dataset.tabControl === focused) retainFocus = open;
    if (tab.id !== 'playing') {
      const id = tab.id;
      const close = smallButton('×', `Закрыть вкладку «${title}»`, () => closeBrowserTab(id), 'browser-tab-close');
      close.dataset.tabControl = `close-${id}`;
      if (close.dataset.tabControl === focused) retainFocus = close;
      row.append(close);
    }
    return row;
  });
  list.replaceChildren(...rows);
  retainFocus?.focus({ preventScroll: true });
  list.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
api.onBrowser(info => {
  const changed = info.source !== browserSource || info.url !== currentURL || (!info.loading && !browserReady);
  browserSource = info.source;
  browserTabs = info.tabs;
  playbackSource = info.playbackSource;
  if ((info.loading || info.url !== currentURL) && browserSoundError === info.source) browserSoundError = undefined;
  currentURL = info.url;
  currentTitle = info.title;
  const hasPage = webURL.safeParse(info.url).success;
  if (!info.loading && document.activeElement !== input('address')) input('address').value = hasPage ? info.url : '';
  $('browser-title').textContent = `${info.loading ? 'Загрузка… ' : ''}${info.title || info.url}`;
  $('address-form').classList.toggle('loading', info.loading);
  browserReady = hasPage && !info.loading;
  if (!info.loading) { opened = hasPage; void bounds(); }
  button('back').disabled = !info.canGoBack;
  button('forward').disabled = !info.canGoForward;
  button('reload').disabled = browserSource === 'playing' || (!hasPage && !opened);
  button('bookmark-current').disabled = !hasPage || info.loading;
  updateSourceUI();
  if (typeof audio.tab === 'string') $('now-title').textContent = browserTabs.find(tab => tab.id === audio.tab)?.title || 'Браузер';
  if (changed) maybeStartBrowserSound();
});
function maybeStartBrowserSound() {
  if (!suppressBrowserCapture && page === 'browser' && browserSource !== 'playing' && browserReady && browserSoundEnabled &&
      !browserCapturePending && browserSoundError !== browserSource && !audio.hasSource && !pendingTrack) void enableBrowserSound(browserSource);
}
function updateSourceUI() {
  const source = browserSource === 'playing' ? playbackSource : browserSource;
  const active = audio.tab !== undefined && audio.tab === source;
  const captureButton = button('capture-browser');
  const unavailable = browserSoundError === browserSource;
  captureButton.setAttribute('aria-pressed', String(active));
  captureButton.title = active ? 'Выключить звук вкладки' : unavailable ? 'Звук вкладки недоступен. Нажмите, чтобы попробовать снова.' : 'Включить звук вкладки';
  $('capture-label').textContent = active ? 'Звук включён' : browserCapturePending === browserSource ? 'Подключение звука…' : unavailable ? 'Звук недоступен' : 'Звук вкладки';
  captureButton.disabled = Boolean(browserCapturePending) || (!active && (!browserReady || browserSource === 'playing'));
  $('audio-state').textContent = active ? 'Захват вкладки включён' : audio.file ? 'Локальный аудиофайл' : '';
  $('source-label').textContent = audio.tab !== undefined ? 'Браузер' : audio.file ? 'Файл' : 'Нет источника';
  updateTransportAvailability();
  updatePosition();
  setPlaying(audio.playing);
  renderBrowserTabs();
}
function setPlaying(isPlaying: boolean) {
  const play = button('play');
  const label = isPlaying ? 'Пауза' : 'Воспроизвести';
  play.toggleAttribute('data-playing', isPlaying);
  play.title = label;
  play.setAttribute('aria-label', label);
  const queueLabel = playingQueueEntry && isPlaying ? 'Пауза' : 'Воспроизвести';
  if (button('queue-play').textContent !== queueLabel) button('queue-play').textContent = queueLabel;
  updateBackgroundMotion();
}
function updateBackgroundMotion() {
  document.body.toggleAttribute('data-audio-playing', audio.playing && (typeof audio.tab !== 'string' || audio.browserAudible));
}
const localPalettes: AmbientPalette[] = [
  { left: '#5c6fff', right: '#ca57be' }, { left: '#087d8e', right: '#5974dc' },
  { left: '#ab3c6d', right: '#925fca' }, { left: '#3c845f', right: '#b29c43' },
  { left: '#aa6432', right: '#8953b5' }, { left: '#4e64d1', right: '#399fab' }
];
let ambientTicket = 0;
let ambientWebURL: string | undefined;
let lastPalette = -1;
function applyPalette(palette?: AmbientPalette) {
  if (!palette) {
    document.body.style.removeProperty('--ambient-left');
    document.body.style.removeProperty('--ambient-right');
    return;
  }
  document.body.style.setProperty('--ambient-left', palette.left);
  document.body.style.setProperty('--ambient-right', palette.right);
}
function localPalette() {
  lastPalette = (lastPalette + 1 + Math.floor(Math.random() * (localPalettes.length - 1))) % localPalettes.length;
  return localPalettes[lastPalette];
}
async function colorPlayback(track?: Track) {
  if (track?.kind === 'web' && track.url === ambientWebURL) return;
  const ticket = ++ambientTicket;
  ambientWebURL = track?.kind === 'web' ? track.url : undefined;
  if (!track) { applyPalette(); return; }
  if (track.kind === 'file') { applyPalette(localPalette()); return; }
  const palette = await api.videoPalette(track.url).catch(() => null);
  if (ticket === ambientTicket) applyPalette(palette ?? localPalette());
}
function clearPending() {
  pendingTrack = undefined;
  pendingQueueEntry = undefined;
  pendingAutomatic = false;
  $('player-pending').textContent = '';
  $('player-pending').hidden = true;
  updateTransportAvailability();
}
function cancelPendingTrack() {
  ++requestId;
  audio.cancelPending();
  clearPending();
}
function resetAutomaticAdvance() {
  if (pendingAutomatic) cancelPendingTrack();
  triedBeforeEnd = undefined;
  failedAfterEnd.clear();
}
async function enableBrowserSound(source: BrowserTabId) {
  const ticket = ++requestId;
  browserCapturePending = source;
  browserSoundError = undefined;
  clearPending();
  updateSourceUI();
  try {
    await audio.startBrowser(source, fadeSeconds);
    if (ticket !== requestId) return;
    playing = undefined;
    playingPlaylist = undefined;
    playingQueueEntry = undefined;
    void colorPlayback();
    if (playbackSource !== undefined) await api.presentDeck(null);
    $('now-title').textContent = browserTabs.find(tab => tab.id === source)?.title || 'Браузер';
    $('now-subtitle').textContent = 'Звук вкладки';
    render();
  } catch (error) {
    if (ticket === requestId && !isInterrupted(error)) browserSoundError = source;
  } finally {
    browserCapturePending = undefined;
    updateSourceUI();
  }
}
click('capture-browser', async () => {
  const active = audio.tab !== undefined && audio.tab === (browserSource === 'playing' ? playbackSource : browserSource);
  if (browserSource !== 'playing') {
    browserSoundEnabled = !active;
    localStorage.setItem('browser-sound', active ? 'off' : 'on');
  }
  if (active) await stop();
  else if (browserSource !== 'playing' && browserReady && !browserCapturePending) await enableBrowserSound(browserSource);
});
audio.onCaptureEnded = tab => {
  if (typeof tab === 'string') {
    browserSoundError = tab;
    updateSourceUI();
    return;
  }
  if (typeof tab === 'number') void api.presentDeck(null);
  void colorPlayback();
  updateSourceUI();
  toast('Источник прервался. Выберите трек или снова включите звук вкладки.');
};
async function playTrack(playlistId: string, track: string, automatic = false, queueId?: string) {
  const playlist = library.playlists.find(p => p.id === playlistId);
  const item = playlist?.tracks.find(t => t.id === track);
  if (!item || !playlist || (pendingTrack === track && pendingQueueEntry === queueId && (automatic || !pendingAutomatic))) return;
  const startedAfterEnd = audio.ended || !audio.hasSource;
  if (!automatic) failedAfterEnd.clear();
  const ticket = ++requestId;
  audio.cancelPending();
  pendingTrack = track;
  pendingQueueEntry = queueId;
  pendingAutomatic = automatic;
  $('player-pending').textContent = `Подготовка: ${item.title}`;
  $('player-pending').hidden = false;
  updateTransportAvailability();
  try {
    if (automatic && repeatOne && item.id === playing && audio.ended && audio.canSeek) {
      try {
        await audio.seekTo(item.kind === 'file' ? 0 : videoStartTime(item.url));
        if (ticket !== requestId) return;
        await audio.control('play');
        if (ticket === requestId) {
          triedBeforeEnd = undefined;
          failedAfterEnd.clear();
        }
        return;
      } catch {
        if (ticket !== requestId) return;
        // Reload a source if its player no longer supports seeking back.
      }
    }
    if (item.kind === 'web') {
      const fade = fadeSeconds;
      await audio.playWeb(youtubeVideo(item.url)?.href ?? item.url, fadeSeconds, () => {
        const { time, duration } = audio.position;
        return automatic && audio.playing && Number.isFinite(duration) && duration > 0 ? Math.max(0, duration - time - fade) : 0;
      });
    } else await audio.playFile(item.id, fadeSeconds);
    if (ticket !== requestId) return;
    playing = item.id;
    playingPlaylist = playlist.id;
    playingQueueEntry = queueId;
    triedBeforeEnd = undefined;
    failedAfterEnd.clear();
    if (audio.file) audio.file.loop = repeatOne && Boolean(findTrack(item.id));
    void colorPlayback(item);
    if (item.kind === 'web' && typeof audio.tab === 'number') {
      await api.presentDeck({ id: audio.tab, title: item.title, select: !automatic || page !== 'browser' });
    } else if (playbackSource !== undefined) await api.presentDeck(null);
    if (ticket !== requestId) return;
    $('now-title').textContent = item.title;
    $('now-subtitle').textContent = queueId ? `Очередь · ${playlist.title}` : playlist.title;
    render();
  } catch (error) {
    if (ticket === requestId && !isInterrupted(error)) {
      if (automatic && (audio.ended || !audio.hasSource) && (startedAfterEnd || !repeatOne || track !== playing)) {
        failedAfterEnd.add(queueId ?? track);
      }
      const message = error instanceof Error ? error.message : 'Источник недоступен';
      toast(item.kind === 'web' ? `Видео не переключилось. ${message}` : message);
    }
  } finally {
    if (ticket === requestId) {
      clearPending();
      updateSourceUI();
      if (audio.ended || (automatic && !audio.hasSource)) advance(true);
    }
  }
}
function targetTrack(direction: -1 | 1, wrap: boolean, skip?: ReadonlySet<string>): Playable | undefined {
  if (playingQueueEntry) {
    const position = adjacentIndex(queue.findIndex(entry => entry.id === playingQueueEntry), queue.length, direction, wrap,
      index => !skip?.has(queue[index].id));
    const entry = position === undefined ? undefined : queue[position];
    const item = entry && findTrack(entry.trackId);
    if (entry && item) return { ...item, queueId: entry.id };
    return;
  }
  const playlist = library.playlists.find(p => p.id === playingPlaylist);
  if (!playlist) return;
  const position = adjacentIndex(playlist.tracks.findIndex(track => track.id === playing), playlist.tracks.length, direction, wrap,
    index => !skip?.has(playlist.tracks[index].id));
  if (position !== undefined) return { playlist, track: playlist.tracks[position] };
}
async function step(direction: -1 | 1) {
  const next = targetTrack(direction, playingQueueEntry ? queueRepeat : true);
  if (next) await playTrack(next.playlist.id, next.track.id, false, next.queueId);
}
function advance(ended: boolean) {
  if (!playing || pendingTrack || (!ended && seekPreview !== undefined)) return;
  const current = playingQueueEntry ?? playing;
  const item = repeatOne ? findTrack(playing) : undefined;
  if (item && audio.file && !ended) return;
  const next = item ? failedAfterEnd.has(current) ? undefined : { ...item, queueId: playingQueueEntry }
    : targetTrack(1, playingQueueEntry ? queueRepeat : repeat, failedAfterEnd);
  if (!next) { if (ended) void run(stop); return; }
  if (!ended) {
    const { time: position, duration } = audio.position;
    const lead = next.track.kind === 'web' ? fadeSeconds + webPreloadSeconds : Math.min(fadeSeconds, duration / 2);
    if (!audio.playing || triedBeforeEnd === current || !Number.isFinite(duration) || duration <= 0 || duration - position > lead) return;
    triedBeforeEnd = current;
  }
  void playTrack(next.playlist.id, next.track.id, true, next.queueId);
}
async function stop() {
  const tab = audio.tab;
  ++requestId;
  clearPending();
  playing = undefined;
  playingPlaylist = undefined;
  playingQueueEntry = undefined;
  failedAfterEnd.clear();
  void colorPlayback();
  suppressBrowserCapture = true;
  try {
    await audio.stop();
    if (typeof tab === 'string') await api.browserAction('pause', tab);
    if (playbackSource !== undefined) await api.presentDeck(null);
  } finally { suppressBrowserCapture = false; }
  updateSourceUI();
  $('now-title').textContent = 'Выберите трек';
  $('now-subtitle').textContent = '';
  $('audio-state').textContent = 'Остановлено';
  updatePosition();
  render();
}
async function togglePlayback() {
  if (audio.playing && pendingTrack) { cancelPendingTrack(); triedBeforeEnd = undefined; }
  await audio.control(audio.playing ? 'pause' : 'play');
}
click('play', async () => {
  if (audio.hasSource) await togglePlayback();
  else { const p = startPlaylist(); if (p?.tracks.length) await playTrack(p.id, p.tracks[0].id); }
});
click('queue-play', async () => {
  if (playingQueueEntry && audio.hasSource) { await togglePlayback(); return; }
  const entry = queue[0];
  const item = entry && findTrack(entry.trackId);
  if (entry && item) await playTrack(item.playlist.id, entry.trackId, false, entry.id);
});
function toggleQueueRepeat() {
  queueRepeat = !queueRepeat;
  if (playingQueueEntry) resetAutomaticAdvance();
  updateQueue();
}
click('stop', stop); click('next', () => step(1)); click('prev', () => step(-1));
click('repeat', () => {
  if (playingQueueEntry) toggleQueueRepeat();
  else {
    repeat = !repeat;
    localStorage.setItem('repeat-playlist', repeat ? 'on' : 'off');
    resetAutomaticAdvance();
    updateTransportAvailability();
  }
});
click('repeat-one', () => {
  repeatOne = !repeatOne;
  localStorage.setItem('repeat-one', repeatOne ? 'on' : 'off');
  if (audio.file) audio.file.loop = repeatOne && Boolean(playing && findTrack(playing));
  resetAutomaticAdvance();
  updateTransportAvailability();
});
audio.onEnded = () => advance(true);
audio.onUpdate = () => { setPlaying(audio.playing); updatePosition(); advance(false); };
const time = (n: number) => `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, '0')}`;
function updatePosition() {
  const seek = input('seek');
  const { duration, time: position } = audio.position;
  const hasDuration = Number.isFinite(duration) && duration > 0;
  const canSeek = audio.canSeek && hasDuration;
  const hasPreview = canSeek && seekPreview !== undefined && seekSource === (audio.file ?? audio.tab);
  const shown = hasPreview ? seekPreview! * duration / 1000 : position;
  const elapsed = time(Number.isFinite(shown) ? shown : 0);
  const total = time(hasDuration ? duration : 0);
  seek.disabled = !canSeek;
  if (!hasPreview) seek.value = String(hasDuration ? position / duration * 1000 : 0);
  seek.style.setProperty('--played', `${Number(seek.value) / 10}%`);
  seek.setAttribute('aria-valuetext', `${elapsed} из ${total}`);
  $('elapsed').textContent = elapsed;
  $('duration').textContent = total;
}
input('seek').oninput = () => {
  ++seekRequest;
  seekPreview = Number(input('seek').value);
  seekSource = audio.file ?? audio.tab;
  updatePosition();
};
input('seek').onpointercancel = () => { seekPreview = undefined; updatePosition(); };
input('seek').onchange = () => void run(async () => {
  const revision = ++seekRequest;
  try {
    if (seekPreview === undefined || seekSource !== (audio.file ?? audio.tab)) return;
    resetAutomaticAdvance();
    await audio.seekTo(seekPreview / 1000 * audio.position.duration);
  } finally {
    if (revision === seekRequest) { seekPreview = undefined; updatePosition(); }
  }
});
function volumes() {
  const send = Number(input('send-volume').value);
  const monitor = Number(input('monitor-volume').value);
  const fade = Number(input('fade-seconds').value);
  if (fadeSeconds !== fade && pendingAutomatic) resetAutomaticAdvance();
  fadeSeconds = fade;
  const monitoring = input('monitor').checked;
  audio.setVolumes(send / 100, monitor / 100, monitoring);
  $('send-value').textContent = `${send}%`;
  $('monitor-value').textContent = `${monitor}%`;
  $('fade-value').textContent = fadeSeconds ? `${fadeSeconds.toLocaleString('ru')} с` : 'Выключен';
  localStorage.setItem('mixer', JSON.stringify({ send, monitor, monitoring, fade: fadeSeconds }));
}
for (const id of ['send-volume', 'monitor-volume', 'monitor', 'fade-seconds']) input(id).oninput = volumes;
audio.onMeter = peak => { $('meter-fill').style.width = `${Math.min(100, peak * 100)}%`; updateBackgroundMotion(); };
function choices(id: string, list: Choice[], placeholder: string) { const s = select(id); s.replaceChildren(new Option(placeholder, ''), ...list.map(item => new Option(item.name, item.id))); }
let discordBusy = false;
let discordReady = false;
let inVoice = false;
let voiceTarget: VoiceTarget | undefined;
let channelRequest = 0;
function updateDiscordControls() {
  for (const id of ['connect', 'reconnect', 'forget']) button(id).disabled = discordBusy;
  select('guild').disabled = discordBusy || !discordReady;
  select('channel').disabled = discordBusy || !discordReady || !select('guild').value;
  button('join').disabled = discordBusy || !discordReady || !select('channel').value;
  button('leave').disabled = discordBusy || !inVoice;
}
async function performDiscordAction(action: () => Promise<void>) {
  if (discordBusy) return;
  discordBusy = true;
  updateDiscordControls();
  try { await action(); }
  finally { discordBusy = false; updateDiscordControls(); }
}
async function connectDiscord(connect: () => Promise<Choice[]>) {
  const guildId = select('guild').value;
  const channelId = select('channel').value;
  ++channelRequest;
  discordReady = false;
  const guilds = await connect();
  discordReady = true;
  input('token').value = '';
  button('reconnect').hidden = false;
  choices('guild', guilds, guilds.length ? 'Выберите сервер' : 'У бота нет серверов');
  $('voice-controls').hidden = false;
  $<HTMLDetailsElement>('bot-settings').open = false;
  $('token-hint').textContent = 'Бот подключён. Токен скрыт.';
  const preferredGuild = voiceTarget?.guildId ?? guildId;
  select('guild').value = guilds.some(guild => guild.id === preferredGuild) ? preferredGuild : guilds.length === 1 ? guilds[0].id : '';
  await loadChannels(voiceTarget?.channelId ?? channelId);
}
$('bot-form').addEventListener('submit', event => {
  event.preventDefault();
  void run(() => performDiscordAction(() => connectDiscord(() => api.connect(input('token').value, input('remember').checked))));
});
click('reconnect', () => performDiscordAction(async () => {
  button('reconnect').textContent = 'Переподключение…';
  try { await connectDiscord(() => api.reconnect()); }
  finally { button('reconnect').textContent = 'Переподключить бота'; }
}));
async function loadChannels(previousChannel = '') {
  const request = ++channelRequest;
  const guild = select('guild').value;
  choices('channel', [], guild ? 'Загрузка…' : 'Выберите сервер');
  updateDiscordControls();
  if (!guild) return;
  try {
    const channels = await api.channels(guild);
    if (request !== channelRequest) return;
    choices('channel', channels, channels.length ? 'Выберите канал' : 'Нет доступных голосовых каналов');
    if (channels.some(channel => channel.id === previousChannel)) select('channel').value = previousChannel;
    else if (channels.length === 1) select('channel').value = channels[0].id;
  } catch (error) {
    if (request !== channelRequest) return;
    choices('channel', [], 'Не удалось загрузить каналы');
    throw error;
  } finally { updateDiscordControls(); }
}
select('guild').onchange = () => void run(() => loadChannels());
select('channel').onchange = updateDiscordControls;
click('join', () => performDiscordAction(async () => { await audio.init(); await api.join(select('guild').value, select('channel').value); }));
click('leave', () => performDiscordAction(() => api.leave()));
click('forget', () => performDiscordAction(async () => {
  await api.logout(true);
  ++channelRequest;
  discordReady = false;
  button('reconnect').hidden = true;
  $('voice-controls').hidden = true;
  choices('guild', [], 'Подключите бота');
  choices('channel', [], 'Выберите сервер');
  input('token').placeholder = 'Вставьте токен';
  $('token-hint').textContent = 'Сохранённый токен удалён.';
}));
api.onStatus(status => {
  if (status.bot) $('bot-status').textContent = status.bot;
  if (status.voice) $('voice-status').textContent = status.voice;
  if (status.inVoice !== undefined) {
    inVoice = status.inVoice;
    voiceTarget = status.voiceTarget;
    $('toggle-mixer').classList.toggle('connected', status.inVoice);
    $('air-channel').hidden = !status.inVoice;
    $('air-channel').textContent = status.inVoice ? status.voice ?? '' : '';
    updateDiscordControls();
  }
  if (status.error) toast(status.error);
});
new ResizeObserver(() => { void bounds(); }).observe($('browser-slot'));
window.addEventListener('resize', () => void bounds());
function restorePreferences(savedToken: boolean) {
  if (savedToken) {
    button('reconnect').hidden = false;
    input('token').placeholder = 'Сохранённый токен ••••••••';
    $('token-hint').textContent = 'Оставьте поле пустым для сохранённого токена.';
  }
  try {
    const saved = JSON.parse(localStorage.getItem('mixer') || 'null');
    if (saved) {
      if (Number.isFinite(saved.send)) input('send-volume').value = String(Math.max(0, Math.min(100, saved.send)));
      if (Number.isFinite(saved.monitor)) input('monitor-volume').value = String(Math.max(0, Math.min(100, saved.monitor)));
      if (Number.isFinite(saved.fade)) input('fade-seconds').value = String(Math.max(0, Math.min(8, saved.fade)));
      if (typeof saved.monitoring === 'boolean') input('monitor').checked = saved.monitoring;
    }
  } catch { /* defaults */ }
  volumes();
}

async function loadStartup() {
  const retry = button('startup-retry');
  const retrying = document.activeElement === retry;
  retry.hidden = true;
  $('startup-progress').hidden = false;
  $('startup-title').textContent = 'Загружаем медиатеку';
  $('startup-detail').textContent = 'Открываем папки, плейлисты, треки и закладки.';
  let errorDetail = 'Попробуйте загрузить медиатеку ещё раз.';
  let restoreBot = false;
  try {
    const [result] = await Promise.all([api.load(), document.fonts.load('600 13px Inter', 'Медиатека').catch(() => [])]);
    if (!result.ok) {
      errorDetail = result.reason === 'invalid-library'
        ? 'Файл library.json повреждён. Восстановите его из резервной копии и повторите.'
        : 'Проверьте доступ к папке данных приложения и повторите.';
      throw Error(errorDetail);
    }
    library = result.library;
    restoreQueue();
    restorePreferences(result.savedToken);
    restoreBot = result.savedToken;
    render();
  } catch {
    $('startup-title').textContent = 'Медиатека не загрузилась';
    $('startup-detail').textContent = errorDetail;
    $('startup-progress').hidden = true;
    retry.hidden = false;
    retry.focus({ preventScroll: true });
    return;
  }
  $('startup').hidden = true;
  document.body.removeAttribute('data-starting');
  for (const target of document.querySelectorAll<HTMLElement>('[inert]')) target.inert = false;
  if (retrying) button('nav-library').focus({ preventScroll: true });
  if (restoreBot) void run(() => performDiscordAction(() => connectDiscord(() => api.reconnect())));
}

click('startup-retry', loadStartup);
void loadStartup();
