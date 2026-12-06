import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rutubeVideo, videoPreviewPage, videoStartTime, youtubeThumbnail, youtubeVideo } from '../src/shared/video';
import { paletteFromBgra } from '../src/shared/ambient';
import { videoMetadata } from '../src/main/video-preview';

test('YouTube watch, share, shorts and live links resolve to an individual video', () => {
  for (const url of [
    'https://www.youtube.com/watch?v=ABCDEFGHIjk&list=PL1&t=71s',
    'https://youtu.be/ABCDEFGHIjk?t=71s&si=tracking',
    'https://m.youtube.com/shorts/ABCDEFGHIjk?t=71s',
    'https://www.youtube.com/live/ABCDEFGHIjk?t=71s'
  ]) assert.equal(youtubeVideo(url)?.href, 'https://www.youtube.com/watch?v=ABCDEFGHIjk&t=71s');
});

test('Builds trusted preview URLs and thumbnails without treating lookalike hosts as providers', () => {
  const id = '7716bd3e665725c3c008ae7ab4ff02e2';
  assert.equal(youtubeThumbnail('https://youtu.be/ABCDEFGHIjk'), 'https://i.ytimg.com/vi/ABCDEFGHIjk/mqdefault.jpg');
  assert.equal(youtubeThumbnail('https://youtube.com.example.org/watch?v=ABCDEFGHIjk'), undefined);
  assert.equal(videoPreviewPage(`https://rutube.ru/video/${id}/?p=link-access`), `https://rutube.ru/play/embed/${id}/?p=link-access`);
  assert.equal(rutubeVideo(`https://rutube.ru.example.org/video/${id}/`), undefined);
  assert.equal(videoPreviewPage('https://example.org/clip.mp4'), 'https://example.org/clip.mp4');
});

test('Confirms provider titles, keeps lookup on known endpoints, and rejects unrelated image hosts', async t => {
  const url = 'https://rutube.ru/video/7716bd3e665725c3c008ae7ab4ff02e2/?p=local-link';
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (target: URL) => {
    calls.push(target.href);
    return Response.json({ title: 'Проверенный ролик', thumbnail_url: 'https://pic.rtbcdn.su/video/poster.jpg', html: '<script>ignored</script>' });
  });
  assert.deepEqual(await videoMetadata(url), { title: 'Проверенный ролик', poster: 'https://pic.rtbcdn.su/video/poster.jpg' });
  assert.deepEqual(await videoMetadata('https://youtu.be/ABCDEFGHIjk'), { title: 'Проверенный ролик', poster: 'https://i.ytimg.com/vi/ABCDEFGHIjk/mqdefault.jpg' });
  assert.equal(await videoMetadata('https://example.org/video'), null);
  assert.equal(calls.length, 2);
  assert.ok(!calls[0].includes('local-link'));
  assert.equal(new URL(calls[1]).hostname, 'www.youtube.com');
  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', async () => Response.json({ title: 'Видео', thumbnail_url: 'https://example.org/image.png' }));
  assert.deepEqual(await videoMetadata(url), { title: 'Видео', poster: undefined });
});

test('General links and playlist-only URLs remain unchanged for the browser', () => {
  assert.equal(youtubeVideo('https://www.youtube.com/playlist?list=PL1'), undefined);
  assert.equal(youtubeVideo('https://youtube.com.example.com/watch?v=ABCDEFGHIjk'), undefined);
  assert.equal(youtubeVideo('https://www.youtube.com/watch?v=bad'), undefined);
});

test('Rewinds a prepared video to the requested start offset', () => {
  assert.equal(videoStartTime('https://youtu.be/ABCDEFGHIjk?t=1h2m11s'), 3731);
  assert.equal(videoStartTime('https://youtu.be/ABCDEFGHIjk?start=71.5'), 71.5);
  assert.equal(videoStartTime('https://youtu.be/ABCDEFGHIjk?t=bad'), 0);
});

test('Thumbnail palette represents the strongest distinct colors and ignores black borders', () => {
  const pixels = Uint8Array.from([0, 0, 0, 255, 30, 60, 240, 255, 30, 60, 240, 255, 240, 80, 30, 255]);
  assert.deepEqual(paletteFromBgra(pixels), { left: '#f03c1e', right: '#1e50f0' });
  assert.equal(paletteFromBgra(Uint8Array.of(2, 2, 2, 255)), null);
});
