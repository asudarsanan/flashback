// Settings & local storage abstraction backed by chrome.storage.sync/local
// with an in-memory fallback for Node tests and non-extension contexts.

import { getApi, callApi } from './browser.js';

export const DEFAULT_BANGS = [
    { prefix: 'g', name: 'Google Search', url: 'https://www.google.com/search?q=%s' },
    { prefix: 'gh', name: 'GitHub Search', url: 'https://github.com/search?q=%s' },
    { prefix: 'yt', name: 'YouTube Search', url: 'https://www.youtube.com/results?search_query=%s' },
    { prefix: 'mdn', name: 'MDN Web Docs', url: 'https://developer.mozilla.org/en-US/search?q=%s' },
    { prefix: 'so', name: 'Stack Overflow', url: 'https://stackoverflow.com/search?q=%s' },
    { prefix: 'w', name: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Special:Search?search=%s' },
];

export const DEFAULT_SETTINGS = {
    theme: 'glass',
    customTheme: null,
    sources: {
        tabs: true,
        bookmarks: true,
        history: true,
        closed: true,
        recall: false,
    },
    excludedDomains: [],
    bangs: DEFAULT_BANGS,
    keybindingMode: 'standard', // 'standard' | 'vim'
    maxResults: 20,
    historyDays: 365,
    onboarded: false,
    overlayEnabled: true,
    recallEnabled: false,
    workflows: null, // null -> use DEFAULT_WORKFLOWS from js/workflows.js
};

const memorySync = new Map();
const memoryLocal = new Map();

function getArea(areaName) {
    const api = getApi();
    if (api?.storage?.[areaName]) {
        return api.storage[areaName];
    }
    return null;
}

function getMemory(areaName) {
    return areaName === 'sync' ? memorySync : memoryLocal;
}

export async function storageGet(areaName, keys) {
    const area = getArea(areaName);
    if (area) {
        return (await callApi(area.get.bind(area), keys)) || {};
    }
    const mem = getMemory(areaName);
    const out = {};
    if (keys === null || keys === undefined) {
        for (const [k, v] of mem.entries()) out[k] = structuredClone(v);
        return out;
    }
    const keyList = Array.isArray(keys) ? keys : typeof keys === 'string' ? [keys] : Object.keys(keys);
    for (const k of keyList) {
        if (mem.has(k)) {
            out[k] = structuredClone(mem.get(k));
        } else if (keys && !Array.isArray(keys) && typeof keys === 'object' && k in keys) {
            out[k] = structuredClone(keys[k]);
        }
    }
    return out;
}

export async function storageSet(areaName, items) {
    const area = getArea(areaName);
    if (area) {
        await callApi(area.set.bind(area), items);
        return;
    }
    const mem = getMemory(areaName);
    for (const [k, v] of Object.entries(items)) {
        mem.set(k, structuredClone(v));
    }
}

export async function storageRemove(areaName, keys) {
    const area = getArea(areaName);
    if (area) {
        await callApi(area.remove.bind(area), keys);
        return;
    }
    const mem = getMemory(areaName);
    const list = Array.isArray(keys) ? keys : [keys];
    for (const k of list) mem.delete(k);
}

export function mergeSettings(raw = {}) {
    const sources = {
        ...DEFAULT_SETTINGS.sources,
        ...(raw.sources && typeof raw.sources === 'object' ? raw.sources : {}),
    };
    const excludedDomains = Array.isArray(raw.excludedDomains)
        ? [...new Set(raw.excludedDomains.map((d) => String(d).trim().toLowerCase()).filter(Boolean))]
        : [...DEFAULT_SETTINGS.excludedDomains];
    const bangs = Array.isArray(raw.bangs)
        ? raw.bangs.filter(
            (b) =>
                b &&
                typeof b.prefix === 'string' &&
                b.prefix.trim() &&
                typeof b.url === 'string' &&
                /^https?:\/\//.test(b.url.trim())
        ).map((b) => ({
            prefix: b.prefix.trim().toLowerCase(),
            name: String(b.name || b.prefix).trim(),
            url: b.url.trim(),
        }))
        : structuredClone(DEFAULT_SETTINGS.bangs);

    const maxResults = Number.isInteger(raw.maxResults)
        ? Math.min(50, Math.max(5, raw.maxResults))
        : DEFAULT_SETTINGS.maxResults;

    const historyDays = Number.isInteger(raw.historyDays)
        ? Math.min(3650, Math.max(1, raw.historyDays))
        : DEFAULT_SETTINGS.historyDays;

    const workflows = Array.isArray(raw.workflows) ? raw.workflows : null;

    let customTheme = null;
    if (raw.customTheme && typeof raw.customTheme === 'object' && raw.customTheme.variables && typeof raw.customTheme.variables === 'object') {
        const cleanVars = {};
        for (const [k, v] of Object.entries(raw.customTheme.variables)) {
            if (!k.startsWith('--') || typeof v !== 'string') continue;
            const trimmed = v.trim();
            if (!trimmed || /[;{}<>]/.test(trimmed) || /url\s*\(|expression\s*\(|@import/i.test(trimmed)) continue;
            cleanVars[k] = trimmed;
        }
        if (Object.keys(cleanVars).length > 0) {
            customTheme = {
                name: typeof raw.customTheme.name === 'string' && raw.customTheme.name.trim()
                    ? raw.customTheme.name.trim().slice(0, 40)
                    : 'Custom Theme',
                variables: cleanVars,
            };
        }
    }

    return {
        theme: typeof raw.theme === 'string' && raw.theme.trim() ? raw.theme.trim() : DEFAULT_SETTINGS.theme,
        customTheme,
        sources,
        excludedDomains,
        bangs,
        keybindingMode: raw.keybindingMode === 'vim' ? 'vim' : 'standard',
        maxResults,
        historyDays,
        onboarded: Boolean(raw.onboarded),
        overlayEnabled: raw.overlayEnabled !== false,
        recallEnabled: Boolean(raw.recallEnabled),
        workflows,
    };
}

export async function loadSettings() {
    const data = await storageGet('sync', ['settings']);
    let settings = data.settings;

    // One-time migration from legacy v1 localStorage theme
    if (!settings && typeof globalThis.localStorage !== 'undefined') {
        try {
            const legacyTheme = globalThis.localStorage.getItem('theme');
            if (legacyTheme) {
                settings = { ...DEFAULT_SETTINGS, theme: legacyTheme };
                await storageSet('sync', { settings: mergeSettings(settings) });
                globalThis.localStorage.removeItem('theme');
            }
        } catch {
            // Ignore storage access errors
        }
    }

    return mergeSettings(settings || {});
}

export async function saveSettings(partial) {
    const current = await loadSettings();
    const merged = mergeSettings({
        ...current,
        ...partial,
        sources: {
            ...current.sources,
            ...(partial.sources || {}),
        },
    });
    await storageSet('sync', { settings: merged });
    return merged;
}

export async function exportAllSettings() {
    const settings = await loadSettings();
    const localData = await storageGet('local', ['workspaces', 'frecency']);
    return {
        version: 2,
        exportedAt: new Date().toISOString(),
        settings,
        workspaces: localData.workspaces || [],
        frecency: localData.frecency || {},
    };
}

export async function importAllSettings(payload) {
    if (!payload || typeof payload !== 'object') {
        throw new Error('Invalid backup file');
    }
    const nextSettings = mergeSettings(payload.settings || payload);
    await storageSet('sync', { settings: nextSettings });
    const localUpdates = {};
    if (Array.isArray(payload.workspaces)) {
        localUpdates.workspaces = payload.workspaces;
    }
    if (payload.frecency && typeof payload.frecency === 'object') {
        localUpdates.frecency = payload.frecency;
    }
    if (Object.keys(localUpdates).length > 0) {
        await storageSet('local', localUpdates);
    }
    return nextSettings;
}

export function resetMemoryStorageForTests() {
    memorySync.clear();
    memoryLocal.clear();
}
