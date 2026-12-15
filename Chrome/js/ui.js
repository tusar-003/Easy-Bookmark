import { extractDomain, loadFavicon } from './api.js';

const MONOGRAM_COLORS = [
  '#2563eb', '#7c3aed', '#db2777', '#dc2626', '#ea580c',
  '#059669', '#0891b2', '#4f46e5', '#65a30d', '#9333ea',
];

function getMonogramColor(seed) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return MONOGRAM_COLORS[hash % MONOGRAM_COLORS.length];
}

function createMonogram(title, url) {
  const domain = extractDomain(url);
  const charMatch = (title || domain).match(/[a-zA-Z0-9]/);
  const badge = document.createElement('div');
  badge.className = 'tile-monogram';
  badge.style.backgroundColor = getMonogramColor(domain);
  badge.textContent = charMatch ? charMatch[0].toUpperCase() : '?';
  return badge;
}

/**
 * Creates shared UI helpers for toasts, modals, context menus, and favicons.
 */
export function createUi({ el, state }) {
  let confirmResolver = null;

  function showToast(message) {
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    el.toastContainer.appendChild(toast);

    requestAnimationFrame(() => toast.classList.add('visible'));
    setTimeout(() => {
      toast.classList.remove('visible');
      setTimeout(() => toast.remove(), 200);
    }, 2200);
  }

  function resolveConfirm(value) {
    if (!confirmResolver) return;
    const resolve = confirmResolver;
    confirmResolver = null;
    closeModal(el.confirmModal);
    resolve(value);
  }

  function showConfirm({ title, message, okLabel = 'Delete', okDanger = true, altLabel = null }) {
    el.confirmModalTitle.textContent = title;
    el.confirmModalMessage.textContent = message;
    el.confirmOkBtn.textContent = okLabel;
    el.confirmOkBtn.className = `btn ${okDanger ? 'btn-danger' : 'btn-primary'}`;

    if (altLabel) {
      el.confirmAltBtn.textContent = altLabel;
      el.confirmAltBtn.hidden = false;
    } else {
      el.confirmAltBtn.hidden = true;
    }

    openModal(el.confirmModal);

    return new Promise((resolve) => {
      confirmResolver = resolve;
    });
  }

  el.confirmOkBtn.addEventListener('click', () => resolveConfirm('ok'));
  el.confirmAltBtn.addEventListener('click', () => resolveConfirm('alt'));
  el.confirmCancelBtn.addEventListener('click', () => resolveConfirm('cancel'));

  function closeContextMenus() {
    el.contextMenu.classList.remove('active');
    el.groupContextMenu.classList.remove('active');
  }

  function showContextMenu(menu, clientX, clientY) {
    closeContextMenus();
    menu.classList.add('active');

    const rect = menu.getBoundingClientRect();
    const x = Math.min(clientX, window.innerWidth - rect.width - 8);
    const y = Math.min(clientY, window.innerHeight - rect.height - 8);
    menu.style.left = `${Math.max(8, x)}px`;
    menu.style.top = `${Math.max(8, y)}px`;
  }

  function resetEditBookmarkModal() {
    el.editBookmarkModalTitle.textContent = 'Edit Bookmark';
    el.editBookmarkUrl.disabled = false;
    state.editingMostVisitedUrl = null;
  }

  function openModal(modal) {
    closeContextMenus();
    modal.style.display = 'flex';
    const firstInput = modal.querySelector('input:not([type="hidden"]):not([disabled])');
    if (firstInput) {
      requestAnimationFrame(() => firstInput.focus());
    }
  }

  function closeModal(modal) {
    modal.style.display = 'none';
    if (modal === el.editBookmarkModal) {
      resetEditBookmarkModal();
    }
    if (modal === el.confirmModal && confirmResolver) {
      const resolve = confirmResolver;
      confirmResolver = null;
      resolve('cancel');
    }
  }

  function closeAllModals() {
    [el.addBookmarkModal, el.editBookmarkModal, el.importModal, el.editGroupModal, el.confirmModal].forEach(closeModal);
  }

  function createFaviconElement(title, url, imgClass) {
    const img = document.createElement('img');
    img.className = imgClass;
    img.alt = title;
    loadFavicon(img, url, () => {
      if (img.parentElement) {
        img.replaceWith(createMonogram(title, url));
      }
    });
    return img;
  }

  return {
    showToast,
    showConfirm,
    openModal,
    closeModal,
    closeAllModals,
    resetEditBookmarkModal,
    showContextMenu,
    closeContextMenus,
    createFaviconElement,
  };
}
