/**
 * Picks up what was shared to Daybook from another app. The service worker
 * (public/share-target.js) has put it in a cache and opened the app with
 * ?shared=<id>; this reads it back and clears it.
 */

const SHARE_CACHE = 'daybook-shared';

export interface Shared {
  files: File[];
  text: string;
}

/** Null when there is nothing (already picked up, or the browser dropped it). */
export async function takeShared(id: string): Promise<Shared | null> {
  if (!/^[a-z0-9]+$/.test(id) || typeof caches === 'undefined') return null;
  const cache = await caches.open(SHARE_CACHE);
  const base = new URL(`__shared/${id}/`, new URL('./', document.baseURI));
  const indexResponse = await cache.match(new URL('index', base));
  if (!indexResponse) return null;
  const index = (await indexResponse.json()) as { text?: string; files?: { name: string; type: string }[] };
  const files: File[] = [];
  for (const [i, meta] of (index.files ?? []).entries()) {
    const response = await cache.match(new URL(String(i), base));
    if (response) files.push(new File([await response.blob()], meta.name || `shared-${i}`, { type: meta.type }));
  }
  for (const key of await cache.keys()) await cache.delete(key);
  return { files, text: (index.text ?? '').trim() };
}
