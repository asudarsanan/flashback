// Contextual Quick Actions menu (triggered with Tab or -> on a selected item).

import { getApi, callApi } from './browser.js';
import { invalidateHistoryCache } from './search.js';
import { isSafeNavigableUrl } from './utils.js';

async function copyText(text) {
    try {
        if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch { /* fall back below for restricted iframe contexts */ }
    try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;left:-9999px;opacity:0;';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
    } catch {
        return false;
    }
}

function wrapAction(fn, onToast, fallbackMsg = 'Action failed') {
    return async () => {
        try {
            await fn();
        } catch (err) {
            onToast?.(err?.message || fallbackMsg);
        }
    };
}

export function getActionsForItem(item, { onClose, onToast, onRefresh } = {}) {
    if (!item || item.isCommand || item.isCalc) return [];
    const api = getApi();
    const actions = [];

    if (item.isTab && item.id != null) {
        actions.push({
            id: 'switch-tab',
            title: 'Switch to Tab',
            hint: '↵',
            run: wrapAction(async () => {
                if (api?.windows?.update && item.windowId != null) await callApi(api.windows.update.bind(api.windows), item.windowId, { focused: true });
                if (api?.tabs?.update) await callApi(api.tabs.update.bind(api.tabs), item.id, { active: true });
                onClose?.();
            }, onToast, 'Tab may have been closed'),
        });
        actions.push({
            id: 'toggle-pin',
            title: item.pinned ? 'Unpin Tab' : 'Pin Tab',
            hint: 'P',
            shortcut: 'p',
            run: wrapAction(async () => {
                await callApi(api.tabs.update.bind(api.tabs), item.id, { pinned: !item.pinned });
                onToast?.(item.pinned ? 'Tab unpinned' : 'Tab pinned');
                onRefresh?.();
            }, onToast, 'Could not update tab'),
        });
        actions.push({
            id: 'toggle-mute',
            title: item.muted ? 'Unmute Tab' : 'Mute Tab',
            hint: 'M',
            shortcut: 'm',
            run: wrapAction(async () => {
                await callApi(api.tabs.update.bind(api.tabs), item.id, { muted: !item.muted });
                onToast?.(item.muted ? 'Tab unmuted' : 'Tab muted');
                onRefresh?.();
            }, onToast, 'Could not update tab'),
        });
        actions.push({
            id: 'close-tab',
            title: 'Close Tab',
            hint: 'W',
            shortcut: 'w',
            danger: true,
            run: wrapAction(async () => {
                await callApi(api.tabs.remove.bind(api.tabs), item.id);
                onToast?.('Tab closed');
                onRefresh?.();
            }, onToast, 'Tab may already be closed'),
        });
    }

    if (isSafeNavigableUrl(item.url)) {
        actions.push({
            id: 'open-new-tab',
            title: 'Open in New Tab',
            hint: '⌃↵',
            run: wrapAction(async () => {
                await callApi(api.tabs.create.bind(api.tabs), { url: item.url, active: true });
                onClose?.();
            }, onToast, 'Could not open tab'),
        });
        actions.push({
            id: 'open-incognito',
            title: 'Open in Private / Incognito Window',
            hint: 'I',
            shortcut: 'i',
            run: wrapAction(async () => {
                await callApi(api.windows.create.bind(api.windows), { url: item.url, incognito: true });
                onClose?.();
            }, onToast, 'Incognito window unavailable'),
        });
        actions.push({
            id: 'copy-url',
            title: 'Copy URL',
            hint: 'C',
            shortcut: 'c',
            run: async () => {
                const ok = await copyText(item.url);
                onToast?.(ok ? 'Copied URL' : 'Copy failed');
            },
        });
        actions.push({
            id: 'copy-md',
            title: 'Copy Markdown Link',
            hint: 'K',
            shortcut: 'k',
            run: async () => {
                const safeTitle = (item.title || item.url).replace(/[\[\]]/g, '');
                const ok = await copyText(`[${safeTitle}](${item.url})`);
                onToast?.(ok ? 'Copied Markdown link' : 'Copy failed');
            },
        });
        if (!item.isBookmark && api?.bookmarks?.create) {
            actions.push({
                id: 'bookmark',
                title: 'Add Bookmark',
                hint: 'B',
                shortcut: 'b',
                run: wrapAction(async () => {
                    await callApi(api.bookmarks.create.bind(api.bookmarks), {
                        title: item.title || item.url,
                        url: item.url,
                    });
                    invalidateHistoryCache();
                    onToast?.('Bookmarked page');
                }, onToast, 'Could not create bookmark'),
            });
        }
        if (item.isHistory && api?.history?.deleteUrl) {
            actions.push({
                id: 'delete-history',
                title: 'Remove from History',
                hint: '⌫',
                shortcut: 'backspace',
                danger: true,
                run: wrapAction(async () => {
                    await callApi(api.history.deleteUrl.bind(api.history), { url: item.url });
                    invalidateHistoryCache();
                    onToast?.('Removed from history');
                    onRefresh?.();
                }, onToast, 'Could not remove history item'),
            });
        }
    }

    return actions;
}
