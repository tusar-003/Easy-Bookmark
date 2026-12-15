const browserAPI = typeof browser !== 'undefined' ? browser : chrome;
const failedHosts = new Set();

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

export function loadFavicon(imgElement, url, onFallback) {
  imgElement.draggable = false;
  imgElement.loading = 'lazy';
  imgElement.decoding = 'async';

  let hostname;
  try {
    hostname = new URL(url).hostname;
  } catch {
    onFallback?.();
    return;
  }

  if (!hostname || failedHosts.has(hostname)) {
    if (onFallback) {
      onFallback();
    } else {
      imgElement.src = 'icons/default-favicon.svg';
    }
    return;
  }

  imgElement.onerror = () => {
    imgElement.onerror = null;
    failedHosts.add(hostname);
    if (onFallback) {
      onFallback();
    } else {
      imgElement.src = 'icons/default-favicon.svg';
    }
  };
  imgElement.src = `https://www.google.com/s2/favicons?domain=${hostname}&sz=32`;
}
