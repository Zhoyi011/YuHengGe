const CACHE_VERSION = 'v4';
const STATIC_CACHE = `secret-static-${CACHE_VERSION}`;
const ASSET_CACHE = `secret-assets-${CACHE_VERSION}`;
const IMAGE_CACHE = `secret-images-${CACHE_VERSION}`;
const API_CACHE = `secret-api-${CACHE_VERSION}`;

const MAX_IMAGE_CACHE_ENTRIES = 50;

const STATIC_SHELL = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png'
];

// Helper: Trim cache to max entries
async function trimCache(cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length > maxEntries) {
    await cache.delete(keys[0]);
    trimCache(cacheName, maxEntries);
  }
}

// Install Event - Pre-cache shell assets
self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => {
      return cache.addAll(STATIC_SHELL).catch((err) => {
        console.warn('[SW] Static shell pre-cache warning:', err);
      });
    })
  );
});

// Activate Event - Clean up deprecated caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (![STATIC_CACHE, ASSET_CACHE, IMAGE_CACHE, API_CACHE].includes(key)) {
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// Fetch Event - Advanced Multi-Tier Cache Strategies
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);

  // 1. Skip Firebase backend auth & real-time websocket/firestore sync
  if (
    url.hostname.includes('firestore.googleapis.com') ||
    url.hostname.includes('identitytoolkit.googleapis.com') ||
    url.hostname.includes('securetoken.googleapis.com')
  ) {
    return;
  }

  // 2. High-Fidelity Images: Stale-While-Revalidate with Max Cache Pool Limit (50 entries)
  const isImage = 
    event.request.destination === 'image' ||
    url.pathname.match(/\.(png|jpg|jpeg|webp|avif|gif|svg)$/i) ||
    url.hostname.includes('cloudinary.com') ||
    url.hostname.includes('unsplash.com');

  if (isImage) {
    event.respondWith(
      caches.open(IMAGE_CACHE).then(async (cache) => {
        const cachedResponse = await cache.match(event.request);
        const fetchPromise = fetch(event.request)
          .then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              cache.put(event.request, networkResponse.clone());
              trimCache(IMAGE_CACHE, MAX_IMAGE_CACHE_ENTRIES);
            }
            return networkResponse;
          })
          .catch(() => cachedResponse);

        return cachedResponse || fetchPromise;
      })
    );
    return;
  }

  // 3. Static Bundles, CSS, JS, and Web Fonts: Cache-First (Instant Sub-1s Load)
  const isStaticAsset =
    url.pathname.startsWith('/assets/') ||
    url.pathname.match(/\.(js|css|woff2|woff|ttf|eot)$/i) ||
    url.hostname.includes('fonts.googleapis.com') ||
    url.hostname.includes('fonts.gstatic.com');

  if (isStaticAsset) {
    event.respondWith(
      caches.open(ASSET_CACHE).then(async (cache) => {
        const cachedResponse = await cache.match(event.request);
        if (cachedResponse) {
          return cachedResponse;
        }
        try {
          const networkResponse = await fetch(event.request);
          if (networkResponse && networkResponse.status === 200) {
            cache.put(event.request, networkResponse.clone());
          }
          return networkResponse;
        } catch (err) {
          return cachedResponse;
        }
      })
    );
    return;
  }

  // 4. API Endpoints: Network-First with Offline Fallback
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(event.request)
        .then(async (networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const cache = await caches.open(API_CACHE);
            cache.put(event.request, networkResponse.clone());
          }
          return networkResponse;
        })
        .catch(async () => {
          const cached = await caches.match(event.request);
          if (cached) return cached;
          return new Response(JSON.stringify({ error: 'Offline', offline: true }), {
            headers: { 'Content-Type': 'application/json' },
            status: 503
          });
        })
    );
    return;
  }

  // 5. Navigation Requests (SPA Fallback): Network-First to ensure latest shell, with index.html fallback
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const responseToCache = networkResponse.clone();
            caches.open(STATIC_CACHE).then((cache) => {
              cache.put('/', responseToCache);
            });
          }
          return networkResponse;
        })
        .catch(async () => {
          const cached = await caches.match('/');
          return cached || caches.match('/index.html');
        })
    );
    return;
  }

  // Default: Network with Cache Fallback
  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      return cachedResponse || fetch(event.request);
    })
  );
});

// Native Android Background Notification Handlers
self.addEventListener('push', (event) => {
  let data = { title: '私密阅读专栏', body: '您有新的消息。', icon: '/favicon.ico' };
  if (event.data) {
    try {
      data = event.data.json();
    } catch (e) {
      data = { title: '私密阅读专栏', body: event.data.text(), icon: '/favicon.ico' };
    }
  }

  const options = {
    body: data.body,
    icon: data.icon || 'https://images.unsplash.com/photo-1544716278-ca5e3f4abd8c?auto=format&fit=crop&w=192&q=80',
    badge: 'https://images.unsplash.com/photo-1544716278-ca5e3f4abd8c?auto=format&fit=crop&w=192&q=80',
    vibrate: [100, 50, 100],
    data: {
      url: data.url || '/'
    },
    tag: 'secret-reading-push',
    renotify: true,
    actions: [
      { action: 'open', title: '立即查看' },
      { action: 'close', title: '忽略' }
    ]
  };

  event.waitUntil(
    self.registration.showNotification(data.title, options)
  );
});

// Diagnostic system test notifications from React app
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (event.data && event.data.type === 'TRIGGER_TEST_NOTIFICATION') {
    const payload = event.data.payload || {};
    const delay = payload.delay || 0;
    
    setTimeout(() => {
      const options = {
        body: payload.body || '测试系统级通知，连接已成功建立！',
        icon: payload.icon || 'https://images.unsplash.com/photo-1544716278-ca5e3f4abd8c?auto=format&fit=crop&w=192&q=80',
        badge: 'https://images.unsplash.com/photo-1544716278-ca5e3f4abd8c?auto=format&fit=crop&w=192&q=80',
        vibrate: [200, 100, 200],
        tag: 'secret-reading-system-test',
        renotify: true,
        requireInteraction: true,
        data: {
          url: payload.url || '/'
        },
        actions: [
          { action: 'open', title: '打开应用' },
          { action: 'close', title: '关闭' }
        ]
      };

      self.registration.showNotification(payload.title || '🔔 系统级通知测试', options);
    }, delay);
  }
});

// Handle notification interaction (click actions)
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  if (event.action === 'close') {
    return;
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      const targetUrl = event.notification.data?.url || '/';
      
      for (const client of clientList) {
        if (client.url.includes(self.location.host) && 'focus' in client) {
          client.postMessage({ type: 'NAVIGATE', url: targetUrl });
          return client.focus();
        }
      }
      
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
