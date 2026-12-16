import { bookmarks, extractDomain, invalidateFaviconCache } from './api.js';
import { createDragDropController } from './dragDrop.js';
import { createUi } from './ui.js';
import { initSettings } from './settings.js';
import { createBookmarksController } from './bookmarks.js';

document.addEventListener('DOMContentLoaded', () => {
  const el = {
    bookmarksContainer: document.getElementById('bookmarksContainer'),
    mostVisitedSection: document.getElementById('mostVisitedSection'),
    mostVisitedContainer: document.getElementById('mostVisitedContainer'),
    bookmarkGroupsContainer: document.getElementById('bookmarkGroupsContainer'),
    bookmarkGroupsSection: document.getElementById('bookmarkGroupsSection'),
    groupsCount: document.getElementById('groupsCount'),
    bookmarksHeading: document.getElementById('bookmarksHeading'),
    bookmarksCount: document.getElementById('bookmarksCount'),
    searchInput: document.getElementById('searchInput'),
    clearSearchBtn: document.getElementById('clearSearchBtn'),
    searchShortcut: document.getElementById('searchShortcut'),
    themeToggleBtn: document.getElementById('themeToggleBtn'),
    settingsBtn: document.getElementById('settingsBtn'),
    settingsDrawer: document.getElementById('settingsDrawer'),
    settingsBackdrop: document.getElementById('settingsBackdrop'),
    closeSettingsBtn: document.getElementById('closeSettingsBtn'),
    paletteGrid: document.getElementById('paletteGrid'),
    densityControl: document.getElementById('densityControl'),
    toggleShowLabels: document.getElementById('toggleShowLabels'),
    toggleMostVisited: document.getElementById('toggleMostVisited'),
    toggleNewTab: document.getElementById('toggleNewTab'),
    toggleTabIcons: document.getElementById('toggleTabIcons'),
    exportBookmarksBtn: document.getElementById('exportBookmarksBtn'),
    resetOrderBtn: document.getElementById('resetOrderBtn'),
    addBookmarkBtn: document.getElementById('addBookmarkBtn'),
    deleteBookmarksBtn: document.getElementById('deleteBookmarksBtn'),
    importBookmarksBtn: document.getElementById('importBookmarksBtn'),
    editModeBtn: document.getElementById('editModeBtn'),
    doneEditingBtn: document.getElementById('doneEditingBtn'),
    editBanner: document.getElementById('editBanner'),
    bannerDoneBtn: document.getElementById('bannerDoneBtn'),
    selectionBar: document.getElementById('selectionBar'),
    selectionCount: document.getElementById('selectionCount'),
    selectAllBtn: document.getElementById('selectAllBtn'),
    deleteSelectedBtn: document.getElementById('deleteSelectedBtn'),
    cancelSelectionBtn: document.getElementById('cancelSelectionBtn'),
    contextMenu: document.getElementById('contextMenu'),
    contextMenuOpenTab: document.getElementById('contextMenuOpenTab'),
    contextMenuCopyUrl: document.getElementById('contextMenuCopyUrl'),
    contextMenuEdit: document.getElementById('contextMenuEdit'),
    contextMenuEditLabel: document.getElementById('contextMenuEditLabel'),
    contextMenuDelete: document.getElementById('contextMenuDelete'),
    contextMenuDeleteLabel: document.getElementById('contextMenuDeleteLabel'),
    contextMenuRemoveFromGroup: document.getElementById('contextMenuRemoveFromGroup'),
    groupContextMenu: document.getElementById('groupContextMenu'),
    groupContextMenuRename: document.getElementById('groupContextMenuRename'),
    groupContextMenuUngroup: document.getElementById('groupContextMenuUngroup'),
    groupContextMenuDelete: document.getElementById('groupContextMenuDelete'),
    addBookmarkModal: document.getElementById('addBookmarkModal'),
    addBookmarkForm: document.getElementById('addBookmarkForm'),
    bookmarkUrl: document.getElementById('bookmarkUrl'),
    bookmarkTitle: document.getElementById('bookmarkTitle'),
    editBookmarkModal: document.getElementById('editBookmarkModal'),
    editBookmarkForm: document.getElementById('editBookmarkForm'),
    editBookmarkModalTitle: document.getElementById('editBookmarkModalTitle'),
    editBookmarkUrl: document.getElementById('editBookmarkUrl'),
    editBookmarkTitle: document.getElementById('editBookmarkTitle'),
    editBookmarkId: document.getElementById('editBookmarkId'),
    editGroupModal: document.getElementById('editGroupModal'),
    editGroupForm: document.getElementById('editGroupForm'),
    editGroupName: document.getElementById('editGroupName'),
    editGroupId: document.getElementById('editGroupId'),
    importModal: document.getElementById('importModal'),
    importFile: document.getElementById('importFile'),
    importFileName: document.getElementById('importFileName'),
    importSubmitBtn: document.getElementById('importSubmitBtn'),
    importStatus: document.getElementById('importStatus'),
    confirmModal: document.getElementById('confirmModal'),
    confirmModalTitle: document.getElementById('confirmModalTitle'),
    confirmModalMessage: document.getElementById('confirmModalMessage'),
    confirmCancelBtn: document.getElementById('confirmCancelBtn'),
    confirmAltBtn: document.getElementById('confirmAltBtn'),
    confirmOkBtn: document.getElementById('confirmOkBtn'),
    toastContainer: document.getElementById('toastContainer'),
  };

  const state = {
    allBookmarks: [],
    bookmarkGroups: [],
    visibleBookmarks: [],
    bookmarkById: new Map(),
    groupById: new Map(),
    searchQuery: '',
    isDark: true,
    palette: 'natural',
    showBookmarkLabels: true,
    tileDensity: 'normal',
    showMostVisited: true,
    openInNewTab: false,
    isSelectionMode: false,
    isEditMode: false,
    selectedBookmarks: new Set(),
    lastSelectedId: null,
    contextTarget: null,
    editingMostVisitedUrl: null,
    expandedGroupId: null,
  };

  const ui = createUi({ el, state });

  let bookmarksCtrl;

  const dnd = createDragDropController({
    isEditMode: () => state.isEditMode,
    getGroupOrderFromDom: () =>
      Array.from(el.bookmarkGroupsContainer.querySelectorAll('.bookmark-group')).map((n) => n.dataset.id),
    getBookmarkOrderFromDom: () =>
      Array.from(el.bookmarksContainer.querySelectorAll('.bookmark-item')).map((n) => n.dataset.id),
    onCreateGroup: (id1, id2) => bookmarksCtrl.createGroup(id1, id2),
    onAddToGroup: (groupId, bookmarkId) => {
      bookmarksCtrl.removeBookmarkFromGroups(bookmarkId, false);
      bookmarksCtrl.addToGroup(groupId, bookmarkId);
      ui.showToast('Added to group');
    },
    onReorderGroups: (groupOrder) => {
      state.bookmarkGroups = groupOrder.map((id) => state.groupById.get(id)).filter(Boolean);
      bookmarksCtrl.rebuildIndexes();
      bookmarksCtrl.saveGroups();
      bookmarksCtrl.saveGroupOrder();
      bookmarksCtrl.renderGroups();
    },
    onReorderBookmarks: (ungroupedOrder) => {
      const groupedIds = new Set();
      state.bookmarkGroups.forEach((g) => g.bookmarkIds.forEach((id) => groupedIds.add(id)));
      const grouped = state.allBookmarks.filter((b) => groupedIds.has(b.id));
      const ungrouped = ungroupedOrder.map((id) => state.bookmarkById.get(id)).filter(Boolean);
      state.allBookmarks = [...grouped, ...ungrouped];
      bookmarksCtrl.saveBookmarkOrder();
      bookmarksCtrl.renderBookmarksGrid();
    },
  });

  bookmarksCtrl = createBookmarksController({ state, el, ui, dnd });

  const settingsCtrl = initSettings({
    state,
    el,
    ui,
    onToggleNewTab: () => bookmarksCtrl.updateLinkTargets(),
    onResetOrder: () => bookmarksCtrl.loadBookmarks(),
  });

  // --- Delegated Tile Interactions ---

  function notifyBookmarkNavigation(url, sameTab) {
    const runtime = (typeof browser !== 'undefined' ? browser : chrome)?.runtime;
    if (!url || !runtime?.sendMessage) return;
    try {
      Promise.resolve(runtime.sendMessage({ type: 'bookmarkNavigation', url, sameTab })).catch(() => {});
    } catch {
      // Ignore messaging failures if background page is unavailable.
    }
  }

  document.addEventListener('click', (e) => {
    const bookmarkEl = e.target.closest('.bookmark-item');
    if (bookmarkEl) {
      if (state.isSelectionMode) {
        e.preventDefault();
        bookmarksCtrl.toggleBookmarkSelection(bookmarkEl.dataset.id, bookmarkEl, e);
      } else if (state.isEditMode) {
        e.preventDefault();
      } else {
        const sameTab = !state.openInNewTab && !e.ctrlKey && !e.metaKey && !e.shiftKey;
        notifyBookmarkNavigation(bookmarkEl.href, sameTab);
      }
      return;
    }

    const mvEl = e.target.closest('.most-visited-item');
    if (mvEl) {
      if (state.isEditMode || state.isSelectionMode) {
        e.preventDefault();
      } else {
        const sameTab = !state.openInNewTab && !e.ctrlKey && !e.metaKey && !e.shiftKey;
        notifyBookmarkNavigation(mvEl.href, sameTab);
      }
      return;
    }

    const groupEl = e.target.closest('.bookmark-group');
    if (groupEl) {
      if (state.isEditMode) {
        e.preventDefault();
      } else {
        bookmarksCtrl.expandGroup(state.groupById.get(groupEl.dataset.id));
      }
      return;
    }

    if (e.target.classList?.contains('modal')) {
      ui.closeModal(e.target);
    }
    if (!e.target.closest('#contextMenu') && !e.target.closest('#groupContextMenu')) {
      ui.closeContextMenus();
    }
  });

  document.addEventListener('contextmenu', (e) => {
    const bookmarkEl = e.target.closest('.bookmark-item');
    if (bookmarkEl) {
      e.preventDefault();
      if (state.isEditMode) return;
      const bookmark = state.bookmarkById.get(bookmarkEl.dataset.id);
      if (!bookmark) return;

      state.contextTarget = { type: 'bookmark', data: bookmark };
      el.contextMenuEditLabel.textContent = 'Edit Bookmark';
      el.contextMenuDeleteLabel.textContent = 'Delete Bookmark';
      const inGroup = state.bookmarkGroups.some((g) => g.bookmarkIds.includes(bookmark.id));
      el.contextMenuRemoveFromGroup.hidden = !inGroup;
      ui.showContextMenu(el.contextMenu, e.clientX, e.clientY);
      return;
    }

    const mvEl = e.target.closest('.most-visited-item');
    if (mvEl) {
      e.preventDefault();
      if (state.isEditMode) return;
      state.contextTarget = {
        type: 'mostVisited',
        data: { index: Number(mvEl.dataset.index), url: mvEl.dataset.url, title: mvEl.dataset.title },
      };
      el.contextMenuEditLabel.textContent = 'Rename';
      el.contextMenuDeleteLabel.textContent = 'Remove';
      el.contextMenuRemoveFromGroup.hidden = true;
      ui.showContextMenu(el.contextMenu, e.clientX, e.clientY);
      return;
    }

    const groupEl = e.target.closest('.bookmark-group');
    if (groupEl) {
      e.preventDefault();
      if (state.isEditMode) return;
      const group = state.groupById.get(groupEl.dataset.id);
      if (!group) return;
      state.contextTarget = { type: 'group', data: group };
      ui.showContextMenu(el.groupContextMenu, e.clientX, e.clientY);
    }
  });

  el.bookmarkGroupsContainer.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const groupEl = e.target.closest('.bookmark-group');
    if (groupEl && !state.isEditMode) {
      e.preventDefault();
      bookmarksCtrl.expandGroup(state.groupById.get(groupEl.dataset.id));
    }
  });

  // --- Debounced Search ---

  let searchTimer = null;

  function syncSearchUi() {
    const hasQuery = state.searchQuery.length > 0;
    el.clearSearchBtn.hidden = !hasQuery;
    el.searchShortcut.hidden = hasQuery;
  }

  function clearSearch() {
    clearTimeout(searchTimer);
    state.searchQuery = '';
    el.searchInput.value = '';
    syncSearchUi();
    bookmarksCtrl.renderAll();
  }

  el.searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    syncSearchUi();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => bookmarksCtrl.renderAll(), 90);
  });

  el.clearSearchBtn.addEventListener('click', () => {
    clearSearch();
    el.searchInput.focus();
  });

  // --- Toolbar & Selection Events ---

  el.addBookmarkBtn.addEventListener('click', () => {
    el.bookmarkUrl.value = '';
    el.bookmarkTitle.value = '';
    ui.openModal(el.addBookmarkModal);
  });

  el.deleteBookmarksBtn.addEventListener('click', bookmarksCtrl.enterSelectionMode);
  el.deleteSelectedBtn.addEventListener('click', bookmarksCtrl.deleteSelectedBookmarks);
  el.cancelSelectionBtn.addEventListener('click', bookmarksCtrl.exitSelectionMode);
  el.selectAllBtn.addEventListener('click', bookmarksCtrl.selectAllVisible);
  el.editModeBtn.addEventListener('click', bookmarksCtrl.enterEditMode);
  el.doneEditingBtn.addEventListener('click', bookmarksCtrl.exitEditMode);
  el.bannerDoneBtn.addEventListener('click', bookmarksCtrl.exitEditMode);

  // --- Context Menu Actions ---

  document.addEventListener('auxclick', (e) => {
    if (e.button !== 1 || state.isEditMode || state.isSelectionMode) return;
    const tile = e.target.closest('.bookmark-item, .most-visited-item');
    if (tile?.href) {
      notifyBookmarkNavigation(tile.href, false);
    }
  });

  el.contextMenuOpenTab.addEventListener('click', () => {
    const url = state.contextTarget?.data?.url;
    if (url) {
      notifyBookmarkNavigation(url, false);
      window.open(url, '_blank', 'noopener,noreferrer');
    }
    ui.closeContextMenus();
  });

  el.contextMenuCopyUrl.addEventListener('click', async () => {
    const url = state.contextTarget?.data?.url;
    ui.closeContextMenus();
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      ui.showToast('URL copied');
    } catch {
      ui.showToast('Could not copy URL');
    }
  });

  el.contextMenuEdit.addEventListener('click', () => {
    const target = state.contextTarget;
    if (target?.type === 'bookmark') {
      ui.resetEditBookmarkModal();
      el.editBookmarkUrl.value = target.data.url;
      el.editBookmarkTitle.value = target.data.title;
      el.editBookmarkId.value = target.data.id;
      ui.openModal(el.editBookmarkModal);
    } else if (target?.type === 'mostVisited') {
      el.editBookmarkModalTitle.textContent = 'Rename Most Visited';
      el.editBookmarkUrl.value = target.data.url;
      el.editBookmarkUrl.disabled = true;
      el.editBookmarkTitle.value = target.data.title;
      el.editBookmarkId.value = `most-visited-${target.data.index}`;
      state.editingMostVisitedUrl = target.data.url;
      ui.openModal(el.editBookmarkModal);
    }
    ui.closeContextMenus();
  });

  el.contextMenuDelete.addEventListener('click', async () => {
    const target = state.contextTarget;
    ui.closeContextMenus();

    if (target?.type === 'bookmark') {
      const choice = await ui.showConfirm({
        title: 'Delete Bookmark',
        message: `Delete "${target.data.title}"?`,
      });
      if (choice === 'ok') bookmarksCtrl.deleteBookmark(target.data.id);
    } else if (target?.type === 'mostVisited') {
      const choice = await ui.showConfirm({
        title: 'Remove Site',
        message: `Remove "${target.data.title}" from Most Visited?`,
        okLabel: 'Remove',
      });
      if (choice === 'ok') bookmarksCtrl.removeMostVisitedSite(target.data.url);
    }
  });

  el.contextMenuRemoveFromGroup.addEventListener('click', () => {
    if (state.contextTarget?.type === 'bookmark') {
      bookmarksCtrl.removeBookmarkFromGroups(state.contextTarget.data.id);
      ui.showToast('Removed from group');
    }
    ui.closeContextMenus();
  });

  el.groupContextMenuRename.addEventListener('click', () => {
    if (state.contextTarget?.type === 'group') {
      bookmarksCtrl.openEditGroupModal(state.contextTarget.data);
    }
    ui.closeContextMenus();
  });

  el.groupContextMenuUngroup.addEventListener('click', async () => {
    const group = state.contextTarget?.type === 'group' ? state.contextTarget.data : null;
    ui.closeContextMenus();
    if (!group) return;

    const choice = await ui.showConfirm({
      title: 'Ungroup Bookmarks',
      message: `Dissolve "${group.name}"? Your bookmarks will remain in All Bookmarks.`,
      okLabel: 'Ungroup',
      okDanger: false,
    });
    if (choice === 'ok') bookmarksCtrl.ungroupBookmarks(group.id);
  });

  el.groupContextMenuDelete.addEventListener('click', async () => {
    const group = state.contextTarget?.type === 'group' ? state.contextTarget.data : null;
    ui.closeContextMenus();
    if (!group) return;

    const choice = await ui.showConfirm({
      title: `Delete "${group.name}"`,
      message: 'Do you want to delete the group and all its bookmarks, or keep the bookmarks?',
      okLabel: 'Delete All',
      okDanger: true,
      altLabel: 'Keep Bookmarks',
    });

    if (choice === 'ok') {
      bookmarksCtrl.deleteGroup(group.id, true);
    } else if (choice === 'alt') {
      bookmarksCtrl.ungroupBookmarks(group.id);
    }
  });

  // --- Forms, Import & Modals ---

  el.editGroupForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const group = state.groupById.get(el.editGroupId.value);
    const newName = el.editGroupName.value.trim();

    if (group && newName) {
      group.name = newName;
      bookmarksCtrl.saveGroups();
      bookmarksCtrl.renderGroups();
      const overlayTitle = document.querySelector('#groupOverlay .group-expanded-title');
      if (overlayTitle && state.expandedGroupId === group.id) {
        overlayTitle.textContent = newName;
      }
      ui.showToast('Group renamed');
    }
    ui.closeModal(el.editGroupModal);
  });

  el.editBookmarkForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const bookmarkId = el.editBookmarkId.value;
    const newUrl = el.editBookmarkUrl.value;
    const newTitle = el.editBookmarkTitle.value.trim();

    if (state.editingMostVisitedUrl) {
      bookmarksCtrl.editMostVisitedSite(state.editingMostVisitedUrl, newTitle);
    } else {
      bookmarksCtrl.editBookmark(bookmarkId, newTitle, newUrl);
    }
    ui.closeModal(el.editBookmarkModal);
  });

  el.addBookmarkForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = el.bookmarkUrl.value;
    const title = el.bookmarkTitle.value.trim() || extractDomain(url);

    const created = await bookmarks.create({ title, url });
    invalidateFaviconCache(url);
    bookmarksCtrl.addBookmarkLocal({ id: created.id, title, url, folder: '' });
    ui.closeModal(el.addBookmarkModal);
    ui.showToast('Bookmark added');
  });

  el.importBookmarksBtn.addEventListener('click', () => {
    settingsCtrl.closeSettings();
    el.importFile.value = '';
    el.importFileName.textContent = 'Choose an .html file';
    el.importStatus.textContent = '';
    el.importStatus.className = 'import-status';
    ui.openModal(el.importModal);
  });

  el.importFile.addEventListener('change', () => {
    el.importFileName.textContent = el.importFile.files[0]?.name || 'Choose an .html file';
  });

  el.importSubmitBtn.addEventListener('click', async () => {
    if (!el.importFile.files.length) {
      el.importStatus.textContent = 'Please select a file to import.';
      el.importStatus.className = 'import-status status-error';
      return;
    }

    try {
      const content = await el.importFile.files[0].text();
      const doc = new DOMParser().parseFromString(content, 'text/html');
      const links = Array.from(doc.querySelectorAll('a'))
        .map((a) => ({ url: a.getAttribute('href'), title: a.textContent.trim() }))
        .filter((b) => b.url && b.url.startsWith('http'));

      if (links.length === 0) {
        el.importStatus.textContent = 'No valid bookmarks found in the file.';
        el.importStatus.className = 'import-status status-error';
        return;
      }

      let addedCount = 0;
      for (const link of links) {
        try {
          await bookmarks.create({ url: link.url, title: link.title || extractDomain(link.url) });
          invalidateFaviconCache(link.url);
          addedCount++;
        } catch (err) {
          console.error('Failed to add bookmark:', link.url, err);
        }
      }

      el.importStatus.textContent = `Successfully imported ${addedCount} bookmarks.`;
      el.importStatus.className = 'import-status status-success';
      await bookmarksCtrl.loadBookmarks();
    } catch (error) {
      el.importStatus.textContent = `Error importing bookmarks: ${error.message}`;
      el.importStatus.className = 'import-status status-error';
    }
  });

  document.querySelectorAll('.modal-close, .modal-cancel').forEach((btn) => {
    btn.addEventListener('click', () => {
      const modal = btn.closest('.modal');
      if (modal) ui.closeModal(modal);
    });
  });

  // --- Keyboard Shortcuts ---

  window.addEventListener('keydown', (event) => {
    const activeTag = document.activeElement?.tagName;
    const isTyping = activeTag === 'INPUT' || activeTag === 'TEXTAREA';

    if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !isTyping) {
      event.preventDefault();
      el.searchInput.focus();
      el.searchInput.select();
      return;
    }

    if (event.key === 'Escape') {
      ui.closeAllModals();
      ui.closeContextMenus();
      settingsCtrl.closeSettings();
      bookmarksCtrl.closeGroupOverlay();

      if (document.activeElement === el.searchInput) {
        if (state.searchQuery) {
          clearSearch();
        } else {
          el.searchInput.blur();
        }
      } else if (state.isSelectionMode) {
        bookmarksCtrl.exitSelectionMode();
      } else if (state.isEditMode) {
        bookmarksCtrl.exitEditMode();
      }
    }
  });

  // --- Init ---

  settingsCtrl.loadPreferences().then(() => {
    bookmarksCtrl.loadMostVisitedSites();
    bookmarksCtrl.loadBookmarks();
  });
});
