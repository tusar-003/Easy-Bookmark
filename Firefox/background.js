const browserAPI = typeof browser !== 'undefined' ? browser : chrome;

const FAVICON_CACHE_KEY = 'faviconCache';
const MAX_CACHE_ENTRIES = 1000;
const MAX_DATA_URL_LENGTH = 65536;
const RESIZE_TARGET_PX = 64;
const REDIRECT_WINDOW_MS = 60_000;
const CLICK_MATCH_WINDOW_MS = 15_000;

let trackedHostsPromise = null;
let pendingWrites = new Map();
let writeQueue = Promise.resolve();
let flushScheduled = false;

// Tracks origin redirects per tab (e.g. chat.qwenlm.ai -> chat.qwen.ai).
const tabNavState = new Map();
const recentClicksByOpener = new Map();
const recentChildTabsByOpener = new Map();
let lastAnyClick = null;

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

function resizeDataUrl(dataUrl) {
  return new Promise((resolve) => {
    if (typeof document === 'undefined') {
      resolve(null);
      return;
    }
    const img = new Image();
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(result);
    };

    const timer = setTimeout(() => finish(null), 3000);
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = RESIZE_TARGET_PX;
        canvas.height = RESIZE_TARGET_PX;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(null);
          return;
        }
        ctx.drawImage(img, 0, 0, RESIZE_TARGET_PX, RESIZE_TARGET_PX);
        const scaled = canvas.toDataURL('image/png');
        finish(scaled.length <= MAX_DATA_URL_LENGTH ? scaled : null);
      } catch {
        finish(null);
      }
    };
    img.onerror = () => finish(null);
    img.src = dataUrl;
  });
}

async function normalizeFaviconUrl(favIconUrl) {
  if (typeof favIconUrl !== 'string' || !favIconUrl) return null;
  if (favIconUrl.startsWith('https://') || favIconUrl.startsWith('http://')) {
    return favIconUrl;
  }
  if (favIconUrl.startsWith('data:image/')) {
    if (favIconUrl.length <= MAX_DATA_URL_LENGTH) {
      return favIconUrl;
    }
    return resizeDataUrl(favIconUrl);
  }
  return null;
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

function setTabPendingOrigins(tabId, origins) {
  if (!tabId || !origins || origins.size === 0) return;
  tabNavState.set(tabId, {
    origins: new Set(origins),
    completed: false,
    expiresAt: Date.now() + REDIRECT_WINDOW_MS,
  });
}

function getValidTabPendingOrigins(tabId) {
  const nav = tabNavState.get(tabId);
  if (!nav) return null;
  if (Date.now() > nav.expiresAt) {
    tabNavState.delete(tabId);
    return null;
  }
  return nav.origins;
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
  if (!tab?.url || !tab?.favIconUrl) return;
  const parsed = parseHttpUrl(tab.url);
  if (!parsed) return;

  const hostToOrigins = await getTrackedHostsMap();
  const directMatches = hostToOrigins.get(getHostKey(parsed.hostname));
  const redirectMatches = tab.id ? getValidTabPendingOrigins(tab.id) : null;

  if ((!directMatches || directMatches.size === 0) && (!redirectMatches || redirectMatches.size === 0)) {
    return;
  }

  const normalizedFavicon = await normalizeFaviconUrl(tab.favIconUrl);
  if (!normalizedFavicon) return;

  const entry = {
    status: 'ok',
    url: normalizedFavicon,
    source: 'tab',
    updatedAt: Date.now(),
  };

  pendingWrites.set(parsed.origin, entry);
  for (const origin of directMatches || []) {
    pendingWrites.set(origin, entry);
  }
  for (const origin of redirectMatches || []) {
    pendingWrites.set(origin, entry);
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

browserAPI.runtime.onMessage.addListener((message, sender) => {
  if (message?.type !== 'bookmarkNavigation' || !message.url) return;
  const parsed = parseHttpUrl(message.url);
  if (!parsed) return;

  const openerTabId = sender?.tab?.id;
  const origins = new Set([parsed.origin]);
  if (!openerTabId) return;

  const now = Date.now();
  // If a child tab was just opened right before the message arrived, attach directly.
  const recentChild = recentChildTabsByOpener.get(openerTabId);
  if (recentChild && now - recentChild.createdAt <= 1500) {
    recentChildTabsByOpener.delete(openerTabId);
    setTabPendingOrigins(recentChild.tabId, origins);
    return;
  }

  recentClicksByOpener.set(openerTabId, {
    origins,
    expiresAt: now + CLICK_MATCH_WINDOW_MS,
  });
  lastAnyClick = { origins, expiresAt: now + 3000 };

  if (message.sameTab) {
    setTabPendingOrigins(openerTabId, origins);
  }
});

browserAPI.tabs?.onCreated?.addListener((tab) => {
  if (!tab?.id) return;
  const now = Date.now();
  const pendingClick = tab.openerTabId ? recentClicksByOpener.get(tab.openerTabId) : null;
  if (pendingClick && now <= pendingClick.expiresAt) {
    recentClicksByOpener.delete(tab.openerTabId);
    lastAnyClick = null;
    setTabPendingOrigins(tab.id, pendingClick.origins);
  } else if (!tab.openerTabId && lastAnyClick && now <= lastAnyClick.expiresAt) {
    setTabPendingOrigins(tab.id, lastAnyClick.origins);
    lastAnyClick = null;
  } else if (tab.openerTabId) {
    recentChildTabsByOpener.set(tab.openerTabId, {
      tabId: tab.id,
      createdAt: now,
    });
  }
});

browserAPI.tabs?.onRemoved?.addListener((tabId) => {
  tabNavState.delete(tabId);
  recentClicksByOpener.delete(tabId);
  recentChildTabsByOpener.delete(tabId);
});

browserAPI.tabs?.onUpdated?.addListener(async (tabId, changeInfo, tab) => {
  if (!(await hasTabsPermission())) return;

  if (changeInfo.url) {
    const parsed = parseHttpUrl(changeInfo.url);
    if (parsed) {
      const hostToOrigins = await getTrackedHostsMap();
      const matchedOrigins = hostToOrigins.get(getHostKey(parsed.hostname));
      if (matchedOrigins && matchedOrigins.size > 0) {
        const existing = tabNavState.get(tabId);
        if (existing && !existing.completed && Date.now() <= existing.expiresAt) {
          matchedOrigins.forEach((origin) => existing.origins.add(origin));
        } else {
          setTabPendingOrigins(tabId, matchedOrigins);
        }
      } else {
        const existing = tabNavState.get(tabId);
        if (!existing || existing.completed || Date.now() > existing.expiresAt) {
          tabNavState.delete(tabId);
        }
      }
    } else {
      tabNavState.delete(tabId);
    }
  }

  if (changeInfo.status === 'complete') {
    const nav = tabNavState.get(tabId);
    if (nav) nav.completed = true;
  }

  if (!changeInfo.favIconUrl && changeInfo.status !== 'complete') return;
  await captureTabFavicon(tab);
});
