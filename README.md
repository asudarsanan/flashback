# Flashback

**Flashback** is a fast, local-first Spotlight command palette extension for Chrome, Edge, Brave, Arc, and Firefox. It replaces clunky history/tab switching with a floating Liquid Glass overlay — zero cloud, zero telemetry, and no broad `<all_urls>` install warning.

![Flashback Icon](icons/readme_logo.png)

## What's New in v2.0.0

- **Real Floating Glass Overlay:** Uses on-demand `activeTab` + `scripting` to render a real page-blur backdrop inside a closed Shadow DOM, with the palette isolated in an extension-origin iframe so websites can never inspect your history, tabs, or keystrokes. Restricted pages (`chrome://`, `about:`, Web Store) automatically fall back to a centered popup window.
- **Unified, Typo-Tolerant Search:** Searches open tabs, bookmarks, full browsing history (beyond 30 days / 2k items), and recently closed tabs in one blended ranking with Damerau-Levenshtein typo tolerance (`githbu` → `GitHub`) and on-device frecency learning.
- **Safe Calculator & Converters (`=`):** Zero-`eval` recursive-descent math parser, plus unit conversions (`= 24px to rem`, `= 100f to c`), duration sums (`= 2h 30m in min`), Unix timestamps (`= now`), and hex/rgb color swatches (`= #0a84ff`).
- **Quick Actions Menu (`Tab`):** Copy URL, copy Markdown link, open in incognito, pin/unpin, mute/unmute, close tab, bookmark, or remove from history.
- **Tab Hygiene & Workspaces:** `/dupes`, `/audible`, `/groups`, `/save <name>`, `/restore <name>`, `/workspaces`.
- **Custom Bangs / Quick Links:** `g`, `gh`, `yt`, `mdn`, `so`, `w` — fully customizable in Settings.
- **Opt-In Local Page Recall:** Optional IndexedDB full-text search across visited pages (requests optional host permission only if enabled).
- **Onboarding, Settings & Cross-Browser Packaging:** First-run guide, full `options.html` (synced settings, custom theme JSON import/export, excluded domains, backup JSON), Vim navigation mode (`Ctrl+J/K/N/P`), and automated Chrome + Firefox packaging.

## Quick Commands

| Input | Action |
|---|---|
| `<query>` | Unified search across tabs, bookmarks, history, and closed tabs |
| `domain: <query>` | Filter results by domain (e.g. `github: router`) |
| `gh <query>` | Custom bang search (`g`, `gh`, `yt`, `mdn`, `so`, `w`, or add your own) |
| `= <expr>` | Calculator, unit/duration converter, Unix timestamp, or color swatch |
| `/tabs`, `/bookmarks`, `/closed`, `/history` | Narrow search to one source |
| `/dupes` | Find and close duplicate tabs across windows |
| `/audible` | Jump to or mute audible tabs |
| `/groups` | Search and collapse/expand tab groups |
| `/save <name>` / `/restore <name>` / `/workspaces` | Manage local tab workspaces |
| `/actions` | Browse and run custom multi-step tab workflows (10 built-in presets + visual builder in Settings) |
| `/run <name>` | Preview and run a custom action by name or trigger (e.g. `/run focus`, `/run group`, `/run eod`) |
| `/recall <query>` | Search opt-in local full-text page recall |
| `/theme [name]` | Live-preview and switch among 10 built-in themes or custom JSON |
| `/settings` / `/shortcut` | Open Settings or browser shortcuts page |
| `/clear` | Clear browser history (two-step inline confirmation) |

## Keyboard Shortcuts

- **Open / Toggle:** `Ctrl+Shift+K` (`Cmd+Shift+K` on Mac; `Alt+K` on Firefox)
- **Navigate:** `↑` / `↓` (plus `Ctrl+J/K/N/P` in Vim mode)
- **Open / Switch:** `Enter` (`Ctrl/Cmd+Enter` new tab · `Shift+Enter` copy URL)
- **Autocomplete / Quick Actions:** `Tab`
- **Back / Close:** `Esc`

## Development & Verification

Requires Node.js >= 20 and Python 3 (for zip packaging).

```bash
npm run check   # Static checks (MV3 CSP, no eval/Function, no <all_urls>, version sync)
npm test        # Run unit tests (node:test)
npm run build   # Produce dist/flashback-chrome-v2.0.0.zip & dist/flashback-firefox-v2.0.0.xpi
npm run verify  # Run check + test + build
```

## Loading Unpacked

1. Clone this repository.
2. **Chrome/Edge/Brave:** Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select this directory (or `dist/chrome`).
3. **Firefox:** Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and select `dist/firefox/manifest.json`.

## Privacy

Flashback is 100% local-first with zero external servers or telemetry. See [docs/privacy-policy.html](docs/privacy-policy.html).

## License

MIT — see [LICENSE](LICENSE).
