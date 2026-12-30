# Flashback Privacy Policy

**Effective date:** December 30, 2026 (Version 2.0.0)

**Short version:** Flashback does not collect, transmit, sell, or share any personal data. Everything runs locally inside your browser.

- **Local-only search:** Open tabs, history, bookmarks, and recently closed sessions are searched strictly on-device.
- **Custom Actions & Workflows:** User-defined tab macros (`/actions`, `/run`) execute deterministically and locally using browser tab APIs. Zero AI SDKs, zero cloud APIs, zero external API keys.
- **No `<all_urls>` required by default:** The floating Spotlight overlay uses on-demand `activeTab` + `scripting` and renders inside an isolated extension-origin iframe.
- **Opt-in Local Page Recall:** Disabled by default. Only when explicitly enabled in Settings does Flashback request optional host permissions to index visible page text locally in `IndexedDB`.
- **Storage:** Settings use browser `storage.sync`; workspaces and frecency ranking stay in `storage.local`.
- **Zero telemetry:** No analytics, no ads, no external backend.
- **Issues / Contact:** https://github.com/asudarsanan/flashback/issues
