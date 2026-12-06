import { Client, GatewayIntentBits, ChannelType, PermissionFlagsBits, Events } from 'discord.js';
import { joinVoiceChannel, createAudioPlayer, createAudioResource, StreamType, NoSubscriberBehavior, entersState, VoiceConnectionStatus, type VoiceConnection } from '@discordjs/voice';
import { Readable } from 'node:stream';
import type { AppStatus, VoiceTarget } from '../shared/api';

/** A bounded live source. Drop oldest frames instead of accumulating minutes of delayed audio. */
export class LivePCM extends Readable {
  private frames: Buffer[] = [];
  dropped = 0;
  constructor() { super({ highWaterMark: 3840 * 3 }); }
  override _read() { while (this.frames.length && this.push(this.frames.shift())) { /* drain */ } }
  enqueue(frame: Buffer) {
    if (this.destroyed) return;
    if (this.frames.length >= 5) { this.frames.shift(); this.dropped++; }
    this.frames.push(frame);
    if (this.readableLength < this.readableHighWaterMark) this._read();
  }
  override _destroy(error: Error | null, callback: (error?: Error | null) => void) { this.frames = []; callback(error); }
}

export class DiscordOutput {
  private client?: Client;
  private connection?: VoiceConnection;
  private voiceTarget?: VoiceTarget;
  private source?: LivePCM;
  private player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Play } });
  private busy = false;
  private current: AppStatus = { bot: 'Бот не подключён', voice: 'Вне канала', inVoice: false };
  constructor(private emit: (s: AppStatus) => void) {
    this.player.on('error', () => this.status({ error: 'Ошибка кодирования аудио. Переподключите голосовой канал.' }));
  }
  private status(patch: Partial<AppStatus>) { this.current = { ...this.current, error: undefined, ...patch }; this.emit(this.current); }
  async connect(token: string, restoreVoice = false) {
    if (this.busy) throw Error('Подключение уже выполняется');
    this.busy = true;
    try {
      if (!restoreVoice) this.voiceTarget = undefined;
      await this.closeClient();
      const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
      this.client = client;
      const ready = () => { if (this.client === client) this.status({ bot: client.user?.username ?? 'Бот подключён' }); };
      const reconnecting = () => { if (this.client === client) this.status({ bot: 'Discord переподключается' }); };
      client.on(Events.Error, () => { if (this.client === client) this.status({ error: 'Ошибка соединения Discord. Проверьте сеть.' }); });
      client.on(Events.ShardDisconnect, reconnecting);
      client.on(Events.ShardReconnecting, reconnecting);
      client.on(Events.ShardResume, ready);
      client.on(Events.ClientReady, ready);
      this.status({ bot: 'Подключение…' });
      let timer: ReturnType<typeof setTimeout>;
      try {
        await Promise.race([client.login(token), new Promise((_, reject) => { timer = setTimeout(() => reject(Error('timeout')), 25000); })]);
      } finally { clearTimeout(timer!); }
      if (!client.isReady()) await new Promise<void>((resolve, reject) => {
        const t = setTimeout(() => { client.removeListener(Events.ClientReady, ready); reject(Error('timeout')); }, 15000);
        const ready = () => { clearTimeout(t); resolve(); }; client.once(Events.ClientReady, ready);
      });
      if (this.client !== client) throw Error('Подключение отменено');
      const guilds = client.guilds.cache.map(g => ({ id: g.id, name: g.name }));
      if (this.voiceTarget) {
        try { await this.openVoice(this.voiceTarget); }
        catch {
          this.releaseVoice();
          this.status({ error: 'Бот подключён. Вернуться в голосовой канал не удалось.' });
        }
      }
      return guilds;
    } catch {
      await this.closeClient();
      throw Error('Не удалось подключить бота. Проверьте токен, доступ к Discord и приглашение бота на сервер.');
    } finally { this.busy = false; }
  }
  async channels(guildId: string) {
    const g = this.client?.guilds.cache.get(guildId);
    if (!g) throw Error('Сервер недоступен');
    await g.channels.fetch();
    const me = g.members.me ?? await g.members.fetchMe();
    return g.channels.cache.filter(c => c.type === ChannelType.GuildVoice && !!c.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak])).map(c => ({ id: c.id, name: c.name }));
  }
  async join(guildId: string, channelId: string) {
    if (this.busy) throw Error('Дождитесь завершения подключения');
    this.busy = true;
    this.voiceTarget = { guildId, channelId };
    try { await this.openVoice(this.voiceTarget); }
    catch {
      this.releaseVoice();
      throw Error('Голосовой канал недоступен. Проверьте права бота и сеть (UDP).');
    } finally { this.busy = false; }
  }
  private async openVoice(target: VoiceTarget) {
    const { guildId, channelId } = target;
    const guild = this.client?.guilds.cache.get(guildId);
    const channel = (await this.channels(guildId)).find(item => item.id === channelId);
    if (!guild || !channel || this.voiceTarget !== target) throw Error('Голосовой канал недоступен');
    this.releaseVoice();
    this.status({ voice: 'Подключение к голосу…' });
    const connection = joinVoiceChannel({ guildId, channelId, adapterCreator: guild.voiceAdapterCreator, selfDeaf: true, selfMute: false });
    this.connection = connection;
    connection.on('error', () => {
      if (this.connection === connection) this.status({ error: 'Ошибка Discord Voice. Проверьте сеть и доступ UDP.' });
    });
    connection.on(VoiceConnectionStatus.Disconnected, async () => {
      if (this.connection !== connection || !this.source) return;
      this.status({ voice: 'Восстановление голоса…', inVoice: false });
      try {
        await entersState(connection, VoiceConnectionStatus.Ready, 20000);
        if (this.connection === connection) this.status({ voice: channel.name, inVoice: true, voiceTarget: target });
      } catch { if (this.connection === connection) this.releaseVoice(); }
    });
    connection.on(VoiceConnectionStatus.Destroyed, () => {
      if (this.connection === connection) this.releaseVoice();
    });
    await entersState(connection, VoiceConnectionStatus.Ready, 20000);
    if (this.connection !== connection) throw Error('Подключение отменено');
    this.source = new LivePCM();
    this.player.play(createAudioResource(this.source, { inputType: StreamType.Raw }));
    connection.subscribe(this.player);
    this.status({ voice: channel.name, inVoice: true, voiceTarget: target });
  }
  push(data: Buffer) { this.source?.enqueue(data); }
  private releaseVoice() {
    const c = this.connection; this.connection = undefined;
    if (c && c.state.status !== VoiceConnectionStatus.Destroyed) c.destroy();
    this.player.stop(true); this.source?.destroy(); this.source = undefined;
    this.status({ voice: 'Вне канала', inVoice: false, voiceTarget: undefined });
  }
  leave() { this.voiceTarget = undefined; this.releaseVoice(); }
  private async closeClient() {
    const client = this.client;
    this.client = undefined;
    this.releaseVoice();
    await client?.destroy();
    this.status({ bot: 'Бот не подключён' });
  }
  async disconnect() { this.voiceTarget = undefined; await this.closeClient(); }
}
