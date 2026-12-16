import { storage, topSites, history, bookmarks, extractDomain, invalidateFaviconCache } from './api.js';

function sortBySavedOrder(items, savedOrder) {
  if (!savedOrder || savedOrder.length === 0) return;
  const orderMap = new Map(savedOrder.map((id, index) => [id, index]));
  items.sort((a, b) => {
    const orderA = orderMap.has(a.id) ? orderMap.get(a.id) : Infinity;
    const orderB = orderMap.has(b.id) ? orderMap.get(b.id) : Infinity;
    return orderA - orderB;
  });
}

function applyLinkTarget(anchor, openInNewTab) {
  if (openInNewTab) {
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
  } else {
    anchor.removeAttribute('target');
    anchor.removeAttribute('rel');
  }
}

/**
 * Manages bookmarks, groups, most-visited sites, rendering, and selection/edit modes.
 */
export function createBookmarksController({ state, el, ui, dnd }) {
  function rebuildIndexes() {
    state.bookmarkById = new Map(state.allBookmarks.map((b) => [b.id, b]));
    state.groupById = new Map(state.bookmarkGroups.map((g) => [g.id, g]));
  }

  function getGroupedBookmarkIds() {
    const ids = new Set();
    state.bookmarkGroups.forEach((group) => {
      group.bookmarkIds.forEach((id) => ids.add(id));
    });
    return ids;
  }

  function saveGroups() {
    return storage.set({ bookmarkGroups: state.bookmarkGroups });
  }

  function saveGroupOrder() {
    return storage.set({ groupOrder: state.bookmarkGroups.map((g) => g.id) });
  }

  function saveBookmarkOrder() {
    return storage.set({ bookmarkOrder: state.allBookmarks.map((b) => b.id) });
  }

  function pruneGroups() {
    let changed = false;

    state.bookmarkGroups.forEach((group) => {
      const validIds = group.bookmarkIds.filter((id) => state.bookmarkById.has(id));
      if (validIds.length !== group.bookmarkIds.length) {
        group.bookmarkIds = validIds;
        changed = true;
      }
    });

    const beforeCount = state.bookmarkGroups.length;
    state.bookmarkGroups = state.bookmarkGroups.filter((g) => g.bookmarkIds.length >= 2);
    if (state.bookmarkGroups.length !== beforeCount) {
      changed = true;
    }

    if (changed) {
      rebuildIndexes();
      saveGroups();
    }
  }

  // --- Most Visited ---

  async function loadMostVisitedSites() {
    try {
      const [sites, { mostVisitedCustomNames = {} }] = await Promise.all([
        topSites.get(),
        storage.get(['mostVisitedCustomNames']),
      ]);

      const mostVisited = sites.slice(0, 12);
      el.mostVisitedContainer.innerHTML = '';

      if (mostVisited.length === 0) {
        el.mostVisitedContainer.innerHTML = '<div class="empty-state">No frequently visited sites yet</div>';
        return;
      }

      const fragment = document.createDocumentFragment();
      mostVisited.forEach((site, index) => {
        const displayTitle = mostVisitedCustomNames[site.url] || site.title || extractDomain(site.url);

        const item = document.createElement('a');
        item.className = 'most-visited-item';
        item.href = site.url;
        item.dataset.index = String(index);
        item.dataset.url = site.url;
        item.dataset.title = displayTitle;
        applyLinkTarget(item, state.openInNewTab);

        const iconWrap = document.createElement('div');
        iconWrap.className = 'tile-icon-wrap';
        iconWrap.appendChild(ui.createFaviconElement(displayTitle, site.url, 'most-visited-icon'));

        const label = document.createElement('span');
        label.className = 'tile-label';
        label.textContent = displayTitle;

        const tooltip = document.createElement('div');
        tooltip.className = 'bookmark-tooltip';
        tooltip.textContent = displayTitle;

        item.append(iconWrap, label, tooltip);
        fragment.appendChild(item);
      });

      el.mostVisitedContainer.appendChild(fragment);
    } catch (error) {
      console.error('Error loading most visited sites:', error);
    }
  }

  async function removeMostVisitedSite(url) {
    try {
      await history.deleteUrl(url);
      const { mostVisitedCustomNames = {} } = await storage.get(['mostVisitedCustomNames']);
      if (mostVisitedCustomNames[url]) {
        delete mostVisitedCustomNames[url];
        await storage.set({ mostVisitedCustomNames });
      }
      await loadMostVisitedSites();
      ui.showToast('Removed from Most Visited');
    } catch (error) {
      console.error('Error removing site:', error);
    }
  }

  async function editMostVisitedSite(url, newTitle) {
    const { mostVisitedCustomNames = {} } = await storage.get(['mostVisitedCustomNames']);
    mostVisitedCustomNames[url] = newTitle;
    await storage.set({ mostVisitedCustomNames });
    await loadMostVisitedSites();
    ui.showToast('Name updated');
  }

  // --- Bookmarks Loading ---

  function collectBookmarks(nodes, folder = '') {
    for (const node of nodes) {
      if (node.children) {
        collectBookmarks(node.children, node.title);
      } else if (node.url && node.url.startsWith('http')) {
        state.allBookmarks.push({
          id: node.id,
          title: node.title || extractDomain(node.url),
          url: node.url,
          folder,
        });
      }
    }
  }

  async function loadBookmarks() {
    const [treeNodes, stored] = await Promise.all([
      bookmarks.getTree(),
      storage.get(['bookmarkOrder', 'bookmarkGroups', 'groupOrder']),
    ]);

    state.allBookmarks = [];
    state.selectedBookmarks.clear();
    state.lastSelectedId = null;
    collectBookmarks(treeNodes[0].children);

    sortBySavedOrder(state.allBookmarks, stored.bookmarkOrder);
    state.bookmarkGroups = stored.bookmarkGroups || [];
    sortBySavedOrder(state.bookmarkGroups, stored.groupOrder);

    rebuildIndexes();
    pruneGroups();
    renderAll();
  }

  // --- Rendering (Batched with DocumentFragment) ---

  function buildBookmarkTile(bookmark) {
    const item = document.createElement('a');
    item.className = 'bookmark-item';
    if (state.selectedBookmarks.has(bookmark.id)) {
      item.classList.add('selected');
    }
    item.dataset.id = bookmark.id;
    item.dataset.type = 'bookmark';
    item.href = bookmark.url;
    applyLinkTarget(item, state.openInNewTab);

    const iconWrap = document.createElement('div');
    iconWrap.className = 'tile-icon-wrap';
    iconWrap.appendChild(ui.createFaviconElement(bookmark.title, bookmark.url, 'bookmark-icon'));

    const label = document.createElement('span');
    label.className = 'tile-label';
    label.textContent = bookmark.title;

    const tooltip = document.createElement('div');
    tooltip.className = 'bookmark-tooltip';
    tooltip.textContent = bookmark.title;

    item.append(iconWrap, label, tooltip);

    if (state.isEditMode) {
      dnd.attachHandlers(item, bookmark.id, 'bookmark');
    }

    return item;
  }

  function buildGroupTile(group) {
    const groupEl = document.createElement('div');
    groupEl.className = 'bookmark-group';
    groupEl.tabIndex = 0;
    groupEl.dataset.id = group.id;
    groupEl.dataset.type = 'group';

    const groupIcon = document.createElement('div');
    groupIcon.className = 'bookmark-group-icon';

    group.bookmarkIds
      .slice(0, 4)
      .map((id) => state.bookmarkById.get(id))
      .filter(Boolean)
      .forEach((bookmark) => {
        groupIcon.appendChild(ui.createFaviconElement(bookmark.title, bookmark.url, 'group-mini-icon'));
      });

    const meta = document.createElement('div');
    meta.className = 'bookmark-group-meta';

    const groupName = document.createElement('div');
    groupName.className = 'bookmark-group-name';
    groupName.textContent = group.name;

    const groupCount = document.createElement('div');
    groupCount.className = 'bookmark-group-count';
    groupCount.textContent = `${group.bookmarkIds.length} items`;

    meta.append(groupName, groupCount);
    groupEl.append(groupIcon, meta);

    if (state.isEditMode) {
      dnd.attachHandlers(groupEl, group.id, 'group');
    }

    return groupEl;
  }

  function renderGroups() {
    if (state.searchQuery.trim() || state.bookmarkGroups.length === 0) {
      el.bookmarkGroupsSection.hidden = true;
      return;
    }

    el.bookmarkGroupsSection.hidden = false;
    el.groupsCount.textContent = String(state.bookmarkGroups.length);

    const fragment = document.createDocumentFragment();
    state.bookmarkGroups.forEach((group) => fragment.appendChild(buildGroupTile(group)));
    el.bookmarkGroupsContainer.replaceChildren(fragment);
  }

  function renderBookmarksGrid() {
    const query = state.searchQuery.trim().toLowerCase();

    if (query) {
      el.bookmarkGroupsSection.hidden = true;
      el.bookmarksHeading.textContent = 'Search Results';
      state.visibleBookmarks = state.allBookmarks.filter(
        (b) => b.title.toLowerCase().includes(query) || b.url.toLowerCase().includes(query),
      );
    } else {
      el.bookmarksHeading.textContent = 'All Bookmarks';
      const groupedIds = getGroupedBookmarkIds();
      state.visibleBookmarks = state.allBookmarks.filter((b) => !groupedIds.has(b.id));
    }

    el.bookmarksCount.textContent = String(state.visibleBookmarks.length);

    if (state.visibleBookmarks.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = query ? 'No matching bookmarks found' : 'No ungrouped bookmarks';
      el.bookmarksContainer.replaceChildren(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    state.visibleBookmarks.forEach((b) => fragment.appendChild(buildBookmarkTile(b)));
    el.bookmarksContainer.replaceChildren(fragment);
  }

  function renderAll() {
    renderGroups();
    renderBookmarksGrid();
    refreshExpandedGroupOverlay();
  }

  function updateLinkTargets() {
    document.querySelectorAll('.most-visited-item, .bookmark-item').forEach((anchor) => {
      applyLinkTarget(anchor, state.openInNewTab);
    });
  }

  // --- Group Overlay & Operations ---

  function populateExpandedContent(group, contentEl) {
    const fragment = document.createDocumentFragment();
    group.bookmarkIds.forEach((bookmarkId) => {
      const bookmark = state.bookmarkById.get(bookmarkId);
      if (bookmark) fragment.appendChild(buildBookmarkTile(bookmark));
    });
    contentEl.replaceChildren(fragment);
  }

  function expandGroup(group) {
    if (!group) return;
    closeGroupOverlay();
    state.expandedGroupId = group.id;

    const overlay = document.createElement('div');
    overlay.className = 'group-overlay';
    overlay.id = 'groupOverlay';

    const expanded = document.createElement('div');
    expanded.className = 'group-expanded';

    const header = document.createElement('div');
    header.className = 'group-expanded-header';

    const title = document.createElement('span');
    title.className = 'group-expanded-title';
    title.title = 'Click to rename';
    title.textContent = group.name;
    title.addEventListener('click', () => openEditGroupModal(group));

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'group-expanded-close';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', closeGroupOverlay);

    header.append(title, closeBtn);

    const content = document.createElement('div');
    content.className = 'group-expanded-content';
    populateExpandedContent(group, content);

    expanded.append(header, content);
    overlay.appendChild(expanded);

    const tooltip = document.createElement('div');
    tooltip.className = 'bookmark-tooltip group-floating-tooltip';
    overlay.appendChild(tooltip);

    const hideGroupTooltip = () => {
      tooltip.classList.remove('visible');
    };

    content.addEventListener('mouseover', (e) => {
      if (state.isEditMode) return;
      const item = e.target.closest('.bookmark-item');
      if (!item || !content.contains(item)) return;
      const text = item.querySelector('.bookmark-tooltip')?.textContent?.trim();
      if (!text) return;

      tooltip.textContent = text;
      const rect = item.getBoundingClientRect();
      const halfWidth = tooltip.offsetWidth / 2;
      const centerX = Math.max(
        halfWidth + 8,
        Math.min(rect.left + rect.width / 2, window.innerWidth - halfWidth - 8),
      );
      tooltip.style.left = `${centerX}px`;
      tooltip.style.top = `${rect.top - 6}px`;
      tooltip.classList.add('visible');
    });

    content.addEventListener('mouseout', (e) => {
      const fromItem = e.target.closest('.bookmark-item');
      const toItem = e.relatedTarget?.closest?.('.bookmark-item');
      if (fromItem && fromItem !== toItem) {
        hideGroupTooltip();
      }
    });

    content.addEventListener('scroll', hideGroupTooltip, { passive: true });

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeGroupOverlay();
    });

    document.body.appendChild(overlay);
  }

  function refreshExpandedGroupOverlay() {
    if (!state.expandedGroupId) return;
    const group = state.groupById.get(state.expandedGroupId);
    if (!group) {
      closeGroupOverlay();
      return;
    }

    const titleEl = document.querySelector('#groupOverlay .group-expanded-title');
    const contentEl = document.querySelector('#groupOverlay .group-expanded-content');
    document.querySelector('#groupOverlay .group-floating-tooltip')?.classList.remove('visible');
    if (titleEl) titleEl.textContent = group.name;
    if (contentEl) populateExpandedContent(group, contentEl);
  }

  function closeGroupOverlay() {
    document.getElementById('groupOverlay')?.remove();
    state.expandedGroupId = null;
  }

  function openEditGroupModal(group) {
    el.editGroupName.value = group.name;
    el.editGroupId.value = group.id;
    ui.openModal(el.editGroupModal);
  }

  function createGroup(bookmark1Id, bookmark2Id) {
    const newGroup = {
      id: `group-${Date.now()}`,
      name: 'New Group',
      bookmarkIds: [bookmark1Id, bookmark2Id],
    };

    state.bookmarkGroups.push(newGroup);
    rebuildIndexes();
    saveGroups();
    renderAll();
    setTimeout(() => openEditGroupModal(newGroup), 80);
  }

  function addToGroup(groupId, bookmarkId) {
    const group = state.groupById.get(groupId);
    if (!group || group.bookmarkIds.includes(bookmarkId)) return;

    group.bookmarkIds.push(bookmarkId);
    saveGroups();
    renderAll();
  }

  function removeBookmarkFromGroups(bookmarkId, shouldRender = true) {
    state.bookmarkGroups.forEach((group) => {
      const index = group.bookmarkIds.indexOf(bookmarkId);
      if (index !== -1) group.bookmarkIds.splice(index, 1);
    });

    pruneGroups();
    saveGroups();
    if (shouldRender) renderAll();
  }

  function ungroupBookmarks(groupId) {
    state.bookmarkGroups = state.bookmarkGroups.filter((g) => g.id !== groupId);
    rebuildIndexes();
    saveGroups();
    renderAll();
    ui.showToast('Group dissolved');
  }

  async function deleteGroup(groupId, shouldDeleteBookmarks = false) {
    const group = state.groupById.get(groupId);
    if (!group) return;

    if (shouldDeleteBookmarks) {
      await Promise.all(
        group.bookmarkIds.map((id) =>
          bookmarks.remove(id).catch((err) => console.error('Error deleting bookmark:', err)),
        ),
      );
      const removedIds = new Set(group.bookmarkIds);
      state.allBookmarks = state.allBookmarks.filter((b) => !removedIds.has(b.id));
    }

    state.bookmarkGroups = state.bookmarkGroups.filter((g) => g.id !== groupId);
    rebuildIndexes();
    saveGroups();
    renderAll();
    ui.showToast(shouldDeleteBookmarks ? 'Group and bookmarks deleted' : 'Group dissolved');
  }

  // --- Zero-Rebuild Selection Mode ---

  function syncSelectionVisuals() {
    document.querySelectorAll('.bookmark-item').forEach((item) => {
      item.classList.toggle('selected', state.selectedBookmarks.has(item.dataset.id));
    });
  }

  function updateSelectionBar() {
    const count = state.selectedBookmarks.size;
    el.selectionCount.textContent = `${count} selected`;
    el.deleteSelectedBtn.disabled = count === 0;

    const allVisibleSelected =
      state.visibleBookmarks.length > 0 &&
      state.visibleBookmarks.every((b) => state.selectedBookmarks.has(b.id));
    el.selectAllBtn.textContent = allVisibleSelected ? 'Deselect All' : 'Select All';
  }

  function toggleBookmarkSelection(bookmarkId, itemEl, event) {
    if (event?.shiftKey && state.lastSelectedId) {
      window.getSelection()?.removeAllRanges();
      const containerItems = Array.from(itemEl.parentElement.querySelectorAll('.bookmark-item'));
      const ids = containerItems.map((node) => node.dataset.id);
      const anchorIndex = ids.indexOf(state.lastSelectedId);
      const targetIndex = ids.indexOf(bookmarkId);

      if (anchorIndex !== -1 && targetIndex !== -1) {
        const start = Math.min(anchorIndex, targetIndex);
        const end = Math.max(anchorIndex, targetIndex);
        const shouldSelect = state.selectedBookmarks.has(state.lastSelectedId);

        for (let i = start; i <= end; i++) {
          const id = ids[i];
          if (shouldSelect) {
            state.selectedBookmarks.add(id);
          } else {
            state.selectedBookmarks.delete(id);
          }
          containerItems[i].classList.toggle('selected', shouldSelect);
        }

        updateSelectionBar();
        return;
      }
    }

    const nextSelected = !state.selectedBookmarks.has(bookmarkId);
    if (nextSelected) {
      state.selectedBookmarks.add(bookmarkId);
    } else {
      state.selectedBookmarks.delete(bookmarkId);
    }
    itemEl.classList.toggle('selected', nextSelected);
    state.lastSelectedId = bookmarkId;
    updateSelectionBar();
  }

  function selectAllVisible() {
    const allSelected =
      state.visibleBookmarks.length > 0 &&
      state.visibleBookmarks.every((b) => state.selectedBookmarks.has(b.id));

    if (allSelected) {
      state.visibleBookmarks.forEach((b) => state.selectedBookmarks.delete(b.id));
    } else {
      state.visibleBookmarks.forEach((b) => state.selectedBookmarks.add(b.id));
    }
    state.lastSelectedId = null;
    syncSelectionVisuals();
    updateSelectionBar();
  }

  function enterSelectionMode() {
    if (state.isEditMode) exitEditMode();

    state.isSelectionMode = true;
    state.selectedBookmarks.clear();
    state.lastSelectedId = null;
    document.body.classList.add('selection-mode');
    el.selectionBar.hidden = false;
    syncSelectionVisuals();
    updateSelectionBar();
  }

  function exitSelectionMode() {
    state.isSelectionMode = false;
    state.selectedBookmarks.clear();
    state.lastSelectedId = null;
    document.body.classList.remove('selection-mode');
    el.selectionBar.hidden = true;
    syncSelectionVisuals();
  }

  // --- Edit Mode ---

  function enterEditMode() {
    if (state.isSelectionMode) exitSelectionMode();

    state.isEditMode = true;
    document.body.classList.add('edit-mode');
    el.editBanner.hidden = false;
    el.editModeBtn.hidden = true;
    el.doneEditingBtn.hidden = false;
    el.deleteBookmarksBtn.hidden = true;
    el.addBookmarkBtn.hidden = true;

    renderAll();
  }

  function exitEditMode() {
    state.isEditMode = false;
    document.body.classList.remove('edit-mode');
    el.editBanner.hidden = true;
    el.editModeBtn.hidden = false;
    el.doneEditingBtn.hidden = true;
    el.deleteBookmarksBtn.hidden = false;
    el.addBookmarkBtn.hidden = false;

    saveBookmarkOrder();
    saveGroupOrder();
    renderAll();
  }

  // --- Bookmark CRUD (Targeted DOM updates where possible) ---

  function addBookmarkLocal(newBookmark) {
    state.allBookmarks.push(newBookmark);
    state.bookmarkById.set(newBookmark.id, newBookmark);
    renderBookmarksGrid();
  }

  async function deleteBookmark(bookmarkId) {
    try {
      await bookmarks.remove(bookmarkId);
      state.allBookmarks = state.allBookmarks.filter((b) => b.id !== bookmarkId);
      state.bookmarkById.delete(bookmarkId);

      const wasGrouped = state.bookmarkGroups.some((g) => g.bookmarkIds.includes(bookmarkId));
      if (wasGrouped) {
        removeBookmarkFromGroups(bookmarkId, true);
      } else {
        state.visibleBookmarks = state.visibleBookmarks.filter((b) => b.id !== bookmarkId);
        el.bookmarksCount.textContent = String(state.visibleBookmarks.length);
        const node = el.bookmarksContainer.querySelector(`.bookmark-item[data-id="${CSS.escape(bookmarkId)}"]`);
        node?.remove();
        if (state.visibleBookmarks.length === 0) {
          renderBookmarksGrid();
        }
      }

      ui.showToast('Bookmark deleted');
    } catch (error) {
      console.error('Error deleting bookmark:', error);
    }
  }

  async function editBookmark(bookmarkId, newTitle, newUrl) {
    try {
      await bookmarks.update(bookmarkId, { title: newTitle, url: newUrl });
      const target = state.bookmarkById.get(bookmarkId);
      if (target) {
        const urlChanged = target.url !== newUrl;
        target.title = newTitle;
        target.url = newUrl;
        if (urlChanged) {
          invalidateFaviconCache(newUrl);
        }

        const nodes = document.querySelectorAll(`.bookmark-item[data-id="${CSS.escape(bookmarkId)}"]`);
        nodes.forEach((node) => {
          node.href = newUrl;
          const label = node.querySelector('.tile-label');
          const tooltip = node.querySelector('.bookmark-tooltip');
          if (label) label.textContent = newTitle;
          if (tooltip) tooltip.textContent = newTitle;
          if (urlChanged) {
            const wrap = node.querySelector('.tile-icon-wrap');
            if (wrap) wrap.replaceChildren(ui.createFaviconElement(newTitle, newUrl, 'bookmark-icon'));
          }
        });

        if (urlChanged && state.bookmarkGroups.some((g) => g.bookmarkIds.includes(bookmarkId))) {
          renderGroups();
        }
      }
      ui.showToast('Bookmark updated');
    } catch (error) {
      console.error('Error updating bookmark:', error);
    }
  }

  async function deleteSelectedBookmarks() {
    const count = state.selectedBookmarks.size;
    if (count === 0) return;

    const choice = await ui.showConfirm({
      title: 'Delete Bookmarks',
      message: `Permanently delete ${count} selected bookmark${count === 1 ? '' : 's'}?`,
      okLabel: `Delete (${count})`,
    });
    if (choice !== 'ok') return;

    await Promise.all(
      Array.from(state.selectedBookmarks).map((id) =>
        bookmarks.remove(id).catch((err) => console.error('Error deleting bookmark:', err)),
      ),
    );

    state.isSelectionMode = false;
    state.selectedBookmarks.clear();
    state.lastSelectedId = null;
    document.body.classList.remove('selection-mode');
    el.selectionBar.hidden = true;

    await loadBookmarks();
    ui.showToast(`Deleted ${count} bookmark${count === 1 ? '' : 's'}`);
  }

  return {
    loadMostVisitedSites,
    removeMostVisitedSite,
    editMostVisitedSite,
    loadBookmarks,
    renderAll,
    renderGroups,
    renderBookmarksGrid,
    updateLinkTargets,
    expandGroup,
    closeGroupOverlay,
    openEditGroupModal,
    createGroup,
    addToGroup,
    removeBookmarkFromGroups,
    ungroupBookmarks,
    deleteGroup,
    rebuildIndexes,
    saveGroups,
    saveGroupOrder,
    saveBookmarkOrder,
    toggleBookmarkSelection,
    selectAllVisible,
    enterSelectionMode,
    exitSelectionMode,
    enterEditMode,
    exitEditMode,
    addBookmarkLocal,
    deleteBookmark,
    editBookmark,
    deleteSelectedBookmarks,
  };
}
