/** Runs inside Kenku's local renderer. Pure, self-contained, and tested with its serializer.
 * Preserves unrelated slices, including settings, without returning them to the bridge.
 */
export function mergeKenkuStorage(key: string, currentRaw: string, incomingRaw: string): string {
  const current = JSON.parse(currentRaw);
  const incoming = JSON.parse(incomingRaw);
  if (key === 'persist:player') {
    const old = JSON.parse(current.playlists || '{"playlists":{"byId":{},"allIds":[]},"tracks":{}}');
    const add = JSON.parse(incoming.playlists);
    for (const id of add.playlists.allIds) {
      const p = add.playlists.byId[id]; const newId = crypto.randomUUID(); const trackIds: string[] = [];
      for (const trackId of p.tracks) {
        const track = add.tracks[trackId]; if (!track) throw Error('Missing track');
        const newTrackId = crypto.randomUUID(); old.tracks[newTrackId] = { ...track, id: newTrackId }; trackIds.push(newTrackId);
      }
      old.playlists.byId[newId] = { ...p, id: newId, tracks: trackIds }; old.playlists.allIds.push(newId);
    }
    current.playlists = JSON.stringify(old);
  } else if (key === 'persist:root') {
    const old = JSON.parse(current.bookmarks || '{"bookmarks":{"byId":{},"allIds":[]}}');
    const add = JSON.parse(incoming.bookmarks);
    for (const id of add.bookmarks.allIds) {
      const newId = crypto.randomUUID(); old.bookmarks.byId[newId] = { ...add.bookmarks.byId[id], id: newId }; old.bookmarks.allIds.push(newId);
    }
    current.bookmarks = JSON.stringify(old);
  } else throw Error('Unsupported key');
  return JSON.stringify(current);
}
