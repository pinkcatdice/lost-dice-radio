import { app, BrowserWindow, ipcMain, session, protocol, dialog, Menu, Tray, nativeImage, type WebContents } from 'electron';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';
import { readFile, writeFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { autoUpdater } from 'electron-updater';
import { z } from 'zod';
import { Storage } from './storage';
import { DiscordOutput } from './discord';
import { webURL, librarySchema, importLibrary, exportKenku, mergeLibraries } from '../shared/library';
import { Tabs } from './tabs';
import { localMedia } from './local-media';
import { videoMetadata, videoPalette } from './video-preview';
import { videoPreviewPage } from '../shared/video';
import { createUpdates } from './updates';
import type { BrowserTabId, LibraryLoadError, StartupResult, UpdateStatus } from '../shared/api';

protocol.registerSchemesAsPrivileged([{ scheme: 'ldc-media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }]);
const testMode = !app.isPackaged && process.env.LDC_TEST === '1';
if (testMode && process.env.LDC_TEST_PROFILE) app.setPath('userData', process.env.LDC_TEST_PROFILE);
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
let win: BrowserWindow;
let tabs: Tabs;
let storage: Storage;
let discord: DiscordOutput;
let sessionToken: string | undefined;
let tray: Tray | undefined;
let quitting = false;
let captureGrant: { target: WebContents } | undefined;
let frames = 0, peak = 0;
const uiURL = pathToFileURL(path.join(__dirname, 'index.html')).href;
const allowedSender = (e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame && e.senderFrame.url === uiURL;
const browserErrors: Record<string, string> = {
  navigate: 'Страница не загрузилась. Проверьте адрес и интернет.',
  'browser-action': 'Действие с вкладкой не удалось. Попробуйте обновить страницу.',
  'deck-open': 'Не удалось открыть видео.',
  'deck-playback': 'Видео не загрузилось. Проверьте ссылку и интернет.',
  'deck-present': 'Не удалось показать вкладку с видео.',
  'tab-new': 'Не удалось открыть новую вкладку.',
  'tab-select': 'Не удалось показать вкладку.',
  'tab-close': 'Не удалось закрыть вкладку.',
  'deck-close': 'Не удалось закрыть вкладку.',
  bounds: 'Не удалось обновить область браузера.',
  'capture-tab': 'Не удалось получить звук вкладки.',
  'preview-open': 'Страница предпросмотра не открылась.'
};
function handle(channel: string, handler: (...args: any[]) => any) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!allowedSender(event)) throw Error('Доступ запрещён');
    try { return await handler(...args); }
    catch (e) {
      // Never forward raw dependency/network errors: they may contain request credentials.
      if (browserErrors[channel]) throw Error(browserErrors[channel]);
      if (e instanceof z.ZodError) throw Error('Неверные данные. Проверьте формат, адреса и размер библиотеки.');
      if (channel === 'connect' || channel === 'reconnect') throw Error('Не удалось подключить бота. Проверьте токен и сеть.');
      if (channel === 'join' || channel === 'channels') throw Error('Не удалось открыть голосовой канал. Проверьте права бота и сеть.');
      throw Error('Операция не выполнена. Проверьте выбранный файл, формат данных и доступ к диску.');
    }
  });
}
const deckId = z.number().int().positive();
const browserId = z.union([z.literal('browser'), z.string().regex(/^tab:[1-9]\d*$/)]).transform(id => id as BrowserTabId);
const tabSource = z.union([browserId, deckId]);
const browserSelection = z.union([browserId, z.literal('playing')]);
const mediaAction = z.enum(['play', 'pause']);
const viewBounds = z.object({ x: z.number().int().min(0), y: z.number().int().min(0), width: z.number().int().min(0), height: z.number().int().min(0), visible: z.boolean() });

function showWindow() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
function backgroundTray() {
  if (tray) return tray;
  const icon = nativeImage.createFromPath(path.join(__dirname, 'assets', 'ldc-tray.png')).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip('Lost Dice Radio');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Открыть Lost Dice Radio', click: showWindow },
    { label: 'Выйти из приложения', click: () => app.quit() }
  ]));
  tray.on('double-click', showWindow);
  return tray;
}

async function start() {
  storage = new Storage(app.getPath('userData'));
  let libraryRead: Promise<LibraryLoadError | null> | undefined;
  const remoteSession = session.fromPartition('persist:lost-dice-web');
  // Untrusted pages never receive device, notification, filesystem or display permissions.
  remoteSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  remoteSession.setPermissionCheckHandler(() => false);
  remoteSession.setDisplayMediaRequestHandler((_request, callback) => callback({}));
  remoteSession.on('will-download', event => event.preventDefault());
  win = new BrowserWindow({ width: 1440, height: 900, minWidth: 780, minHeight: 580, backgroundColor: '#09090b', title: 'Lost Dice Radio', icon: path.join(__dirname, 'assets', 'ldc-die.ico'), frame: false, show: false, autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: false, spellcheck: false } });
  const sendWindowState = () => {
    if (!win.isDestroyed()) win.webContents.send('window-state', win.isMaximized() || win.isFullScreen());
  };
  win.on('maximize', sendWindowState);
  win.on('unmaximize', sendWindowState);
  win.on('enter-full-screen', sendWindowState);
  win.on('leave-full-screen', sendWindowState);
  win.webContents.on('did-finish-load', sendWindowState);
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-attach-webview', event => event.preventDefault());
  win.on('close', event => {
    if (quitting || !sessionToken) return;
    backgroundTray();
    event.preventDefault();
    win.hide();
  });
  const sendUpdate = (status: UpdateStatus) => {
    if (!win.isDestroyed()) win.webContents.send('app-update', status);
  };
  const updates = process.platform === 'win32' && app.isPackaged && existsSync(path.join(process.resourcesPath, 'app-update.yml'))
    ? createUpdates(autoUpdater, sendUpdate, installing => { quitting = installing; })
    : undefined;
  handle('update-download', () => updates?.download());
  handle('update-install', () => updates?.install());
  win.webContents.on('did-finish-load', () => { if (updates) sendUpdate(updates.current()); });
  tabs = new Tabs(win, remoteSession);
  const trusted = win.webContents.session;
  trusted.setPermissionCheckHandler((wc, permission) => wc === win.webContents && permission === 'display-capture');
  trusted.setPermissionRequestHandler((wc, permission, callback) => callback(wc === win.webContents && permission === 'display-capture'));
  trusted.setDisplayMediaRequestHandler((request, callback) => {
    const target = captureGrant?.target;
    if (request.frame !== win.webContents.mainFrame || !target || target.isDestroyed()) return callback({});
    captureGrant = undefined;
    try { callback({ video: target.mainFrame, audio: target.mainFrame, enableLocalEcho: false }); }
    catch { callback({}); }
  });
  // Keep the active stream readable across range requests even when its library entry is deleted.
  const mediaSources = new Map<string, string>();
  win.webContents.on('did-start-navigation', details => {
    if (details.isMainFrame && !details.isSameDocument) mediaSources.clear();
  });
  win.webContents.on('render-process-gone', () => mediaSources.clear());
  trusted.protocol.handle('ldc-media', async request => {
    const file = mediaSources.get(request.url);
    if (!file) return new Response('Not found', { status: 404 });
    try { return await localMedia(request, file); }
    catch { return new Response('File unavailable', { status: 404 }); }
  });
  discord = new DiscordOutput(s => { if (!win.isDestroyed()) win.webContents.send('status', s); });
  handle('window-action', input => {
    const action = z.enum(['minimize', 'toggle-maximize', 'close']).parse(input);
    if (action === 'minimize') win.minimize();
    else if (action === 'close') win.close();
    else if (win.isFullScreen()) win.setFullScreen(false);
    else if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  handle('load', async (): Promise<StartupResult> => {
    const pending = libraryRead ??= storage.init();
    const [reason, savedToken] = await Promise.all([pending, storage.hasToken()]);
    if (reason) {
      if (libraryRead === pending) libraryRead = undefined;
      return { ok: false, reason };
    }
    return { ok: true, library: storage.library, savedToken, version: app.getVersion() };
  });
  handle('save', data => storage.save(librarySchema.parse(data)));
  handle('files', async () => {
    const selected = await dialog.showOpenDialog(win, { title: 'Добавить аудио', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Аудио', extensions: ['mp3', 'wav', 'ogg', 'opus', 'flac', 'm4a', 'aac', 'webm', 'mp4'] }] });
    return selected.filePaths.map(p => ({ id: crypto.randomUUID(), title: path.basename(p), url: pathToFileURL(p).href, kind: 'file' }));
  });
  handle('media', (id: string) => {
    const track = storage.library.playlists.flatMap(playlist => playlist.tracks).find(track => track.id === id && track.kind === 'file');
    if (!track) throw Error('Неизвестный трек');
    const url = `ldc-media://track/${crypto.randomUUID()}`;
    mediaSources.set(url, fileURLToPath(track.url));
    return url;
  });
  handle('media-release', (url: string) => { mediaSources.delete(url); });
  handle('import', async () => {
    const result = await dialog.showOpenDialog(win, { title: 'Импорт Lost Dice / срезов Kenku', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (result.canceled) return null;
    const file = result.filePaths[0]; if ((await stat(file)).size > 10 * 1024 * 1024) throw Error('Файл слишком большой');
    const parsed = importLibrary(JSON.parse(await readFile(file, 'utf8')));
    const choice = await dialog.showMessageBox(win, { type: 'question', title: 'Добавить в медиатеку?', message: `Плейлистов: ${parsed.library.playlists.length}. Закладок: ${parsed.library.bookmarks.length}.`, detail: [...parsed.warnings, 'Существующая медиатека сохранится. Аудиофайлы должны находиться по указанным путям.'].join('\n'), buttons: ['Добавить', 'Отмена'], defaultId: 0, cancelId: 1 });
    if (choice.response !== 0) return null;
    await storage.save(mergeLibraries(storage.library, parsed.library));
    return { library: storage.library, warnings: parsed.warnings };
  });
  handle('export', async (kenku: boolean) => {
    z.boolean().parse(kenku);
    const result = await dialog.showSaveDialog(win, { defaultPath: kenku ? 'lost-dice-to-kenku.json' : 'lost-dice-library.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (result.canceled || !result.filePath) return [];
    const exported = kenku ? exportKenku(storage.library) : { data: librarySchema.parse(storage.library), warnings: [] };
    await writeFile(result.filePath, JSON.stringify(exported.data, null, 2));
    return exported.warnings;
  });
  handle('connect', async (input: string, remember: boolean) => {
    z.boolean().parse(remember); z.string().max(300).parse(input);
    const token = input.trim() || await storage.readToken();
    const guilds = await discord.connect(token);
    sessionToken = token;
    if (remember) await storage.writeToken(token); else await storage.forgetToken();
    return guilds;
  });
  handle('reconnect', async () => {
    const token = sessionToken ?? await storage.readToken();
    const guilds = await discord.connect(token, Boolean(sessionToken));
    sessionToken = token;
    return guilds;
  });
  handle('channels', id => discord.channels(z.string().regex(/^\d{10,22}$/).parse(id)));
  handle('join', async (g, c) => {
    const guildId = z.string().regex(/^\d{10,22}$/).parse(g);
    const channelId = z.string().regex(/^\d{10,22}$/).parse(c);
    await discord.join(guildId, channelId);
  });
  handle('leave', () => discord.leave());
  handle('logout', async forget => {
    z.boolean().parse(forget);
    sessionToken = undefined;
    await discord.disconnect();
    if (forget) await storage.forgetToken();
  });
  handle('navigate', url => tabs.navigate(webURL.parse(url)));
  handle('tab-new', () => { tabs.newBrowser(); });
  handle('tab-select', id => tabs.show(browserSelection.parse(id)));
  handle('tab-close', id => tabs.closeBrowser(browserId.parse(id)));
  handle('deck-open', url => tabs.open(webURL.parse(url)));
  handle('deck-close', id => tabs.close(deckId.parse(id)));
  handle('deck-present', item => tabs.present(z.object({ id: deckId, title: z.string().min(1).max(500), select: z.boolean() }).nullable().parse(item)));
  handle('deck-playback', (id, action) => tabs.deckPlayback(deckId.parse(id), z.union([mediaAction, z.number().min(0)]).optional().parse(action)));
  handle('browser-action', async (raw: string, rawSource?: unknown) => {
    const action = z.enum(['back', 'forward', 'reload', 'pause', 'play']).parse(raw);
    const source = browserId.optional().parse(rawSource);
    if (action === 'pause' || action === 'play') {
      if (source) await tabs.playback(source, action);
      return;
    }
    const wc = tabs.currentBrowser();
    if (!wc) return;
    if (action === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    if (action === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
    if (action === 'reload') wc.reload();
  });
  handle('bounds', input => tabs.setBounds(viewBounds.parse(input)));
  handle('video-metadata', url => videoMetadata(webURL.parse(url)));
  handle('video-palette', url => videoPalette(webURL.parse(url)));
  handle('preview-open', (url, bounds) => tabs.openPreview(videoPreviewPage(webURL.parse(url)), viewBounds.parse(bounds)));
  handle('preview-bounds', bounds => tabs.setPreviewBounds(viewBounds.parse(bounds)));
  handle('preview-close', () => tabs.closePreview());
  handle('capture-tab', async input => {
    const target = tabs.contents(tabSource.parse(input));
    if (!target || !webURL.safeParse(target.getURL()).success || captureGrant) throw Error('Вкладка недоступна');
    const grant = { target };
    captureGrant = grant;
    try {
      // Electron supplies a gesture to this exact trusted page. A single request is granted per call.
      await win.webContents.executeJavaScript(`document.dispatchEvent(new Event('ldc-capture-tab'))`, true);
    } finally {
      setTimeout(() => { if (captureGrant === grant) captureGrant = undefined; }, 3000).unref();
    }
  });
  ipcMain.on('pcm', (event, data) => {
    if (!allowedSender(event) || !(data instanceof ArrayBuffer) || data.byteLength !== 3840) return;
    const bytes = Buffer.from(data); discord.push(bytes);
    if (testMode) { frames++; for (let i = 0; i < bytes.length; i += 2) peak = Math.max(peak, Math.abs(bytes.readInt16LE(i))); }
  });
  if (testMode) (globalThis as any).__ldc = { metrics: () => ({ frames, peak }), browser: () => tabs.current(), browserView: () => tabs.browserView(), store: () => storage };
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: 'Приложение', submenu: [{ role: 'quit', label: 'Выход' }] }, { label: 'Правка', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] }, { label: 'Вид', submenu: [{ role: 'togglefullscreen' }, ...(!app.isPackaged ? [{ role: 'toggleDevTools' as const }] : [])] }]));
  win.on('closed', () => { tabs.dispose(); void discord.disconnect(); });
  await win.loadURL(uiURL); win.show();
  if (updates) {
    setTimeout(() => { void updates.check(); }, 12000).unref();
    setInterval(() => { void updates.check(); }, 4 * 60 * 60 * 1000).unref();
  }
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', showWindow);
  app.on('before-quit', () => { quitting = true; });
  app.on('will-quit', () => { tray?.destroy(); });
  app.whenReady().then(start).catch(() => { dialog.showErrorBox('Lost Dice Radio', 'Не удалось открыть окно приложения. Закройте Lost Dice Radio и запустите его ещё раз.'); app.quit(); });
  app.on('window-all-closed', () => app.quit());
}
