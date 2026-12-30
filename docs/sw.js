// Bump this version whenever any app-shell asset changes.
const CACHE_VERSION = 'faustova-shell-v4';
const SCOPE = self.registration.scope;
const CACHE_NAME = `${CACHE_VERSION}:${SCOPE}`;
const SHELL_PATHS = [
  './', './index.html', './app.css', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable.png', './icons/icon.svg',
  './js/app.js', './js/domain.js', './js/quote-engine.js', './js/storage.js', './js/auto-backups.js',
  './data/catalog.json', './data/morphotypes.json',
];
const SHELL_URLS = new Set(SHELL_PATHS.map(path => new URL(path, SCOPE).href));
const INDEX_URL = new URL('./index.html', SCOPE).href;
const ROOT_URL = new URL('./', SCOPE).href;

function rejectedResponse(url) {
  const error = new Error(`Invalid app-shell response: ${url}`);
  error.code = 'INVALID_SHELL_RESPONSE';
  return error;
}

async function validateResponse(response, expectedURL) {
  if (!response.ok || response.status === 206 || response.type === 'opaque'
    || response.url !== expectedURL || !SHELL_URLS.has(expectedURL)) throw rejectedResponse(expectedURL);
  const mime = (response.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
  const path = new URL(expectedURL).pathname;
  let validType;
  if (expectedURL === ROOT_URL || expectedURL === INDEX_URL) {
    validType = mime === 'text/html';
    const html = validType ? await response.clone().text() : '';
    const marker = html.match(/<meta\b[^>]*\bname\s*=\s*["']faustova-app["'][^>]*>/i)?.[0];
    if (!marker || !/\bcontent\s*=\s*["']1["']/i.test(marker)) throw rejectedResponse(expectedURL);
  } else if (path.endsWith('.js')) {
    validType = ['text/javascript', 'application/javascript', 'application/ecmascript', 'text/ecmascript'].includes(mime);
  } else if (path.endsWith('.css')) validType = mime === 'text/css';
  else if (path.endsWith('.json')) validType = mime === 'application/json';
  else if (path.endsWith('.webmanifest')) validType = ['application/manifest+json', 'application/json'].includes(mime);
  else if (path.endsWith('.png')) validType = mime === 'image/png';
  else if (path.endsWith('.svg')) validType = mime === 'image/svg+xml';
  if (!validType) throw rejectedResponse(expectedURL);
  return response;
}

async function installShell() {
  // Validate every downloaded resource before creating or changing any cache.
  const responses = await Promise.all([...SHELL_URLS].map(async url => {
    const response = await fetch(new Request(url, { cache: 'reload', credentials: 'same-origin' }));
    await validateResponse(response, url);
    return [url, response];
  }));
  const cache = await caches.open(CACHE_NAME);
  // Re-installing the identical release must not destroy a working cache if
  // storage fills up. A release with changed assets needs a new CACHE_VERSION.
  const existing = await Promise.all([...SHELL_URLS].map(url => cache.match(url)));
  if (existing.every(Boolean)) return;
  try {
    // Installation completes only after all assets have been persisted.
    for (const [url, response] of responses) await cache.put(url, response);
  } catch (error) {
    await caches.delete(CACHE_NAME);
    throw error;
  }
}

self.addEventListener('install', event => { event.waitUntil(installShell()); });

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith('faustova-shell-')
      && name.endsWith(`:${SCOPE}`) && name !== CACHE_NAME).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

async function navigation(request, resourceURL) {
  const cache = await caches.open(CACHE_NAME);
  let response;
  try { response = await fetch(request); }
  catch (error) {
    const cached = await cache.match(INDEX_URL);
    if (cached) return cached;
    throw error;
  }
  // Return the host's authentication/error response as-is; it must never become
  // the offline shell. Only a network failure uses the offline navigation page.
  try {
    await validateResponse(response, resourceURL);
    await cache.put(resourceURL, response.clone());
  } catch { /* An invalid response or a cache write failure cannot replace the shell. */ }
  return response;
}

async function staticAsset(request, resourceURL) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(resourceURL);
  if (cached) return cached;
  const response = await fetch(request);
  await validateResponse(response, resourceURL);
  // A full cache is installed ahead of time; this only repairs an evicted asset.
  try { await cache.put(resourceURL, response.clone()); }
  catch { /* The valid network response remains usable when cache storage is full. */ }
  return response;
}

self.addEventListener('fetch', event => {
  const request = event.request;
  const resource = new URL(request.url);
  // App sections share one document; fragments do not identify a network resource.
  resource.hash = '';
  const resourceURL = resource.href;
  if (request.method !== 'GET' || !SHELL_URLS.has(resourceURL)) return;
  if (request.mode === 'navigate') {
    if (resourceURL === ROOT_URL || resourceURL === INDEX_URL) event.respondWith(navigation(request, resourceURL));
    return;
  }
  event.respondWith(staticAsset(request, resourceURL));
});

self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') event.waitUntil(self.skipWaiting());
});
