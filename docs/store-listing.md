# Store Listing Kit — Flashback v2.0.0

## Chrome Web Store / Edge Add-ons / Firefox Add-ons Copy

### Name
Flashback — Spotlight Search Overlay

### Short Description (max 132 chars)
Fast, local-first Spotlight overlay for tabs, history, bookmarks, workspaces, calculator, and quick actions. Zero telemetry.

### Detailed Description
Flashback brings a fast, local-first Spotlight command palette right into your browser — with zero cloud accounts, zero telemetry, and no broad `<all_urls>` install warning.

**Key Features**
- **Real Floating Glass Overlay:** Press `Ctrl+Shift+K` (`Cmd+Shift+K` on Mac, `Alt+K` on Firefox) on any webpage to open a blurred Spotlight overlay. Restricted browser pages automatically fall back to a centered popup window.
- **User-Definable Actions & Workflows (`/actions`, `/run`):** Build deterministic multi-step tab macros in Settings (zero AI, zero API keys) — ships with 10 presets including *Group by Domain*, *Close All Groups*, *Ungroup All*, *Focus Mode*, *Clean Duplicates*, and *End of Day*. Always previews every step with automatic undo snapshots before closing tabs.
- **Unified, Typo-Tolerant Search:** Search open tabs, bookmarks, browsing history (beyond 30 days), and recently closed tabs in one ranked list — even with typos like `githbu`.
- **Local Frecency Ranking:** Learns which pages you pick most often for a query, stored strictly on your device.
- **Quick Actions (`Tab`):** Copy URL, copy Markdown link, open in incognito, pin/unpin, mute/unmute, close tab, bookmark, or remove from history.
- **Tab Hygiene:** `/dupes` finds and closes duplicate tabs across windows; `/audible` manages noisy tabs; `/groups` toggles tab groups.
- **Workspaces:** Save and restore tab windows locally with `/save <name>` and `/restore <name>`.
- **Safe Calculator & Converters (`=`):** Math parser (no `eval`), unit & duration conversions (`= 24px to rem`, `= 2h 30m in min`), Unix timestamps (`= now`), and hex/rgb color swatches (`= #0a84ff`).
- **Custom Bangs:** Jump straight to searches (`gh react`, `mdn grid`, `yt lo-fi`) and add your own in Settings.
- **10 Built-in Themes + Custom JSON:** Liquid Glass (auto light/dark), Retro, Catppuccin, Dracula, Alien Blood, Nord, Gruvbox, Tokyo Night, Solarized, Rosé Pine, plus safe custom theme JSON.
- **Opt-In Local Page Recall:** Enable optional on-device IndexedDB full-text search in Settings to recall pages by content — nothing ever leaves your browser.

**Privacy First**
Everything stays on your device. No servers, no analytics, no tracking.

## Permission Justifications (for Chrome Web Store review form)
- `activeTab`: Needed to inject the Spotlight overlay into the current tab strictly when the user presses the hotkey or clicks the extension icon.
- `scripting`: Used to mount/toggle the closed Shadow DOM glass backdrop for the overlay, and (only if the user opts into Local Page Recall) extract visible text locally into IndexedDB.
- `storage`: Stores user preferences (theme, bangs, exclusions) in `storage.sync` and local workspaces/frecency in `storage.local`.
- `history`: Lets the user search and optionally remove browsing history entries.
- `tabs`: Lets the user search, switch to, pin, mute, close, group, ungroup, and deduplicate open tabs, and save/restore workspaces.
- `tabGroups`: Lets the user search, name, color, collapse, and expand tab groups via `/groups`, `/actions`, and `/run`.
- `sessions`: Lets the user list and restore recently closed tabs and windows via `/closed`.
- `bookmarks`: Lets the user search and create bookmarks from the palette.
- `favicon`: Displays locally cached site favicons without making external network requests.
- `optional_host_permissions` (`http://*/*`, `https://*/*`): Requested **only** if the user explicitly enables Local Page Recall in Settings; revoked when disabled.

## Screenshot Plan (1280×800 PNGs before submission)
1. **Hero:** Real floating Liquid Glass overlay open over a bright article/docs site showing unified blended results with badges.
2. **Quick Actions:** `Tab` actions menu open on a selected tab (Copy Markdown, Pin, Mute, Close).
3. **Calculator & Converters:** `= 24px to rem` and `= #0a84ff` color swatch preview.
4. **Themes Showcase:** Split grid showing Glass (Light/Dark), Catppuccin, Dracula, Gruvbox, and Retro.
5. **Settings & Privacy:** Options page highlighting Custom Bangs, Workspaces, and opt-in Local Page Recall.

## Pre-Submission Checklist
- [ ] Run `npm run verify` and confirm clean pass.
- [ ] Upload `dist/flashback-chrome-v2.0.0.zip` to Chrome Web Store Developer Dashboard.
- [ ] Upload `dist/flashback-firefox-v2.0.0.xpi` to addons.mozilla.org.
- [ ] Host `docs/privacy-policy.html` (e.g. GitHub Pages) and paste URL in store listing.
- [ ] Capture the 5 screenshots and optional 15s demo GIF/video in a real browser.
