const browserAPI = typeof browser !== 'undefined' ? browser : chrome;

const FAVICON_CACHE_KEY = 'faviconCache';
const MAX_CACHE_ENTRIES = 1000;
const MAX_DATA_URL_LENGTH = 65536;

let trackedHostsPromise = null;
let pendingWrites = new Map();
let writeQueue = Promise.resolve();
let flushScheduled = false;

function parseHttpUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
      return null;
    }
    if (!parsed.origin || parsed.origin === 'null') return null;
    return parsed;
  } catch {
    return null;
  }
}

function isStorableFaviconUrl(favIconUrl) {
  if (typeof favIconUrl !== 'string' || !favIconUrl) return false;
  if (favIconUrl.startsWith('https://') || favIconUrl.startsWith('http://')) {
    return true;
  }
  if (favIconUrl.startsWith('data:image/')) {
    return favIconUrl.length <= MAX_DATA_URL_LENGTH;
  }
  return false;
}

function getHostKey(hostname) {
  return hostname.replace(/^www\./, '');
}

function collectOriginsFromTree(nodes, hostToOrigins) {
  for (const node of nodes || []) {
    if (node.children) {
      collectOriginsFromTree(node.children, hostToOrigins);
    } else if (node.url) {
      const parsed = parseHttpUrl(node.url);
      if (!parsed) continue;
      const hostKey = getHostKey(parsed.hostname);
      let origins = hostToOrigins.get(hostKey);
      if (!origins) {
        origins = new Set();
        hostToOrigins.set(hostKey, origins);
      }
      origins.add(parsed.origin);
    }
  }
}

function getTrackedHostsMap() {
  if (!trackedHostsPromise) {
    trackedHostsPromise = Promise.all([
      browserAPI.bookmarks.getTree().catch(() => []),
      browserAPI.topSites ? browserAPI.topSites.get().catch(() => []) : Promise.resolve([]),
    ]).then(([tree, sites]) => {
      const hostToOrigins = new Map();
      if (tree?.[0]?.children) {
        collectOriginsFromTree(tree[0].children, hostToOrigins);
      }
      for (const site of sites || []) {
        const parsed = parseHttpUrl(site.url);
        if (!parsed) continue;
        const hostKey = getHostKey(parsed.hostname);
        let origins = hostToOrigins.get(hostKey);
        if (!origins) {
          origins = new Set();
          hostToOrigins.set(hostKey, origins);
        }
        origins.add(parsed.origin);
      }
      return hostToOrigins;
    });
  }
  return trackedHostsPromise;
}

function invalidateTrackedHosts() {
  trackedHostsPromise = null;
}

function pruneCacheObject(cache) {
  const keys = Object.keys(cache);
  if (keys.length <= MAX_CACHE_ENTRIES) return cache;
  keys.sort((a, b) => (cache[a]?.updatedAt || 0) - (cache[b]?.updatedAt || 0));
  const excess = keys.length - MAX_CACHE_ENTRIES;
  for (let i = 0; i < excess; i++) {
    delete cache[keys[i]];
  }
  return cache;
}

function scheduleFlush() {
  if (flushScheduled) return;
  flushScheduled = true;

  queueMicrotask(() => {
    flushScheduled = false;
    if (pendingWrites.size === 0) return;

    const batch = pendingWrites;
    pendingWrites = new Map();

    writeQueue = writeQueue
      .then(async () => {
        const stored = await browserAPI.storage.local.get([FAVICON_CACHE_KEY]);
        const cache =
          stored?.[FAVICON_CACHE_KEY] && typeof stored[FAVICON_CACHE_KEY] === 'object'
            ? { ...stored[FAVICON_CACHE_KEY] }
            : {};

        let changed = false;
        for (const [origin, entry] of batch.entries()) {
          const existing = cache[origin];
          if (existing?.status === 'ok' && existing.source === 'tab' && existing.url === entry.url) {
            continue;
          }
          cache[origin] = entry;
          changed = true;
        }

        if (changed) {
          pruneCacheObject(cache);
          await browserAPI.storage.local.set({ [FAVICON_CACHE_KEY]: cache });
        }
      })
      .catch(() => {});
  });
}

async function hasTabsPermission() {
  if (!browserAPI.permissions?.contains) return false;
  try {
    return await browserAPI.permissions.contains({ permissions: ['tabs'] });
  } catch {
    return false;
  }
}

async function captureTabFavicon(tab) {
  if (!tab?.url || !isStorableFaviconUrl(tab.favIconUrl)) return;
  const parsed = parseHttpUrl(tab.url);
  if (!parsed) return;

  const hostToOrigins = await getTrackedHostsMap();
  const matchedOrigins = hostToOrigins.get(getHostKey(parsed.hostname));
  if (!matchedOrigins || matchedOrigins.size === 0) return;

  const now = Date.now();
  const entry = {
    status: 'ok',
    url: tab.favIconUrl,
    source: 'tab',
    updatedAt: now,
  };

  pendingWrites.set(parsed.origin, entry);
  for (const bookmarkedOrigin of matchedOrigins) {
    if (!pendingWrites.has(bookmarkedOrigin)) {
      pendingWrites.set(bookmarkedOrigin, entry);
    }
  }
  scheduleFlush();
}

async function scanOpenTabsForFavicons() {
  if (!(await hasTabsPermission()) || !browserAPI.tabs?.query) return;
  try {
    const tabs = await browserAPI.tabs.query({});
    for (const tab of tabs) {
      await captureTabFavicon(tab);
    }
  } catch {
    // Ignore tab query errors if permission was revoked concurrently.
  }
}

browserAPI.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install' || details.reason === 'update') {
    console.log(`Easy Bookmarks ${details.reason}`);
  }
});

browserAPI.bookmarks.onCreated.addListener(invalidateTrackedHosts);
browserAPI.bookmarks.onRemoved.addListener(invalidateTrackedHosts);
browserAPI.bookmarks.onChanged.addListener(invalidateTrackedHosts);
if (browserAPI.bookmarks.onImportEnded) {
  browserAPI.bookmarks.onImportEnded.addListener(invalidateTrackedHosts);
}

if (browserAPI.permissions?.onAdded) {
  browserAPI.permissions.onAdded.addListener((permissions) => {
    if (permissions?.permissions?.includes('tabs')) {
      scanOpenTabsForFavicons();
    }
  });
}

browserAPI.tabs?.onUpdated?.addListener(async (_tabId, changeInfo, tab) => {
  if (!changeInfo.favIconUrl && changeInfo.status !== 'complete') return;
  if (!(await hasTabsPermission())) return;
  await captureTabFavicon(tab);
});
