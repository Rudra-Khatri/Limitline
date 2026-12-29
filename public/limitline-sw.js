const home = self.registration.scope;
const launchPages = new Set([home, new URL('index.html', home).href]);

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', event => {
  if (event.request.mode !== 'navigate') return;
  const url = new URL(event.request.url);
  url.search = '';
  if (!launchPages.has(url.href)) return;

  // Keep installed launches on the same live release as the browser tab.
  event.respondWith(fetch(event.request).catch(() => new Response(`<!doctype html>
    <html lang="en">
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Limitline</title>
      <style>
        body { min-height: 100svh; margin: 0; display: grid; place-items: center; text-align: center;
          background: #0a0b0e; color: #f4f6f9; font: 1rem system-ui, sans-serif; }
        main { padding: 24px; }
        h1 { font-style: italic; }
        a { display: inline-block; padding: .85rem 1.3rem; background: #e02830; color: #ffffff;
          border-radius: 2px; font-weight: 700; text-decoration: none; letter-spacing: .04em; text-transform: uppercase; }
      </style>
      <main><h1>LIMITLINE</h1><p>Connect to the internet to load the game.</p><a href="">Try again</a></main>
    </html>`, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});
