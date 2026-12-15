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

export function loadFavicon(imgElement, url, onFallback) {
  imgElement.draggable = false;
  imgElement.loading = 'lazy';
  imgElement.decoding = 'async';

  if (failedUrls.has(url)) {
    if (onFallback) {
      onFallback();
    } else {
      imgElement.src = 'icons/default-favicon.svg';
    }
    return;
  }

  const chromeFaviconUrl = `chrome-extension://${chrome.runtime.id}/_favicon/?pageUrl=${encodeURIComponent(url)}&size=32`;
  let googleFaviconUrl = null;
  try {
    const hostname = new URL(url).hostname;
    googleFaviconUrl = `https://www.google.com/s2/favicons?domain=${hostname}&sz=32`;
  } catch {
    googleFaviconUrl = null;
  }

  const triggerFallback = () => {
    failedUrls.add(url);
    if (onFallback) {
      onFallback();
    } else {
      imgElement.src = 'icons/default-favicon.svg';
    }
  };

  imgElement.onerror = () => {
    if (googleFaviconUrl) {
      imgElement.onerror = () => {
        imgElement.onerror = null;
        triggerFallback();
      };
      imgElement.src = googleFaviconUrl;
    } else {
      imgElement.onerror = null;
      triggerFallback();
    }
  };

  imgElement.src = chromeFaviconUrl;
}
