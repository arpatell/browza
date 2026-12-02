/* The Vite build supplies CACHE and FILES. */
const shellPrefix = 'browza-shell-';
const olderShell = (keys) => keys.filter((key) => key.startsWith(shellPrefix) && key !== CACHE).at(-1);

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then(async (cache) => {
    await cache.addAll(FILES.map((file) => new Request(file, { cache: 'reload' })));
    await self.skipWaiting();
  }));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then(async (keys) => {
    // An open tab can still need lazy chunks from the preceding build.
    const previous = olderShell(keys);
    await Promise.all(keys.filter((key) => key.startsWith(shellPrefix) && key !== CACHE && key !== previous).map((key) => caches.delete(key)));
    await self.clients.claim();
  }));
});

async function navigate(request) {
  const shell = await caches.match('/index.html', { cacheName: CACHE });
  return shell ?? fetch(request);
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate' && (url.pathname === '/' || url.pathname === '/index.html')) {
    event.respondWith(navigate(request));
    return;
  }
  const path = url.pathname;
  if (FILES.includes(path)) {
    event.respondWith(caches.open(CACHE).then(async (cache) => await cache.match(path) ?? fetch(request)));
  } else if (OPTIONAL.includes(path)) {
    event.respondWith(caches.open('browza-runtime').then(async (cache) => {
      const cached = await cache.match(path);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) await cache.put(path, response.clone());
      return response;
    }));
  } else if (path.startsWith('/assets/')) {
    event.respondWith((async () => {
      const previous = olderShell(await caches.keys());
      return (previous && await caches.match(path, { cacheName: previous })) || fetch(request);
    })());
  }
});
