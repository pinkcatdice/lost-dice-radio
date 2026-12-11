import type { BrowserTabId, MediaAction, TabSource, WebPlayback } from '../shared/api';
import { videoStartTime } from '../shared/video';

type Source = {
  gain: GainNode;
  input: AudioNode;
  file?: HTMLAudioElement;
  mediaURL?: string;
  tab?: TabSource;
  stream?: MediaStream;
  paused: boolean;
  state?: WebPlayback;
  seek?: Promise<void>;
  seekRevision?: number;
  disposed?: boolean;
};

const abortError = () => new DOMException('Переход отменён', 'AbortError');
export const isInterrupted = (error: unknown) => error instanceof DOMException && error.name === 'AbortError';

function within<T>(result: Promise<T>, signal: AbortSignal, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  let abort: () => void;
  const limit = new Promise<never>((_, reject) => {
    abort = () => reject(abortError());
    timer = setTimeout(() => reject(Error(message)), ms);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
  return Promise.race([result, limit]).finally(() => { clearTimeout(timer); signal.removeEventListener('abort', abort); });
}

const pause = (ms: number, signal: AbortSignal) => {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(abortError()); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
};

export class AudioEngine {
  private context?: AudioContext;
  private bus?: GainNode;
  private send?: GainNode;
  private monitor?: GainNode;
  private lastBrowserAudio = -Infinity;
  private initializing?: Promise<void>;
  private active?: Source;
  private request?: AbortController;
  private preparing?: Promise<Source>;
  private fade?: { done: Promise<void>; finish: () => void };
  private poll?: ReturnType<typeof setInterval>;
  private polling = false;
  onMeter: (value: number) => void = () => {};
  onUpdate: () => void = () => {};
  onEnded: () => void = () => {};
  onCaptureEnded: (tab?: TabSource) => void = () => {};
  private sendVolume = .8;
  private monitorVolume = .5;
  private monitoring = true;

  get file() { return this.active?.file; }
  get tab() { return this.active?.tab; }
  get position() {
    const file = this.file;
    const state = this.active?.state;
    return { time: file?.currentTime ?? state?.time ?? 0, duration: file?.duration ?? state?.duration ?? 0 };
  }
  get ended() { return Boolean(this.active?.file?.ended ?? this.active?.state?.ended); }
  get playing() { return Boolean(this.active && !(this.active.file?.paused ?? this.active.paused) && !this.ended); }
  get hasSource() { return Boolean(this.active); }
  get browserAudible() { return performance.now() - this.lastBrowserAudio < 650; }
  get canSeek() { return Boolean(this.file?.seekable.length || this.active?.state?.seekable); }
  cancelPending() { this.request?.abort(abortError()); }

  async init() {
    if (!this.context && !this.initializing) this.initializing = this.setup();
    if (this.initializing) {
      try { await this.initializing; } finally { this.initializing = undefined; }
    }
    await this.context!.resume();
  }

  private async setup() {
    const context = new AudioContext({ sampleRate: 48000, latencyHint: 'playback' });
    try {
      this.bus = context.createGain();
      this.send = context.createGain();
      this.monitor = context.createGain();
      this.bus.connect(this.send);
      this.bus.connect(this.monitor);
      this.monitor.connect(context.destination);
      const activity = context.createAnalyser();
      activity.fftSize = 256;
      this.bus.connect(activity);
      await context.audioWorklet.addModule('pcm-worklet.js');
      const pcm = new AudioWorkletNode(context, 'pcm-output', { outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit' });
      let tick = 0;
      pcm.port.onmessage = event => {
        window.radio.pcm(event.data.pcm);
        if (++tick % 5 === 0) {
          if (typeof this.tab === 'string' && this.hasAudio(activity)) this.lastBrowserAudio = performance.now();
          this.onMeter(event.data.peak);
        }
      };
      this.send.connect(pcm);
      pcm.connect(context.destination);
      this.context = context;
      this.volumes();
    } catch (error) {
      await context.close();
      throw error;
    }
  }

  setVolumes(send: number, monitor: number, enabled: boolean) {
    this.sendVolume = send;
    this.monitorVolume = monitor;
    this.monitoring = enabled;
    this.volumes();
  }
  private volumes() {
    if (this.send) this.send.gain.value = this.sendVolume;
    if (this.monitor) this.monitor.gain.value = this.monitoring ? this.monitorVolume : 0;
  }
  private connect(input: AudioNode): Source {
    const gain = this.context!.createGain();
    gain.gain.value = 0;
    input.connect(gain).connect(this.bus!);
    return { input, gain, paused: false };
  }

  private async release(source?: Source) {
    if (!source || source.disposed) return;
    source.disposed = true;
    source.input.disconnect();
    source.gain.disconnect();
    if (source.file) {
      source.file.pause();
      source.file.removeAttribute('src');
      source.file.load();
    }
    if (source.mediaURL) await window.radio.releaseMedia(source.mediaURL).catch(() => {});
    source.stream?.getTracks().forEach(track => { track.onended = null; track.stop(); });
    if (typeof source.tab === 'number') await window.radio.closeDeck(source.tab).catch(() => {});
  }

  private async change(prepare: (signal: AbortSignal) => Promise<Source>, seconds: number) {
    const stale = this.preparing;
    this.request?.abort(abortError());
    const request = new AbortController();
    this.request = request;
    await stale?.catch(() => {});
    await this.fade?.done;
    request.signal.throwIfAborted();
    await this.init();
    request.signal.throwIfAborted();
    const preparation = prepare(request.signal);
    this.preparing = preparation;
    try {
      const source = await preparation;
      if (request.signal.aborted) {
        await this.release(source);
        throw abortError();
      }
      this.activate(source, seconds);
    } finally {
      if (this.preparing === preparation) this.preparing = undefined;
      if (this.request === request) this.request = undefined;
    }
  }

  private activate(source: Source, seconds: number) {
    const outgoing = this.active;
    const time = this.position;
    const remaining = Number.isFinite(time.duration) && time.duration > 0 ? Math.max(0, time.duration - time.time) : seconds;
    const duration = outgoing && this.playing ? Math.min(seconds, remaining) : 0;
    const now = this.context!.currentTime;
    this.active = source;
    this.lastBrowserAudio = -Infinity;
    clearInterval(this.poll);
    this.poll = undefined;
    if (duration && outgoing) {
      source.gain.gain.setValueAtTime(0, now);
      outgoing.gain.gain.setValueAtTime(1, now);
      source.gain.gain.linearRampToValueAtTime(1, now + duration);
      outgoing.gain.gain.linearRampToValueAtTime(0, now + duration);
      let finish!: () => void;
      const done = new Promise<void>(resolve => {
        const timer = setTimeout(() => finish(), duration * 1000 + 45);
        finish = () => {
          clearTimeout(timer);
          this.fade = undefined;
          void this.release(outgoing).finally(resolve);
        };
      });
      this.fade = { done, finish };
    } else {
      source.gain.gain.value = 1;
      void this.release(outgoing);
    }
    if (typeof source.tab === 'number') {
      this.poll = setInterval(() => void this.updateWeb(source), 350);
    }
    this.onUpdate();
  }

  private async updateWeb(source: Source) {
    if (this.polling || source.seek || this.active !== source || typeof source.tab !== 'number') return;
    this.polling = true;
    const revision = source.seekRevision;
    try {
      const before = source.state;
      const state = await window.radio.deckPlayback(source.tab);
      if (this.active !== source || source.seekRevision !== revision || !state) return;
      source.state = state;
      source.paused = state.paused;
      this.onUpdate();
      if (state.ended && !before?.ended) this.onEnded();
    } catch {
      if (this.active === source) this.lostCapture(source);
    } finally { this.polling = false; }
  }

  async playFile(id: string, seconds: number) {
    return this.change(async signal => {
      const file = new Audio();
      file.crossOrigin = 'anonymous';
      const source = this.connect(this.context!.createMediaElementSource(file));
      source.file = file;
      for (const event of ['timeupdate', 'durationchange', 'canplay', 'seeked', 'emptied', 'play', 'pause']) {
        file.addEventListener(event, () => { if (this.active === source) this.onUpdate(); });
      }
      file.onended = () => { if (this.active === source) this.onEnded(); };
      file.onerror = () => { if (this.active === source) this.lostCapture(source); };
      try {
        source.mediaURL = await window.radio.media(id);
        signal.throwIfAborted();
        file.src = source.mediaURL;
        await within(file.play(), signal, 12000, 'Файл не удалось подготовить');
        return source;
      } catch (error) {
        await this.release(source);
        if (isInterrupted(error)) throw error;
        throw Error('Не удалось открыть аудиофайл. Проверьте путь и формат.');
      }
    }, seconds);
  }

  private async capture(target: TabSource, signal: AbortSignal) {
    if (!navigator.mediaDevices?.getDisplayMedia) throw Error('Захват звука вкладки недоступен');
    let capture: () => void;
    const native = new Promise<MediaStream>((resolve, reject) => {
      capture = () => navigator.mediaDevices.getDisplayMedia({
        video: { width: 2, height: 2, frameRate: 1 },
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      }).then(resolve, reject);
      document.addEventListener('ldc-capture-tab', capture, { once: true, signal });
      window.radio.captureTab(target).catch(error => {
        document.removeEventListener('ldc-capture-tab', capture);
        reject(error);
      });
    });
    let stream: MediaStream;
    try { stream = await within(native, signal, 5000, 'Вкладка не открыла звуковой поток'); }
    catch (error) {
      void native.then(late => late.getTracks().forEach(track => track.stop()), () => {});
      throw error;
    } finally { document.removeEventListener('ldc-capture-tab', capture!); }
    try {
      signal.throwIfAborted();
      if (!stream.getAudioTracks().length) throw Error('Вкладка не предоставила аудио');
      const source = this.connect(this.context!.createMediaStreamSource(new MediaStream(stream.getAudioTracks())));
      source.stream = stream;
      source.tab = target;
      for (const track of stream.getTracks()) track.onended = () => { if (this.active === source) this.lostCapture(source); };
      return source;
    } catch (error) {
      stream.getTracks().forEach(track => track.stop());
      throw error;
    }
  }

  async playWeb(url: string, seconds: number, beforeFade = () => 0) {
    return this.change(async signal => {
      const id = await window.radio.openDeck(url);
      let source: Source | undefined;
      let analyser: AnalyserNode | undefined;
      try {
        const advance = beforeFade();
        const deadline = Date.now() + 25000 + Math.max(0, advance * 1000);
        let primed = false;
        const command = (action?: 'play' | 'pause' | number) => within(window.radio.deckPlayback(id, action), signal, 4000, 'Страница не ответила');
        while (Date.now() < deadline) {
          signal.throwIfAborted();
          const state = await command(source ? undefined : 'play');
          if (state?.playing) {
            if (!source) {
              source = await this.capture(id, signal);
              analyser = this.context!.createAnalyser();
              analyser.fftSize = 2048;
              source.input.connect(analyser);
            } else if (this.hasAudio(analyser!)) {
              if (!primed && advance > .25 && state.seekable) {
                primed = true;
                await command('pause');
                await command(videoStartTime(url));
                while (beforeFade() > .15 && Date.now() < deadline) await pause(100, signal);
                if (beforeFade() > .15) throw Error('Воспроизведение задержалось. Следующее видео можно запустить вручную.');
                await command('play');
              } else if (beforeFade() <= .15) {
                source.state = state;
                return source;
              }
            }
          }
          if (source?.stream?.getAudioTracks().every(track => track.readyState === 'ended')) break;
          await pause(source ? 90 : 300, signal);
        }
        throw Error('Видео не начало отдавать звук. Проверьте ссылку или откройте её в браузере.');
      } catch (error) {
        if (source) await this.release(source);
        else await window.radio.closeDeck(id).catch(() => {});
        throw error;
      } finally {
        if (analyser && source && !source.disposed) source.input.disconnect(analyser);
      }
    }, seconds);
  }

  private hasAudio(analyser: AnalyserNode) {
    const buffer = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(buffer);
    return buffer.some(sample => Math.abs(sample) > 0.0005);
  }

  startBrowser(tab: BrowserTabId, seconds: number) { return this.change(signal => this.capture(tab, signal), seconds); }

  async seekTo(seconds: number) {
    const source = this.active;
    if (!source || !this.canSeek) return;
    const time = Math.min(Math.max(0, seconds), this.position.duration);
    if (source.file) { source.file.currentTime = time; return; }
    const tab = source.tab;
    if (typeof tab !== 'number') return;
    const previous = source.seek;
    source.seekRevision = (source.seekRevision ?? 0) + 1;
    const operation = (async () => {
      await previous?.catch(() => {});
      if (this.active !== source) return;
      const result = await window.radio.deckPlayback(tab, time);
      if (result?.seekable) source.state = result;
      else throw Error('У этого видео перемотка сейчас недоступна.');
    })();
    source.seek = operation;
    try { await operation; }
    finally { if (source.seek === operation) source.seek = undefined; }
  }

  async control(action: MediaAction) {
    const source = this.active;
    if (!source) return;
    if (action === 'pause') {
      this.request?.abort(abortError());
      this.fade?.finish();
    }
    if (source.file) {
      if (action === 'play') await source.file.play();
      else source.file.pause();
    } else if (typeof source.tab === 'number') await window.radio.deckPlayback(source.tab, action);
    else if (source.tab) await window.radio.browserAction(action, source.tab);
    source.paused = action === 'pause';
    this.onUpdate();
  }

  private lostCapture(source: Source) {
    if (source !== this.active) return;
    this.active = undefined;
    clearInterval(this.poll);
    this.poll = undefined;
    void this.release(source);
    this.onCaptureEnded(source.tab);
  }

  async stop() {
    this.request?.abort(abortError());
    this.fade?.finish();
    clearInterval(this.poll);
    this.poll = undefined;
    const source = this.active;
    this.active = undefined;
    await this.release(source);
    this.onUpdate();
  }
}
