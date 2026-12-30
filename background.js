// Background service worker (Chrome MV3) / background script (Firefox MV3).
// Implements on-demand hybrid injection (activeTab + scripting, zero <all_urls>)
// with seamless popup fallback on restricted browser pages.

import { getApi, callApi } from './js/browser.js';
import { loadSettings } from './js/storage.js';
import { indexRecallPage, hasRecallHostPermission } from './js/recall.js';
import { isRestrictedUrl, generateNonce } from './js/utils.js';

const api = getApi();

// Self-contained function serialized into the active tab by scripting.executeScript.
// Uses a closed Shadow DOM for the real Liquid Glass backdrop blur and loads the
// palette UI inside an isolated extension-origin iframe so host pages can never
// read history, tabs, bookmarks, or keystrokes.
function injectOrToggleOverlay(iframeUrl, nonce, useGlassBackdrop, isGlass) {
    const HOST_ID = 'flashback-overlay-host';
    const existing = document.getElementById(HOST_ID);
    const isLightScheme = Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches);

    if (existing) {
        if (typeof existing.__flashbackCleanup === 'function') {
            existing.__flashbackCleanup();
        } else {
            existing.remove();
        }
        return { action: 'closed' };
    }

    const previousFocus = document.activeElement;
    const host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText = [
        'all: initial',
        'position: fixed',
        'inset: 0',
        'z-index: 2147483647',
        'pointer-events: auto',
    ].join(';');

    const shadow = host.attachShadow({ mode: 'closed' });

    const style = document.createElement('style');
    style.textContent = `
        :host { all: initial; }
        .veil {
            position: fixed;
            inset: 0;
            background: rgba(0, 0, 0, ${isLightScheme ? '0.08' : '0.18'});
            display: flex;
            justify-content: center;
            align-items: flex-start;
            padding-top: 13vh;
            box-sizing: border-box;
            animation: fb-fade 0.14s ease-out;
        }
        .stage {
            position: relative;
            width: 680px;
            max-width: calc(100vw - 32px);
            height: 460px;
            max-height: calc(100vh - 18vh);
            border-radius: ${isGlass ? '28px' : '18px'};
            overflow: hidden;
            ${useGlassBackdrop
                ? isGlass
                    ? `backdrop-filter: blur(26px) saturate(195%) brightness(${isLightScheme ? '1.12' : '1.08'}) contrast(1.06);
                       -webkit-backdrop-filter: blur(26px) saturate(195%) brightness(${isLightScheme ? '1.12' : '1.08'}) contrast(1.06);`
                    : `backdrop-filter: blur(36px) saturate(165%) brightness(1.04);
                       -webkit-backdrop-filter: blur(36px) saturate(165%) brightness(1.04);`
                : ''}
            box-shadow:
                ${isGlass
                    ? `0 0 0 0.5px rgba(255, 255, 255, ${isLightScheme ? '0.78' : '0.32'}),
                       0 34px 80px -16px rgba(0, 0, 0, ${isLightScheme ? '0.26' : '0.58'}),
                       0 14px 30px -10px rgba(0, 0, 0, ${isLightScheme ? '0.12' : '0.36'})`
                    : `0 30px 70px -12px rgba(0, 0, 0, 0.52),
                       0 12px 24px -8px rgba(0, 0, 0, 0.3)`};
            transition: height 0.12s ease-out;
        }
        /* Edge optical refraction layer mimicking curved Apple Liquid Glass bezel */
        ${isGlass ? `
        .stage::before {
            content: "";
            position: absolute;
            inset: 0;
            border-radius: inherit;
            pointer-events: none;
            z-index: 2;
            padding: 1.5px;
            background: linear-gradient(
                140deg,
                rgba(255, 255, 255, ${isLightScheme ? '0.96' : '0.68'}) 0%,
                rgba(195, 232, 255, ${isLightScheme ? '0.55' : '0.28'}) 18%,
                rgba(255, 255, 255, 0.04) 44%,
                rgba(255, 255, 255, 0.04) 60%,
                rgba(255, 210, 235, ${isLightScheme ? '0.45' : '0.20'}) 82%,
                rgba(255, 255, 255, ${isLightScheme ? '0.88' : '0.52'}) 100%
            );
            -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
            -webkit-mask-composite: xor;
            mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
            mask-composite: exclude;
        }
        ` : ''}
        iframe {
            position: relative;
            z-index: 1;
            width: 100%;
            height: 100%;
            border: 0;
            background: transparent;
            color-scheme: normal;
            display: block;
        }
        @keyframes fb-fade {
            from { opacity: 0; }
            to { opacity: 1; }
        }
        @media (prefers-reduced-motion: reduce) {
            .veil, .stage { animation: none; transition: none; }
        }
    `;

    const veil = document.createElement('div');
    veil.className = 'veil';

    const stage = document.createElement('div');
    stage.className = 'stage';

    const iframe = document.createElement('iframe');
    iframe.src = `${iframeUrl}?mode=overlay&nonce=${encodeURIComponent(nonce)}`;
    iframe.setAttribute('allow', 'clipboard-write');
    iframe.setAttribute('title', 'Flashback Search');

    stage.appendChild(iframe);
    veil.appendChild(stage);
    shadow.appendChild(style);
    shadow.appendChild(veil);

    let cleaned = false;
    function cleanup() {
        if (cleaned) return;
        cleaned = true;
        window.removeEventListener('message', onMessage);
        window.removeEventListener('keydown', onKeyDown, true);
        host.remove();
        if (previousFocus && typeof previousFocus.focus === 'function') {
            try { previousFocus.focus({ preventScroll: true }); } catch { /* ignore */ }
        }
    }

    function onMessage(event) {
        if (event.source !== iframe.contentWindow) return;
        const msg = event.data;
        if (!msg || msg.source !== 'flashback' || msg.nonce !== nonce) return;
        if (msg.type === 'close') {
            cleanup();
        } else if (msg.type === 'resize' && Number.isFinite(msg.height)) {
            const maxH = Math.max(200, Math.floor(window.innerHeight * 0.78));
            const nextH = Math.min(maxH, Math.max(88, Math.ceil(msg.height)));
            stage.style.height = `${nextH}px`;
        }
    }

    function onKeyDown(event) {
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            cleanup();
        }
    }

    veil.addEventListener('click', (event) => {
        if (event.target === veil) cleanup();
    });

    window.addEventListener('message', onMessage);
    window.addEventListener('keydown', onKeyDown, true);
    host.__flashbackCleanup = cleanup;

    document.documentElement.appendChild(host);
    iframe.addEventListener('load', () => {
        try { iframe.focus(); } catch { /* ignore */ }
    });
    return { action: 'opened' };
}

async function clearStuckPopup() {
    if (!api?.action?.setPopup) return;
    try {
        await callApi(api.action.setPopup.bind(api.action), { popup: '' });
    } catch { /* ignore */ }
}

async function openFallbackWindow() {
    await clearStuckPopup();
    if (!api?.windows?.create) return;

    const width = 700;
    const height = 500;
    let createOpts = {
        url: api.runtime.getURL('popup.html?mode=standalone'),
        type: 'popup',
        width,
        height,
        focused: true,
    };

    try {
        if (api.windows.getLastFocused) {
            const win = await callApi(api.windows.getLastFocused.bind(api.windows));
            if (win && Number.isFinite(win.left) && Number.isFinite(win.top) && Number.isFinite(win.width) && Number.isFinite(win.height)) {
                createOpts.left = Math.max(0, Math.round(win.left + (win.width - width) / 2));
                createOpts.top = Math.max(0, Math.round(win.top + Math.min(140, (win.height - height) / 3)));
            }
        }
    } catch { /* fall back to browser default window position */ }

    await callApi(api.windows.create.bind(api.windows), createOpts);
}

async function handleActionClick(tab) {
    await clearStuckPopup();
    const settings = await loadSettings();

    if (!settings.overlayEnabled || !tab?.id || isRestrictedUrl(tab.url) || !api?.scripting?.executeScript) {
        await openFallbackWindow();
        return;
    }

    try {
        const iframeUrl = api.runtime.getURL('popup.html');
        const nonce = generateNonce();
        const useGlassBackdrop = true; // Blur host page subtly behind glass and translucent dev themes
        const isGlass = settings.theme === 'glass';
        await callApi(api.scripting.executeScript.bind(api.scripting), {
            target: { tabId: tab.id },
            func: injectOrToggleOverlay,
            args: [iframeUrl, nonce, useGlassBackdrop, isGlass],
        });
    } catch (err) {
        console.warn('[Flashback] Overlay injection failed, opening centered window:', err);
        await openFallbackWindow();
    }
}

// Opt-in local full-text page recall indexer (runs ONLY if user enabled it AND granted optional host permission).
async function handleTabUpdated(tabId, changeInfo, tab) {
    if (changeInfo.status !== 'complete' || !tab?.url || isRestrictedUrl(tab.url)) return;
    try {
        const settings = await loadSettings();
        if (!settings.recallEnabled) return;
        const permitted = await hasRecallHostPermission();
        if (!permitted) return;

        const results = await callApi(api.scripting.executeScript.bind(api.scripting), {
            target: { tabId },
            func: () => ({
                title: document.title || '',
                text: document.body ? document.body.innerText || '' : '',
            }),
        });
        const payload = results?.[0]?.result;
        if (payload?.text) {
            await indexRecallPage(
                { url: tab.url, title: payload.title || tab.title, text: payload.text },
                settings.excludedDomains
            );
        }
    } catch {
        // Silently skip pages that refuse script injection
    }
}

// Always clear any previously persisted action popup so onClicked keeps firing
clearStuckPopup();

if (api?.runtime?.onStartup) {
    api.runtime.onStartup.addListener(() => {
        clearStuckPopup();
    });
}

if (api?.runtime?.onInstalled) {
    api.runtime.onInstalled.addListener(async (details) => {
        await clearStuckPopup();
        if (details.reason === 'install') {
            const settings = await loadSettings();
            if (!settings.onboarded && api.tabs?.create) {
                api.tabs.create({ url: api.runtime.getURL('onboarding.html') });
            }
        }
    });
}

if (api?.action?.onClicked) {
    api.action.onClicked.addListener((tab) => {
        handleActionClick(tab);
    });
}

if (api?.tabs?.onUpdated) {
    api.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
        handleTabUpdated(tabId, changeInfo, tab);
    });
}

if (api?.runtime?.onMessage) {
    api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        if (!msg || typeof msg !== 'object') return false;
        if (msg.type === 'flashback:openOptions') {
            if (api.runtime.openOptionsPage) api.runtime.openOptionsPage();
            else if (api.tabs?.create) api.tabs.create({ url: api.runtime.getURL('options.html') });
            sendResponse({ ok: true });
            return false;
        }
        return false;
    });
}
