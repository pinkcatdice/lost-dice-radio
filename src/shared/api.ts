import type { Library, Track } from './library';
export type LibraryLoadError = 'invalid-library' | 'data-unavailable';
export type StartupResult = { ok: true; library: Library; savedToken: boolean; version: string } | { ok: false; reason: LibraryLoadError };
export type Choice = { id: string; name: string };
export type VoiceTarget = { guildId: string; channelId: string };
export type AppStatus = { bot?: string; voice?: string; inVoice?: boolean; voiceTarget?: VoiceTarget; error?: string };
export type AmbientPalette = { left: string; right: string };
export type WindowAction = 'minimize' | 'toggle-maximize' | 'close';
export type UpdateStatus =
  | { state: 'idle' }
  | { state: 'available' | 'ready'; version: string; failed?: boolean }
  | { state: 'downloading'; version: string; percent: number };
export type BrowserTabId = 'browser' | `tab:${number}`;
export type BrowserSelection = BrowserTabId | 'playing';
export type TabSource = BrowserTabId | number;
export type BrowserTab = { id: BrowserSelection; title: string; url: string; loading: boolean };
export type BrowserState = { source: BrowserSelection; tabs: BrowserTab[]; url: string; title: string; loading: boolean; canGoBack: boolean; canGoForward: boolean; playbackSource?: number };
export type MediaAction = 'play' | 'pause';
export type WebPlayback = { playing: boolean; paused: boolean; ended: boolean; time: number; duration: number; seekable: boolean };
export type ViewBounds = { x: number; y: number; width: number; height: number; visible: boolean };
export type VideoMetadata = { title: string; poster?: string };
export interface API {
  windowAction(action: WindowAction): Promise<void>;
  onWindowState(callback: (expanded: boolean) => void): () => void;
  onUpdate(callback: (status: UpdateStatus) => void): () => void;
  downloadUpdate(): Promise<void>;
  installUpdate(): Promise<void>;
  load(): Promise<StartupResult>;
  save(library: Library): Promise<void>;
  addFiles(): Promise<Track[]>;
  media(id: string): Promise<string>;
  releaseMedia(url: string): Promise<void>;
  importLibrary(): Promise<{ library: Library; warnings: string[] } | null>;
  exportLibrary(kenku: boolean): Promise<string[]>;
  connect(token: string, remember: boolean): Promise<Choice[]>;
  reconnect(): Promise<Choice[]>;
  channels(guild: string): Promise<Choice[]>;
  join(guild: string, channel: string): Promise<void>;
  leave(): Promise<void>;
  logout(forget: boolean): Promise<void>;
  navigate(url: string): Promise<void>;
  newBrowserTab(): Promise<void>;
  selectBrowserTab(id: BrowserSelection): Promise<void>;
  closeBrowserTab(id: BrowserTabId): Promise<void>;
  browserAction(action: 'back' | 'forward' | 'reload' | 'pause' | 'play', source?: BrowserTabId): Promise<void>;
  browserBounds(bounds: ViewBounds): Promise<void>;
  videoMetadata(url: string): Promise<VideoMetadata | null>;
  videoPalette(url: string): Promise<AmbientPalette | null>;
  openVideoPreview(url: string, bounds: ViewBounds): Promise<string>;
  videoPreviewBounds(bounds: ViewBounds): Promise<void>;
  closeVideoPreview(): Promise<void>;
  openDeck(url: string): Promise<number>;
  closeDeck(id: number): Promise<void>;
  presentDeck(item: { id: number; title: string; select: boolean } | null): Promise<void>;
  deckPlayback(id: number, action?: MediaAction | number): Promise<WebPlayback | null>;
  captureTab(source: TabSource): Promise<void>;
  pcm(data: ArrayBuffer): void;
  onBrowser(callback: (info: BrowserState) => void): () => void;
  onStatus(callback: (status: AppStatus) => void): () => void;
}
declare global { interface Window { radio: API; } }
