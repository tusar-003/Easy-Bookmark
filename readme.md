# Easy Bookmarks

A clean, minimal browser extension that turns your new tab page into an organized bookmark dashboard. Maintained separately for **Firefox** (Mozilla Add-ons) and **Chrome/Chromium-based browsers** (local unpacked).

## Supported Browsers

- **Firefox** (and Firefox-based browsers) — Manifest V2
- **Chrome** (and Chromium-based browsers like Edge, Brave, Opera, Vivaldi) — Manifest V3

## Features

- **Full-Width Tile Grid**: Flat, minimal tiles with favicons, truncated titles, hover tooltips, and default gray globe fallbacks
- **Most Visited Sites**: Quick access to up to 12 frequently visited websites with custom names and removal support (can be toggled on/off in Settings)
- **Bookmark Groups**:
  - Enter Edit Mode and drop one bookmark onto another to create a group, or onto an existing group to add it
  - Groups show a 2×2 icon preview, group name, and item count
  - Click a group to view its bookmarks in an overlay modal; right-click to rename, ungroup, or delete
- **Instant Search**: Filter bookmarks by title or URL with the `/` keyboard shortcut (`Esc` clears/blurs)
- **Settings Panel** (slide-out drawer on the right):
  - **Light & Dark Mode** with **10 Color Palettes**: Natural, Monochrome, Material, Dracula, Nord, Catppuccin, Tokyo Night, Gruvbox, Solarized, and Rosé Pine
  - **Show Bookmark Titles**: Toggle off for compact icon-only tiles
  - **Tile Density**: Compact, Normal, or Comfortable grid spacing
  - **Show Most Visited** & **Open in New Tab** toggles
  - **Import / Export Bookmarks (HTML)** and **Reset Custom Order**
- **Bulk Delete with Shift+Click**: Select individual bookmarks or hold `Shift` and click to select ranges, plus `Select All` / `Deselect All`
- **Context Menus**: Open in new tab, copy URL, edit/rename, remove from group, or delete

## Installation

### Chrome / Chromium-based Browsers (Local Unpacked)
1. Download or clone this repository
2. Open `chrome://extensions/` and enable **Developer mode**
3. Click **Load unpacked** and select the **`Chrome`** folder

### Firefox (Developer Mode)
1. Download or clone this repository
2. Open `about:debugging#/runtime/this-firefox`
3. Click **Load Temporary Add-on...** and select `Firefox/manifest.json`

### Firefox (Permanent / AMO)
- Distributed on [Firefox Add-ons](https://addons.mozilla.org/) and automated via [firefox-publish.yml](.github/workflows/firefox-publish.yml).

## Keyboard Shortcuts

- `/` — Focus search bar
- `Esc` — Close open modals, context menus, Settings panel, group overlay, or exit Edit/Selection mode
- `Shift + Click` (in Bulk Delete mode) — Select or deselect a range of bookmarks

## Permissions

- `bookmarks`: Read, create, edit, and delete browser bookmarks
- `storage`: Persist theme, palette, layout preferences, bookmark groups, and custom order locally
- `topSites`: Display your most frequently visited sites
- `history`: Allow removing sites from the Most Visited section
- `favicon` *(Chrome only)*: Read Chrome's local favicon cache via `/_favicon/`

## Project Structure

```text
Easy Bookmark/
├── Chrome/                   # Chrome Manifest V3 (v2.1)
│   ├── manifest.json
│   ├── background.js
│   ├── newtab.html
│   ├── style.css
│   ├── icons/
│   └── js/
│       ├── api.js            # Chrome callback->Promise wrappers & _favicon loader
│       ├── bookmarks.js
│       ├── dragDrop.js
│       ├── main.js
│       ├── settings.js
│       └── ui.js
│
├── Firefox/                  # Firefox Manifest V2 (v2.1.1)
│   ├── manifest.json
│   ├── background.js
│   ├── newtab.html
│   ├── style.css
│   ├── icons/
│   └── js/
│       ├── api.js            # browser.* Promise API & favicon loader
│       ├── bookmarks.js
│       ├── dragDrop.js
│       ├── main.js
│       ├── settings.js
│       └── ui.js
│
├── .github/workflows/
│   └── firefox-publish.yml   # Automated AMO signing via web-ext
└── readme.md
```

## Author

LinkedIn: [Tusar mondal](https://www.linkedin.com/in/tusarmondal/)
