import { nativeImage } from 'electron';
import type { AmbientPalette, VideoMetadata } from '../shared/api';
import { paletteFromBgra } from '../shared/ambient';
import { rutubeVideo, youtubeThumbnail, youtubeVideo } from '../shared/video';

export async function videoMetadata(raw: string): Promise<VideoMetadata | null> {
  const youtube = youtubeVideo(raw);
  const rutube = rutubeVideo(raw);
  const endpoint = youtube ? new URL('https://www.youtube.com/oembed')
    : rutube ? new URL(`https://rutube.ru/api/video/${rutube.id}/`) : undefined;
  if (!endpoint) return null;
  if (youtube) {
    endpoint.searchParams.set('url', youtube.href);
  }
  endpoint.searchParams.set('format', 'json');
  try {
    const response = await fetch(endpoint, { redirect: 'error', signal: AbortSignal.timeout(4500), headers: { Accept: 'application/json' } });
    if (!response.ok) return null;
    const data = await response.json();
    const title = typeof data?.title === 'string' ? data.title.trim().slice(0, 500) : '';
    if (!title) return null;
    let poster = youtube ? youtubeThumbnail(raw) : undefined;
    if (rutube && typeof data.thumbnail_url === 'string') {
      const url = URL.parse(data.thumbnail_url);
      if (url?.protocol === 'https:' && ['pic.rutube.ru', 'pic.rtbcdn.su', 'pic.rutubelist.ru'].includes(url.hostname) && !url.username && !url.password) poster = url.href;
    }
    return { title, poster };
  } catch { return null; }
}

export async function videoPalette(raw: string): Promise<AmbientPalette | null> {
  const poster = youtubeThumbnail(raw) ?? (rutubeVideo(raw) ? (await videoMetadata(raw))?.poster : undefined);
  if (!poster) return null;
  try {
    const response = await fetch(poster, { redirect: 'error', signal: AbortSignal.timeout(4000) });
    if (!response.ok || !/^image\//.test(response.headers.get('content-type') ?? '')) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 750_000) return null;
    const image = nativeImage.createFromBuffer(bytes);
    return image.isEmpty() ? null : paletteFromBgra(image.resize({ width: 36, height: 20 }).toBitmap());
  } catch { return null; }
}
