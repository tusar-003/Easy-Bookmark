const browserAPI = typeof browser !== 'undefined' ? browser : chrome;

const FAVICON_CACHE_KEY = 'faviconCache';
const DEFAULT_FAVICON_URL = 'icons/default-favicon.svg';
const SUCCESS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const RETRY_BASE_MS = 15 * 60 * 1000;
const RETRY_MAX_MS = 24 * 60 * 60 * 1000;
const PROBE_TIMEOUT_MS = 6000;
const MAX_CONCURRENT_PROBES = 6;
const MAX_CACHE_ENTRIES = 1000;
const CACHE_FLUSH_DELAY_MS = 400;

let memoryCache = null;
let cacheReadyPromise = null;
let flushTimer = null;
let flushChain = Promise.resolve();
let requestCounter = 0;

const dirtyEntries = new Map();
const deletedOrigins = new Set();
const inFlightByOrigin = new Map();
const probeQueue = [];
let activeProbes = 0;

const pendingElements = new WeakMap();
let visibilityObserver = null;

export const storage = {
  get: (keys) => browserAPI.storage.local.get(keys),
  set: (data) => browserAPI.storage.local.set(data),
};

export const topSites = {
  get: () => browserAPI.topSites.get(),
};

export const history = {
  deleteUrl: (url) => browserAPI.history.deleteUrl({ url }),
};

export const bookmarks = {
  getTree: () => browserAPI.bookmarks.getTree(),
  create: ({ title, url }) => browserAPI.bookmarks.create({ title, url }),
  update: (id, { title, url }) => browserAPI.bookmarks.update(id, { title, url }),
  remove: (id) => browserAPI.bookmarks.remove(id),
};

export function extractDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function getOrigin(url) {
  try {
    const parsed = new URL(url);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
      return null;
    }
    return parsed.origin && parsed.origin !== 'null' ? parsed.origin : null;
  } catch {
    return null;
  }
}

function pruneCacheIfNeeded(cache) {
  if (cache.size <= MAX_CACHE_ENTRIES) return;
  const entries = Array.from(cache.entries()).sort(
    (a, b) => (a[1].updatedAt || 0) - (b[1].updatedAt || 0),
  );
  const excess = cache.size - MAX_CACHE_ENTRIES;
  for (let i = 0; i < excess; i++) {
    cache.delete(entries[i][0]);
  }
}

function setCacheEntry(cache, origin, entry) {
  cache.set(origin, entry);
  deletedOrigins.delete(origin);
  dirtyEntries.set(origin, entry);
  scheduleCacheFlush();
}

function flushCacheNow() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (dirtyEntries.size === 0 && deletedOrigins.size === 0) return;

  const updates = new Map(dirtyEntries);
  const removals = new Set(deletedOrigins);
  dirtyEntries.clear();
  deletedOrigins.clear();

  flushChain = flushChain
    .then(async () => {
      const result = await storage.get([FAVICON_CACHE_KEY]);
      const latestRaw = result?.[FAVICON_CACHE_KEY];
      const merged = new Map();

      if (latestRaw && typeof latestRaw === 'object') {
        for (const [origin, entry] of Object.entries(latestRaw)) {
          if (entry && typeof entry === 'object' && (entry.status === 'ok' || entry.status === 'failed')) {
            merged.set(origin, entry);
          }
        }
      }

      for (const origin of removals) {
        merged.delete(origin);
      }

      for (const [origin, entry] of updates.entries()) {
        const existing = merged.get(origin);
        // Preserve newer tab-captured icons over older /favicon.ico probe results.
        if (
          existing?.status === 'ok' &&
          existing.source === 'tab' &&
          entry.source !== 'tab' &&
          (existing.updatedAt || 0) >= (entry.updatedAt || 0)
        ) {
          continue;
        }
        merged.set(origin, entry);
      }

      pruneCacheIfNeeded(merged);
      memoryCache = merged;
      await storage.set({ [FAVICON_CACHE_KEY]: Object.fromEntries(merged) });
    })
    .catch(() => {});
}

function scheduleCacheFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(flushCacheNow, CACHE_FLUSH_DELAY_MS);
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushCacheNow);
}

if (browserAPI.storage?.onChanged) {
  browserAPI.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' || !changes[FAVICON_CACHE_KEY]) return;
    const nextRaw = changes[FAVICON_CACHE_KEY].newValue;
    if (!nextRaw || typeof nextRaw !== 'object') return;

    const updated = new Map();
    for (const [origin, entry] of Object.entries(nextRaw)) {
      if (entry && typeof entry === 'object' && (entry.status === 'ok' || entry.status === 'failed')) {
        updated.set(origin, entry);
      }
    }
    memoryCache = updated;

    if (typeof document === 'undefined') return;
    document.querySelectorAll('img[data-favicon-origin][data-favicon-fallback="1"]').forEach((img) => {
      const origin = img.dataset.faviconOrigin;
      const entry = updated.get(origin);
      if (entry?.status === 'ok' && entry.url) {
        pendingElements.delete(img);
        visibilityObserver?.unobserve(img);
        const seq = img.dataset.faviconSeq || '';
        applyResolvedIcon(img, entry.url, origin, seq);
      }
    });
  });
}

function ensureCacheLoaded() {
  if (memoryCache) return Promise.resolve(memoryCache);
  if (!cacheReadyPromise) {
    cacheReadyPromise = storage
      .get([FAVICON_CACHE_KEY])
      .then((result) => {
        const raw = result?.[FAVICON_CACHE_KEY];
        const map = new Map();
        if (raw && typeof raw === 'object') {
          for (const [origin, entry] of Object.entries(raw)) {
            if (entry && typeof entry === 'object' && (entry.status === 'ok' || entry.status === 'failed')) {
              map.set(origin, entry);
            }
          }
        }
        memoryCache = map;
        return memoryCache;
      })
      .catch(() => {
        memoryCache = new Map();
        return memoryCache;
      });
  }
  return cacheReadyPromise;
}

function pumpProbeQueue() {
  while (activeProbes < MAX_CONCURRENT_PROBES && probeQueue.length > 0) {
    const job = probeQueue.shift();
    activeProbes++;
    job()
      .catch(() => {})
      .finally(() => {
        activeProbes--;
        pumpProbeQueue();
      });
  }
}

function probeFaviconUrl(faviconUrl) {
  return new Promise((resolve) => {
    const probe = new Image();
    let settled = false;

    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      probe.onload = null;
      probe.onerror = null;
      if (!ok) probe.src = '';
      resolve(ok);
    };

    const timer = setTimeout(() => finish(false), PROBE_TIMEOUT_MS);

    probe.decoding = 'async';
    probe.onload = () => {
      finish(probe.naturalWidth > 0 && probe.naturalHeight > 0);
    };
    probe.onerror = () => finish(false);
    probe.src = faviconUrl;
  });
}

function enqueueOriginProbe(origin) {
  if (inFlightByOrigin.has(origin)) {
    return inFlightByOrigin.get(origin);
  }

  const targetUrl = `${origin}/favicon.ico`;

  const promise = new Promise((resolve) => {
    probeQueue.push(async () => {
      const ok = await probeFaviconUrl(targetUrl);
      const cache = await ensureCacheLoaded();
      const existing = cache.get(origin);
      const now = Date.now();

      if (existing?.status === 'ok' && existing.source === 'tab') {
        resolve(existing.url);
        return;
      }

      if (ok) {
        setCacheEntry(cache, origin, {
          status: 'ok',
          url: targetUrl,
          source: 'origin',
          updatedAt: now,
        });
        resolve(targetUrl);
      } else {
        const failCount = (existing?.status === 'failed' ? existing.failCount : 0) + 1;
        const backoff = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 4 ** (failCount - 1));
        setCacheEntry(cache, origin, {
          status: 'failed',
          failCount,
          nextRetryAt: now + backoff,
          updatedAt: now,
        });
        resolve(null);
      }
    });
    pumpProbeQueue();
  }).finally(() => {
    inFlightByOrigin.delete(origin);
  });

  inFlightByOrigin.set(origin, promise);
  return promise;
}

function getVisibilityObserver() {
  if (visibilityObserver || typeof IntersectionObserver === 'undefined') {
    return visibilityObserver;
  }
  visibilityObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const img = entry.target;
        visibilityObserver.unobserve(img);
        const start = pendingElements.get(img);
        if (start) {
          pendingElements.delete(img);
          start();
        }
      }
    },
    { rootMargin: '250px' },
  );
  return visibilityObserver;
}

function applyResolvedIcon(imgElement, iconUrl, origin, seq, onFallback) {
  if (imgElement.dataset.faviconSeq !== seq) return;

  if (!iconUrl) {
    imgElement.dataset.faviconFallback = '1';
    if (onFallback) {
      onFallback();
    } else {
      imgElement.src = DEFAULT_FAVICON_URL;
    }
    return;
  }

  imgElement.dataset.faviconFallback = '0';
  imgElement.onerror = () => {
    imgElement.onerror = null;
    imgElement.dataset.faviconFallback = '1';
    if (memoryCache) {
      setCacheEntry(memoryCache, origin, {
        status: 'failed',
        failCount: 1,
        nextRetryAt: Date.now() + RETRY_BASE_MS,
        updatedAt: Date.now(),
      });
    }
    if (onFallback) {
      onFallback();
    } else {
      imgElement.src = DEFAULT_FAVICON_URL;
    }
  };

  imgElement.src = iconUrl;
}

export function invalidateFaviconCache(url) {
  const origin = getOrigin(url);
  if (!origin) return;
  dirtyEntries.delete(origin);
  deletedOrigins.add(origin);
  if (memoryCache) {
    memoryCache.delete(origin);
    scheduleCacheFlush();
    return;
  }
  ensureCacheLoaded().then((cache) => {
    cache.delete(origin);
    scheduleCacheFlush();
  });
}

export function loadFavicon(imgElement, url, onFallback) {
  imgElement.draggable = false;
  imgElement.loading = 'lazy';
  imgElement.decoding = 'async';

  const seq = String(++requestCounter);
  imgElement.dataset.faviconSeq = seq;
  imgElement.onerror = null;
  pendingElements.delete(imgElement);
  visibilityObserver?.unobserve(imgElement);

  const origin = getOrigin(url);
  if (!origin) {
    delete imgElement.dataset.faviconOrigin;
    imgElement.dataset.faviconFallback = '1';
    if (onFallback) {
      onFallback();
    } else {
      imgElement.src = DEFAULT_FAVICON_URL;
    }
    return;
  }

  imgElement.dataset.faviconOrigin = origin;
  imgElement.dataset.faviconFallback = '1';
  imgElement.src = DEFAULT_FAVICON_URL;

  const handleWithCache = (cache) => {
    if (imgElement.dataset.faviconSeq !== seq) return;

    const now = Date.now();
    const cached = cache.get(origin);

    if (cached?.status === 'ok' && (cached.source === 'tab' || now - cached.updatedAt < SUCCESS_TTL_MS)) {
      applyResolvedIcon(imgElement, cached.url, origin, seq, onFallback);
      return;
    }

    if (cached?.status === 'failed' && now < cached.nextRetryAt) {
      if (onFallback) onFallback();
      return;
    }

    const startProbe = () => {
      enqueueOriginProbe(origin).then((iconUrl) => {
        applyResolvedIcon(imgElement, iconUrl, origin, seq, onFallback);
      });
    };

    const observer = getVisibilityObserver();
    if (observer) {
      pendingElements.set(imgElement, startProbe);
      observer.observe(imgElement);
    } else {
      startProbe();
    }
  };

  if (memoryCache) {
    handleWithCache(memoryCache);
  } else {
    ensureCacheLoaded().then(handleWithCache);
  }
}
