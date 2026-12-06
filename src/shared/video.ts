/** Normalize YouTube's public single-video link variants for the built-in browser. */
export function youtubeVideo(raw: string): URL | undefined {
  const url = new URL(raw);
  const host = url.hostname.toLowerCase();
  let id: string | null = null;
  if (host === 'youtu.be') id = url.pathname.split('/')[1];
  else if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'www.youtube-nocookie.com'].includes(host)) {
    id = url.pathname === '/watch' ? url.searchParams.get('v') : /^\/(?:shorts|live|embed)\/([^/]+)\/?$/.exec(url.pathname)?.[1] ?? null;
  }
  if (!id || !/^[\w-]{11}$/.test(id)) return;
  const normalized = new URL('https://www.youtube.com/watch');
  normalized.searchParams.set('v', id);
  for (const name of ['t', 'start'] as const) {
    const value = url.searchParams.get(name);
    if (value) normalized.searchParams.set(name, value);
  }
  return normalized;
}

export function youtubeThumbnail(raw: string): string | undefined {
  const id = youtubeVideo(raw)?.searchParams.get('v');
  return id ? `https://i.ytimg.com/vi/${id}/mqdefault.jpg` : undefined;
}

export function rutubeVideo(raw: string): { id: string; preview: URL } | undefined {
  const url = new URL(raw);
  if (url.hostname !== 'rutube.ru' && url.hostname !== 'www.rutube.ru') return;
  const id = /^\/(?:video|shorts|play\/embed)\/([a-f0-9]{32})\/?$/i.exec(url.pathname)?.[1];
  if (!id) return;
  const preview = new URL(`https://rutube.ru/play/embed/${id}/`);
  const access = url.searchParams.get('p');
  if (access) preview.searchParams.set('p', access);
  return { id, preview };
}

export function videoPreviewPage(url: string): string {
  return youtubeVideo(url)?.href ?? rutubeVideo(url)?.preview.href ?? url;
}

export function videoStartTime(url: string): number {
  const params = new URL(url).searchParams;
  const value = params.get('t') ?? params.get('start') ?? '';
  if (/^\d+(?:\.\d+)?s?$/.test(value)) { const seconds = Number.parseFloat(value); return Number.isFinite(seconds) ? seconds : 0; }
  const parts = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value);
  const seconds = parts ? Number(parts[1] || 0) * 3600 + Number(parts[2] || 0) * 60 + Number(parts[3] || 0) : 0;
  return Number.isFinite(seconds) ? seconds : 0;
}
