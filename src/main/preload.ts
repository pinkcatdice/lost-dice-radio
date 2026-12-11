import { contextBridge, ipcRenderer } from 'electron';
import type { API } from '../shared/api';
const invoke = (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args);
const listen = (channel: string, callback: (data: any) => void) => {
  const listener = (_: unknown, data: unknown) => callback(data);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};
const api: API = {
  windowAction: action => invoke('window-action', action),
  onWindowState: callback => listen('window-state', callback),
  onUpdate: callback => listen('app-update', callback),
  downloadUpdate: () => invoke('update-download'), installUpdate: () => invoke('update-install'),
  load: () => invoke('load'), save: data => invoke('save', data), addFiles: () => invoke('files'), media: id => invoke('media', id),
  releaseMedia: url => invoke('media-release', url),
  importLibrary: () => invoke('import'), exportLibrary: kenku => invoke('export', kenku),
  connect: (token, remember) => invoke('connect', token, remember), reconnect: () => invoke('reconnect'), channels: id => invoke('channels', id),
  join: (g, c) => invoke('join', g, c), leave: () => invoke('leave'), logout: forget => invoke('logout', forget),
  navigate: url => invoke('navigate', url), browserAction: (action, source) => invoke('browser-action', action, source), browserBounds: b => invoke('bounds', b),
  videoMetadata: url => invoke('video-metadata', url), videoPalette: url => invoke('video-palette', url), openVideoPreview: (url, bounds) => invoke('preview-open', url, bounds),
  videoPreviewBounds: bounds => invoke('preview-bounds', bounds), closeVideoPreview: () => invoke('preview-close'),
  newBrowserTab: () => invoke('tab-new'), selectBrowserTab: id => invoke('tab-select', id), closeBrowserTab: id => invoke('tab-close', id),
  openDeck: url => invoke('deck-open', url), closeDeck: id => invoke('deck-close', id), presentDeck: item => invoke('deck-present', item),
  deckPlayback: (id, action) => invoke('deck-playback', id, action), captureTab: source => invoke('capture-tab', source),
  pcm: data => ipcRenderer.send('pcm', data),
  onBrowser: callback => listen('browser', callback), onStatus: callback => listen('status', callback)
};
contextBridge.exposeInMainWorld('radio', api);
