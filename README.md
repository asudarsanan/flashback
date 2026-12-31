# Flashback

**Flashback** is a fast, local-first Spotlight command palette extension for Chrome, Edge, Brave, Arc, and Firefox. It replaces clunky history and tab switching with a floating Liquid Glass overlay and deterministic, user-definable tab workflows — zero cloud, zero AI, zero telemetry, and no broad `<all_urls>` install warning.

![Flashback Icon](icons/readme_logo.png)

## Highlights (v2.0.0)

- **Real Floating Liquid Glass Overlay:** Uses on-demand `activeTab` + `scripting` to render a hardware-accelerated blurred glass backdrop inside a closed Shadow DOM, with the palette isolated in an extension-origin iframe so websites can never inspect your history, tabs, or keystrokes. Automatically matches the host page's `color-scheme` and background luminance (dark smoked glass over dark sites, clear glass over light sites) with a prismatic optical bezel and pointer-tracked specular light. Restricted pages (`chrome://`, `about:`, Web Store) fall back to a centered popup window.
- **Custom Actions & Workflows (`/actions`, `/run`):** Build deterministic, zero-AI multi-step tab macros in **Settings** with a visual step builder, live dry-run preview, JSON import/export, and automatic local undo snapshots before any close step. Ships with **10 built-in presets** and **17 composable step types** across Group, Close, Audio & Pin, and Windows/Workspaces.
- **Unified, Typo-Tolerant Search:** Instant open (`<60` recent history + `bookmarks.getRecent` with background cache warming) across open tabs, bookmarks, full browsing history, and recently closed tabs in one blended ranking with Damerau-Levenshtein typo tolerance (`githbu` → `GitHub`) and on-device frecency learning.
- **10 Built-in Themes + Custom JSON:** Adaptive Liquid Glass (Dark & Light), Retro, Catppuccin, Dracula, Alien Blood, Nord, Gruvbox, Tokyo Night, Solarized, and Rosé Pine — live-previewed with `/theme` and extensible via allowlist-sanitized custom theme JSON.
- **Quick Actions Menu (`Tab`):** Single-key shortcuts for Pin (`P`), Mute (`M`), Close (`W`), Incognito (`I`), Copy URL (`C`), Copy Markdown (`K`), and Bookmark (`B`), plus Remove from History.
- **Safe Calculator & Converters (`=`):** Zero-`eval` recursive-descent math parser, plus unit conversions (`= 24px to rem`, `= 100f to c`), duration sums (`= 2h 30m in min`), Unix timestamps (`= now`), and hex/rgb color swatches (`= #0a84ff`).
- **Tab Hygiene, Workspaces & Custom Bangs:** `/dupes`, `/audible`, `/groups`, `/save <name>`, `/restore <name>`, `/workspaces`, and customizable search bangs (`g`, `gh`, `yt`, `mdn`, `so`, `w`).
- **Opt-In Local Page Recall:** Optional IndexedDB full-text search across visited pages (requests optional host permission only when enabled and revokes it when turned off).
- **Lean & Cross-Browser:** ~96 KB packaged size for Chrome/Chromium and Firefox **139+** (MV3), full `options.html` (synced preferences + local workflows/workspaces/frecency backup), first-run onboarding, ARIA combobox/listbox support, and Vim navigation mode (`Ctrl+J/K/N/P`).

## Quick Commands

| Input | Action |
|---|---|
| `<query>` | Unified search across tabs, bookmarks, history, closed tabs, and matching workflow triggers |
| `domain: <query>` | Filter results by domain (e.g. `github: router`) |
| `gh <query>` | Custom bang search (`g`, `gh`, `yt`, `mdn`, `so`, `w`, or add your own) |
| `= <expr>` | Calculator, unit/duration converter, Unix timestamp, or color swatch |
| `/actions [filter]` | Browse and run custom multi-step tab workflows |
| `/run <name>` | Preview and run a custom action by name or trigger (e.g. `/run focus`, `/run group`, `/run eod`) |
| `/tabs`, `/bookmarks`, `/closed`, `/history` | Narrow search to one source |
| `/dupes` | Find and close duplicate tabs across windows |
| `/audible` | Jump to or mute tabs playing audio |
| `/groups` | Search and collapse/expand tab groups |
| `/save <name>` / `/restore <name>` / `/workspaces` | Manage local tab workspaces |
| `/recall <query>` | Search opt-in local full-text page recall |
| `/theme [name]` | Live-preview and switch among 10 built-in themes or custom JSON |
| `/settings` / `/shortcut` | Open Settings or browser shortcuts page |
| `/clear` | Clear browser history (two-step inline confirmation) |

## Built-in Workflow Presets

All presets can be enabled/disabled, edited, duplicated, deleted, exported, or imported as JSON in **Settings → Custom Actions & Workflows**. Typing a trigger directly in Flashback (e.g. `focus`, `eod`, `group`) also surfaces it with an `ACTION` badge.

| Preset | Trigger | What it does |
|---|---|---|
| Group by Domain | `/group` | Group every domain with 2+ tabs in the current window |
| Close All Groups | `/closegroups` | Close tabs inside every tab group (saves undo snapshot) |
| Ungroup All | `/ungroup` | Remove all tab groups while keeping every tab open |
| Collapse All Groups | `/collapse` | Collapse every tab group instantly |
| Expand All Groups | `/expand` | Expand every collapsed tab group instantly |
| Focus Mode | `/focus` | Mute noise (except Meet/Zoom), close distraction sites, group remaining tabs by domain |
| Clean Duplicates | `/dedupe` | Close duplicate tabs across all windows (keeps active & pinned) |
| Mute Noisy Tabs | `/mute` | Mute all audible tabs except meeting calls |
| Close Tabs to the Right | `/closeright` | Close unpinned tabs to the right of the active tab |
| End of Day | `/eod` | Save current window as `EOD YYYY-MM-DD`, dedupe, and close other tabs |

## Keyboard Shortcuts

- **Open / Toggle:** `Ctrl+Shift+K` (`Cmd+Shift+K` on Mac; `Alt+K` / `MacCtrl+Shift+K` on Firefox)
- **Navigate:** `↑` / `↓` (plus `Ctrl+J/K/N/P` in Vim mode)
- **Open / Switch:** `Enter` (`Ctrl/Cmd+Enter` or `Ctrl/Cmd+Click` new tab · `Shift+Enter` or `Shift+Click` copy URL)
- **Autocomplete / Quick Actions:** `Tab`
- **Quick Action Shortcuts:** `P` pin · `M` mute · `W` close · `I` incognito · `C` copy URL · `K` copy Markdown · `B` bookmark
- **Back / Close:** `Esc`

## Development & Verification

Requires Node.js >= 20 and Python 3 (for zip packaging).

```bash
npm run check   # Static checks (MV3 CSP, permissions, icons, HTML asset refs, version sync)
npm run build   # Produce dist/flashback-chrome-v2.0.0.zip & dist/flashback-firefox-v2.0.0.xpi
npm test        # Run unit tests (node:test, 48 tests across 15 suites)
npm run verify  # Run check + build + test
```

## Loading Unpacked

1. Clone this repository.
2. **Chrome / Edge / Brave / Arc:** Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select this directory (or `dist/chrome`).
3. **Firefox (139+):** Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and select `dist/firefox/manifest.json`.

## Privacy

Flashback is 100% local-first with zero external servers, zero AI APIs, and zero telemetry. Workflows, workspaces, and frecency ranking are stored locally in `storage.local`; lightweight UI preferences sync via `storage.sync`. See [docs/privacy-policy.html](docs/privacy-policy.html) and [docs/privacy-policy.md](docs/privacy-policy.md).

## License

MIT — see [LICENSE](LICENSE).
