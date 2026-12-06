import { type BrowserWindow, type Session, type WebContents, WebContentsView } from 'electron';
import type { BrowserSelection, BrowserState, BrowserTab, BrowserTabId, MediaAction, TabSource, ViewBounds, WebPlayback } from '../shared/api';
import { webURL } from '../shared/library';

const mediaSelector = `Array.from(document.querySelectorAll('video,audio'))`;

export class Tabs {
  private browsers = new Map<BrowserTabId, WebContentsView>();
  private decks = new Map<number, { view: WebContentsView; failed: boolean }>();
  private selected: BrowserSelection = 'browser';
  private lastBrowser: BrowserTabId = 'browser';
  private presentedDeck?: { id: number; title: string };
  private visibleView?: WebContentsView;
  private preview?: WebContentsView;
  private previewBounds?: ViewBounds;
  private serial = 0;
  private bounds = { x: 0, y: 0, width: 0, height: 0, visible: false };

  constructor(private readonly win: BrowserWindow, private readonly session: Session) {
    this.browsers.set('browser', this.createView('browser'));
  }

  private createView(source: TabSource | 'preview') {
    const view = new WebContentsView({ webPreferences: {
      session: this.session, sandbox: true, contextIsolation: true, nodeIntegration: false,
      webSecurity: true, backgroundThrottling: false, safeDialogs: true, navigateOnDragDrop: false
    } });
    view.setBackgroundColor('#110d17');
    this.win.contentView.addChildView(view);
    view.setBounds({ x: 0, y: 0, width: 1024, height: 576 });
    view.setVisible(false);
    const wc = view.webContents;
    wc.setAudioMuted(true);
    wc.on('will-navigate', event => { if (!webURL.safeParse(event.url).success) event.preventDefault(); });
    wc.on('will-frame-navigate', event => { if (!webURL.safeParse(event.url).success && event.url !== 'about:blank') event.preventDefault(); });
    wc.on('will-redirect', event => { if (!webURL.safeParse(event.url).success) event.preventDefault(); });
    wc.setWindowOpenHandler(({ url, disposition, postBody }) => {
      if (source === this.selected && !postBody && webURL.safeParse(url).success && (disposition === 'foreground-tab' || disposition === 'background-tab')) {
        const id = this.newBrowser(disposition === 'foreground-tab');
        void this.load(this.browsers.get(id)!, url).catch(() => {});
      }
      return { action: 'deny' };
    });
    const changed = () => {
      if (source === 'preview') { this.placePreview(); return; }
      if (typeof source === 'string' || source === this.presentedDeck?.id) { this.place(); this.emit(); }
    };
    wc.on('did-navigate', changed);
    wc.on('did-navigate-in-page', changed);
    wc.on('page-title-updated', changed);
    wc.on('did-start-loading', changed);
    wc.on('did-stop-loading', changed);
    wc.on('did-finish-load', changed);
    wc.on('did-fail-load', (_event, code, _description, _url, mainFrame) => {
      if (!mainFrame || code === -3 || source === 'preview') return;
      const deck = typeof source === 'number' ? this.decks.get(source) : undefined;
      if (deck) deck.failed = true;
      else if (!this.win.isDestroyed()) this.win.webContents.send('status', { error: 'Страница не загрузилась. Проверьте адрес и интернет.' });
    });
    wc.on('render-process-gone', () => {
      if (source === 'preview') return;
      const deck = typeof source === 'number' ? this.decks.get(source) : undefined;
      if (deck) deck.failed = true;
      else if (!this.win.isDestroyed()) this.win.webContents.send('status', { error: 'Браузер остановился. Обновите страницу.' });
    });
    return view;
  }

  private view(source: TabSource) { return typeof source === 'string' ? this.browsers.get(source) : this.decks.get(source)?.view; }
  contents(source: TabSource): WebContents | undefined {
    const wc = this.view(source)?.webContents;
    return wc && !wc.isDestroyed() ? wc : undefined;
  }
  private selectedView() { return this.selected === 'playing' ? this.decks.get(this.presentedDeck?.id ?? 0)?.view : this.browsers.get(this.selected); }
  current() { return this.selectedView()?.webContents; }
  currentBrowser() { return this.selected === 'playing' ? undefined : this.contents(this.selected); }
  browserView() { const view = this.selectedView(); return { bounds: view?.getBounds(), visible: view?.getVisible() ?? false }; }
  private describe(id: BrowserSelection, wc?: WebContents, title?: string): BrowserTab {
    return { id, url: wc?.getURL() ?? '', title: title || wc?.getTitle() || '', loading: wc?.isLoadingMainFrame() ?? false };
  }
  private emit() {
    if (this.win.isDestroyed()) return;
    const tabs = [...this.browsers.keys()].map(id => this.describe(id, this.contents(id)));
    if (this.presentedDeck) tabs.push(this.describe('playing', this.contents(this.presentedDeck.id), this.presentedDeck.title));
    const { url, title, loading } = tabs.find(tab => tab.id === this.selected) ?? this.describe(this.selected);
    const history = this.currentBrowser()?.navigationHistory;
    const state: BrowserState = { source: this.selected, tabs, url, title, loading, canGoBack: history?.canGoBack() ?? false,
      canGoForward: history?.canGoForward() ?? false, playbackSource: this.presentedDeck?.id };
    this.win.webContents.send('browser', state);
  }
  setBounds(bounds: typeof this.bounds) { this.bounds = bounds; this.place(); }
  private place() {
    if (this.win.isDestroyed()) return;
    const [w, h] = this.win.getContentSize();
    const { x, y, visible } = this.bounds;
    const view = this.selectedView();
    const width = Math.min(this.bounds.width, w - x);
    const height = Math.min(this.bounds.height, h - y);
    if (this.visibleView && this.visibleView !== view) this.visibleView.setVisible(false);
    const show = !!view && visible && width > 0 && height > 0 && !view.webContents.isDestroyed() && webURL.safeParse(view.webContents.getURL()).success;
    if (show) view.setBounds({ x, y, width, height });
    view?.setVisible(show);
    this.visibleView = show ? view : undefined;
  }
  show(source: BrowserSelection) {
    if (source === 'playing' ? !this.presentedDeck : !this.browsers.has(source)) return;
    this.selected = source;
    if (source !== 'playing') this.lastBrowser = source;
    this.place();
    this.emit();
  }
  newBrowser(select = true) {
    const id: BrowserTabId = `tab:${++this.serial}`;
    this.browsers.set(id, this.createView(id));
    if (select) this.show(id);
    else this.emit();
    return id;
  }
  closeBrowser(id: BrowserTabId) {
    const view = this.browsers.get(id);
    if (!view) return;
    const order = [...this.browsers.keys()];
    const index = order.indexOf(id);
    this.browsers.delete(id);
    const neighbor = order[index + 1] ?? order[index - 1] ?? this.newBrowser(false);
    if (this.lastBrowser === id) this.lastBrowser = neighbor;
    if (this.selected === id) this.show(neighbor);
    else this.emit();
    this.destroyView(view);
  }
  present(item: { id: number; title: string; select: boolean } | null) {
    if (item && !this.decks.has(item.id)) return;
    this.presentedDeck = item ?? undefined;
    if (item?.select) this.show('playing');
    else if (!item && this.selected === 'playing') this.show(this.lastBrowser);
    else { this.place(); this.emit(); }
  }
  async navigate(url: string) {
    const address = webURL.parse(url);
    const id = this.selected === 'playing' ? this.newBrowser() : this.selected;
    const view = this.browsers.get(id);
    if (view) await this.load(view, address);
  }
  private async load(view: WebContentsView, address: string) {
    try { await view.webContents.loadURL(address); }
    catch (error) {
      if (!view.webContents.isDestroyed() && (error as NodeJS.ErrnoException).code !== 'ERR_ABORTED') throw error;
    }
  }
  async openPreview(address: string, bounds: ViewBounds) {
    this.closePreview();
    const view = this.preview = this.createView('preview');
    this.previewBounds = bounds;
    try { await this.load(view, address); }
    catch (error) {
      if (this.preview === view) this.closePreview();
      throw error;
    }
    return this.preview === view && !view.webContents.isDestroyed() ? view.webContents.getTitle().trim().slice(0, 500) : '';
  }
  setPreviewBounds(bounds: ViewBounds) { this.previewBounds = bounds; this.placePreview(); }
  private placePreview() {
    if (!this.preview || !this.previewBounds || this.win.isDestroyed()) return;
    const { x, y, width, height, visible } = this.previewBounds;
    const [w, h] = this.win.getContentSize();
    const show = visible && width > 0 && height > 0 && x + width <= w && y + height <= h;
    if (show) this.preview.setBounds({ x, y, width, height });
    this.preview.setVisible(show);
  }
  closePreview() {
    const view = this.preview;
    this.preview = undefined;
    this.previewBounds = undefined;
    if (view) this.destroyView(view);
  }
  open(url: string) {
    webURL.parse(url);
    if (this.decks.size >= 2) throw Error('Все источники заняты');
    const id = ++this.serial;
    const deck = { view: this.createView(id), failed: false };
    this.decks.set(id, deck);
    void deck.view.webContents.loadURL(url).catch(() => { deck.failed = true; });
    return id;
  }
  close(id: number) {
    const deck = this.decks.get(id);
    if (!deck) return;
    this.decks.delete(id);
    if (this.presentedDeck?.id === id) this.place();
    this.destroyView(deck.view);
  }
  private destroyView(view: WebContentsView) {
    if (!this.win.isDestroyed()) this.win.contentView.removeChildView(view);
    if (!view.webContents.isDestroyed()) view.webContents.close({ waitForBeforeUnload: false });
  }
  dispose() {
    this.closePreview();
    for (const id of this.decks.keys()) this.close(id);
    for (const view of this.browsers.values()) this.destroyView(view);
    this.browsers.clear();
  }

  async deckPlayback(id: number, action?: MediaAction | number) {
    const deck = this.decks.get(id);
    if (!deck || deck.failed) throw Error('Вкладка не загрузилась');
    return this.playback(id, action);
  }
  async playback(source: TabSource, action?: MediaAction | number): Promise<WebPlayback | null> {
    const wc = this.contents(source);
    if (!wc || !webURL.safeParse(wc.getURL()).success) return null;
    const command = action === 'play' ? 'if (m.ended && Number.isFinite(m.duration)) m.currentTime = 0; if (m.paused) void m.play().catch(() => {});'
      : action === 'pause' ? 'm.pause();' : '';
    const script = (seek?: number) => `(() => {
      const candidates = ${mediaSelector};
      if (!candidates.length) return null;
      candidates.sort((a, b) => (Number(!b.paused) * 10 + b.readyState) - (Number(!a.paused) * 10 + a.readyState));
      for (const m of candidates) { ${command} }
      const media = candidates[0];
      const advertisement = Boolean(media.closest('.ad-showing, .ad-interrupting'));
      const seekable = !advertisement && Number.isFinite(media.duration) && media.seekable.length > 0;
      ${seek === undefined ? '' : `if (seekable) media.currentTime = Math.min(${JSON.stringify(seek)}, media.duration);`}
      return { playing: !advertisement && !media.paused && !media.ended && media.readyState >= 3, paused: media.paused,
        ended: !advertisement && media.ended, time: media.currentTime, seekable,
        duration: Number.isFinite(media.duration) ? media.duration : 0 };
    })()`;
    const frames = wc.mainFrame.framesInSubtree.filter(frame => webURL.safeParse(frame.url).success).slice(0, 16);
    function validate(value: unknown): WebPlayback | null {
      if (!value || typeof value !== 'object') return null;
      const { playing, paused, ended, time, duration, seekable } = value as Partial<WebPlayback>;
      if (typeof playing !== 'boolean' || typeof paused !== 'boolean' || typeof ended !== 'boolean' || typeof seekable !== 'boolean' || typeof time !== 'number' || typeof duration !== 'number' || !Number.isFinite(time) || !Number.isFinite(duration)) return null;
      return { playing, paused, ended, time, duration, seekable };
    }
    const reports = await Promise.allSettled(frames.map(async frame => ({ frame, state: validate(await frame.executeJavaScript(script())) })));
    const states = reports.flatMap(result => result.status === 'fulfilled' && result.value.state ? [result.value] : []);
    const selected = states.find(item => item.state?.playing) ?? states.find(item => item.state?.seekable) ?? states[0];
    if (typeof action !== 'number') return selected?.state ?? null;
    if (!selected?.state?.seekable) return null;
    return validate(await selected.frame.executeJavaScript(script(action)));
  }
}
