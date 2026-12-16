import { storage } from './api.js';

const browserAPI = typeof browser !== 'undefined' ? browser : chrome;

const PALETTES = new Set([
  'natural',
  'monochrome',
  'material',
  'dracula',
  'nord',
  'catppuccin',
  'tokyonight',
  'gruvbox',
  'solarized',
  'rosepine',
]);
const DENSITIES = new Set(['compact', 'normal', 'comfortable']);

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Manages the slide-out settings drawer, theme preferences, and bookmark export/reset.
 */
export function initSettings({ state, el, ui, onToggleNewTab, onResetOrder }) {
  function applyPreferencesUi() {
    document.body.classList.toggle('dark-theme', state.isDark);
    document.body.dataset.palette = state.palette;
    document.body.classList.toggle('hide-labels', !state.showBookmarkLabels);
    document.body.dataset.density = state.tileDensity;
    el.mostVisitedSection.hidden = !state.showMostVisited;

    el.themeToggleBtn.title = state.isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode';
    el.toggleShowLabels.checked = state.showBookmarkLabels;
    el.toggleMostVisited.checked = state.showMostVisited;
    el.toggleNewTab.checked = state.openInNewTab;

    el.paletteGrid.querySelectorAll('.palette-card').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.palette === state.palette);
    });

    el.settingsDrawer.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.classList.toggle('active', (btn.dataset.mode === 'dark') === state.isDark);
    });

    el.densityControl.querySelectorAll('[data-density]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.density === state.tileDensity);
    });
  }

  async function syncTabPermissionToggle() {
    if (!el.toggleTabIcons || !browserAPI.permissions) return;
    try {
      el.toggleTabIcons.checked = await browserAPI.permissions.contains({ permissions: ['tabs'] });
    } catch {
      el.toggleTabIcons.checked = false;
    }
  }

  async function loadPreferences() {
    const result = await storage.get([
      'theme',
      'palette',
      'showBookmarkLabels',
      'tileDensity',
      'showMostVisited',
      'openInNewTab',
    ]);
    state.isDark = result.theme !== 'light';
    state.palette = PALETTES.has(result.palette) ? result.palette : 'natural';
    state.showBookmarkLabels = result.showBookmarkLabels !== false;
    state.tileDensity = DENSITIES.has(result.tileDensity) ? result.tileDensity : 'normal';
    state.showMostVisited = result.showMostVisited !== false;
    state.openInNewTab = result.openInNewTab === true;
    applyPreferencesUi();
    await syncTabPermissionToggle();
  }

  function openSettings() {
    ui.closeContextMenus();
    syncTabPermissionToggle();
    el.settingsDrawer.classList.add('open');
    el.settingsBackdrop.classList.add('open');
    el.settingsDrawer.setAttribute('aria-hidden', 'false');
    el.settingsBtn.setAttribute('aria-expanded', 'true');
  }

  function closeSettings() {
    el.settingsDrawer.classList.remove('open');
    el.settingsBackdrop.classList.remove('open');
    el.settingsDrawer.setAttribute('aria-hidden', 'true');
    el.settingsBtn.setAttribute('aria-expanded', 'false');
  }

  el.settingsBtn.addEventListener('click', () => {
    if (el.settingsDrawer.classList.contains('open')) {
      closeSettings();
    } else {
      openSettings();
    }
  });
  el.closeSettingsBtn.addEventListener('click', closeSettings);
  el.settingsBackdrop.addEventListener('click', closeSettings);

  el.themeToggleBtn.addEventListener('click', () => {
    state.isDark = !state.isDark;
    applyPreferencesUi();
    storage.set({ theme: state.isDark ? 'dark' : 'light' });
  });

  el.settingsDrawer.querySelectorAll('[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.isDark = btn.dataset.mode === 'dark';
      applyPreferencesUi();
      storage.set({ theme: state.isDark ? 'dark' : 'light' });
    });
  });

  el.paletteGrid.querySelectorAll('.palette-card').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextPalette = btn.dataset.palette;
      if (!PALETTES.has(nextPalette)) return;
      state.palette = nextPalette;
      applyPreferencesUi();
      storage.set({ palette: nextPalette });
    });
  });

  el.toggleShowLabels.addEventListener('change', () => {
    state.showBookmarkLabels = el.toggleShowLabels.checked;
    applyPreferencesUi();
    storage.set({ showBookmarkLabels: state.showBookmarkLabels });
  });

  el.densityControl.querySelectorAll('[data-density]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.tileDensity = btn.dataset.density;
      applyPreferencesUi();
      storage.set({ tileDensity: state.tileDensity });
    });
  });

  el.toggleMostVisited.addEventListener('change', () => {
    state.showMostVisited = el.toggleMostVisited.checked;
    applyPreferencesUi();
    storage.set({ showMostVisited: state.showMostVisited });
  });

  el.toggleNewTab.addEventListener('change', () => {
    state.openInNewTab = el.toggleNewTab.checked;
    applyPreferencesUi();
    storage.set({ openInNewTab: state.openInNewTab });
    onToggleNewTab();
  });

  el.toggleTabIcons?.addEventListener('change', async () => {
    if (!browserAPI.permissions) return;
    const wantEnabled = el.toggleTabIcons.checked;
    try {
      if (wantEnabled) {
        const granted = await browserAPI.permissions.request({ permissions: ['tabs'] });
        el.toggleTabIcons.checked = granted;
        ui.showToast(granted ? 'Auto-save missing icons enabled' : 'Permission not granted');
      } else {
        await browserAPI.permissions.remove({ permissions: ['tabs'] });
        el.toggleTabIcons.checked = false;
        ui.showToast('Auto-save missing icons disabled');
      }
    } catch {
      await syncTabPermissionToggle();
      ui.showToast('Could not update setting');
    }
  });

  el.exportBookmarksBtn.addEventListener('click', () => {
    const lines = [
      '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
      '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
      '<TITLE>Bookmarks</TITLE>',
      '<H1>Bookmarks</H1>',
      '<DL><p>',
      ...state.allBookmarks.map(
        (b) => `    <DT><A HREF="${escapeHtml(b.url)}">${escapeHtml(b.title)}</A>`,
      ),
      '</DL><p>',
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'easy-bookmarks-export.html';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    ui.showToast(`Exported ${state.allBookmarks.length} bookmarks`);
  });

  el.resetOrderBtn.addEventListener('click', async () => {
    const choice = await ui.showConfirm({
      title: 'Reset Custom Order',
      message: 'Restore default bookmark and group ordering? Your bookmarks and groups will be kept.',
      okLabel: 'Reset',
      okDanger: false,
    });
    if (choice !== 'ok') return;
    await storage.set({ bookmarkOrder: [], groupOrder: [] });
    await onResetOrder();
    ui.showToast('Custom order reset');
  });

  return { loadPreferences, closeSettings };
}
