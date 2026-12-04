/*
 * Daybook as a share target. When a screenshot, a statement or some text is
 * shared to Daybook from another app (Android's Share menu), the browser POSTs
 * it here. The service worker keeps it in a cache for a moment and opens the
 * app, which picks it up (src/lib/shared.ts). Loaded into the generated
 * service worker through workbox `importScripts` (vite.config.ts).
 */
const SHARE_CACHE = 'daybook-shared';

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'POST' || !url.pathname.endsWith('/share-target')) return;
  event.respondWith(
    (async () => {
      const id = Date.now().toString(36);
      const app = new URL(`./?shared=${id}`, self.registration.scope);
      try {
        const form = await event.request.formData();
        const files = form.getAll('files').filter((f) => typeof f !== 'string' && f.size > 0);
        const text = ['title', 'text', 'url']
          .map((name) => form.get(name))
          .filter((v) => typeof v === 'string' && v.trim())
          .join('\n');
        const cache = await caches.open(SHARE_CACHE);
        // Only the latest share matters; anything left from before is dropped.
        for (const old of await cache.keys()) await cache.delete(old);
        const base = new URL(`__shared/${id}/`, self.registration.scope);
        await Promise.all(
          files.map((file, i) =>
            cache.put(new URL(String(i), base), new Response(file, { headers: { 'content-type': file.type || 'application/octet-stream' } })),
          ),
        );
        const index = { text, files: files.map((file) => ({ name: file.name, type: file.type })) };
        await cache.put(new URL('index', base), new Response(JSON.stringify(index), { headers: { 'content-type': 'application/json' } }));
      } catch {
        app.searchParams.set('shared', 'failed');
      }
      return Response.redirect(app.href, 303);
    })(),
  );
});
