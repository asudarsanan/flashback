// Contextual Quick Actions menu (triggered with Tab or -> on a selected item).

import { getApi, callApi } from './browser.js';
import { invalidateHistoryCache } from './search.js';
import { isSafeNavigableUrl } from './utils.js';

async function copyText(text) {
    if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
    }
    return false;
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
            run: async () => {
                if (api?.windows?.update) await callApi(api.windows.update.bind(api.windows), item.windowId, { focused: true });
                if (api?.tabs?.update) await callApi(api.tabs.update.bind(api.tabs), item.id, { active: true });
                onClose?.();
            },
        });
        actions.push({
            id: 'toggle-pin',
            title: item.pinned ? 'Unpin Tab' : 'Pin Tab',
            hint: 'P',
            shortcut: 'p',
            run: async () => {
                await callApi(api.tabs.update.bind(api.tabs), item.id, { pinned: !item.pinned });
                onToast?.(item.pinned ? 'Tab unpinned' : 'Tab pinned');
                onRefresh?.();
            },
        });
        actions.push({
            id: 'toggle-mute',
            title: item.muted ? 'Unmute Tab' : 'Mute Tab',
            hint: 'M',
            shortcut: 'm',
            run: async () => {
                await callApi(api.tabs.update.bind(api.tabs), item.id, { muted: !item.muted });
                onToast?.(item.muted ? 'Tab unmuted' : 'Tab muted');
                onRefresh?.();
            },
        });
        actions.push({
            id: 'close-tab',
            title: 'Close Tab',
            hint: 'W',
            shortcut: 'w',
            danger: true,
            run: async () => {
                await callApi(api.tabs.remove.bind(api.tabs), item.id);
                onToast?.('Tab closed');
                onRefresh?.();
            },
        });
    }

    if (isSafeNavigableUrl(item.url)) {
        actions.push({
            id: 'open-new-tab',
            title: 'Open in New Tab',
            hint: '⌃↵',
            run: async () => {
                await callApi(api.tabs.create.bind(api.tabs), { url: item.url, active: true });
                onClose?.();
            },
        });
        actions.push({
            id: 'open-incognito',
            title: 'Open in Private / Incognito Window',
            hint: 'I',
            shortcut: 'i',
            run: async () => {
                await callApi(api.windows.create.bind(api.windows), { url: item.url, incognito: true });
                onClose?.();
            },
        });
        actions.push({
            id: 'copy-url',
            title: 'Copy URL',
            hint: 'C',
            shortcut: 'c',
            run: async () => {
                await copyText(item.url);
                onToast?.('Copied URL');
            },
        });
        actions.push({
            id: 'copy-md',
            title: 'Copy Markdown Link',
            hint: 'K',
            shortcut: 'k',
            run: async () => {
                const safeTitle = (item.title || item.url).replace(/[\[\]]/g, '');
                await copyText(`[${safeTitle}](${item.url})`);
                onToast?.('Copied Markdown link');
            },
        });
        if (!item.isBookmark && api?.bookmarks?.create) {
            actions.push({
                id: 'bookmark',
                title: 'Add Bookmark',
                hint: 'B',
                shortcut: 'b',
                run: async () => {
                    await callApi(api.bookmarks.create.bind(api.bookmarks), {
                        title: item.title || item.url,
                        url: item.url,
                    });
                    onToast?.('Bookmarked page');
                },
            });
        }
        if (item.isHistory && api?.history?.deleteUrl) {
            actions.push({
                id: 'delete-history',
                title: 'Remove from History',
                hint: '⌫',
                shortcut: 'backspace',
                danger: true,
                run: async () => {
                    await callApi(api.history.deleteUrl.bind(api.history), { url: item.url });
                    invalidateHistoryCache();
                    onToast?.('Removed from history');
                    onRefresh?.();
                },
            });
        }
    }

    return actions;
}
