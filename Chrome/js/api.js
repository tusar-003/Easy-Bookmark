const DEFAULT_FAVICON_URL = 'icons/default-favicon.svg';
const failedUrls = new Set();

function promisify(fn, ...args) {
  return new Promise((resolve, reject) => {
    fn(...args, (result) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(result);
      }
    });
  });
}

export const storage = {
  get: (keys) => promisify(chrome.storage.local.get.bind(chrome.storage.local), keys),
  set: (data) => promisify(chrome.storage.local.set.bind(chrome.storage.local), data),
};

export const topSites = {
  get: () => promisify(chrome.topSites.get.bind(chrome.topSites)),
};

export const history = {
  deleteUrl: (url) => promisify(chrome.history.deleteUrl.bind(chrome.history), { url }),
};

export const bookmarks = {
  getTree: () => promisify(chrome.bookmarks.getTree.bind(chrome.bookmarks)),
  create: ({ title, url }) => promisify(chrome.bookmarks.create.bind(chrome.bookmarks), { title, url }),
  update: (id, { title, url }) => promisify(chrome.bookmarks.update.bind(chrome.bookmarks), id, { title, url }),
  remove: (id) => promisify(chrome.bookmarks.remove.bind(chrome.bookmarks), id),
};

export function extractDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function isHttpUrl(url) {
  try {
    const parsed = new URL(url);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function invalidateFaviconCache() {
  // Chrome uses the browser's built-in /_favicon/ database directly.
}

export function loadFavicon(imgElement, url, onFallback) {
  imgElement.draggable = false;
  imgElement.loading = 'lazy';
  imgElement.decoding = 'async';

  const triggerFallback = () => {
    if (onFallback) {
      onFallback();
    } else {
      imgElement.src = DEFAULT_FAVICON_URL;
    }
  };

  if (!isHttpUrl(url) || failedUrls.has(url)) {
    triggerFallback();
    return;
  }

  const chromeFaviconUrl = `chrome-extension://${chrome.runtime.id}/_favicon/?pageUrl=${encodeURIComponent(url)}&size=32`;

  imgElement.onerror = () => {
    imgElement.onerror = null;
    failedUrls.add(url);
    triggerFallback();
  };

  imgElement.src = chromeFaviconUrl;
}
