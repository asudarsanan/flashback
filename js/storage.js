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

export const ALLOWED_CSS_VARS = new Set([
    '--font-family',
    '--bg-overlay',
    '--container-radius',
    '--container-border',
    '--container-shadow',
    '--glass-sheen',
    '--glass-shine',
    '--glass-shine-opacity',
    '--glass-rim',
    '--focus-glow',
    '--input-color',
    '--input-placeholder',
    '--input-font-weight',
    '--input-text-shadow',
    '--input-caret',
    '--separator-color',
    '--scrollbar-width',
    '--scrollbar-track',
    '--scrollbar-thumb',
    '--scrollbar-thumb-radius',
    '--item-border-bottom',
    '--item-radius',
    '--item-inline-margin',
    '--item-hover-scale',
    '--item-hover-bg',
    '--item-hover-color',
    '--item-hover-shadow',
    '--title-color',
    '--title-weight',
    '--url-color',
    '--url-hover-color',
    '--tab-badge-color',
    '--tab-badge-bg',
    '--badge-bg',
    '--badge-color',
    '--badge-border',
    '--danger-color',
    '--footer-color',
    '--toast-bg',
    '--toast-color',
    '--item-text-shadow',
    '--scanline-display',
    '--no-results-color',
]);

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

    let customTheme = null;
    if (raw.customTheme && typeof raw.customTheme === 'object' && raw.customTheme.variables && typeof raw.customTheme.variables === 'object') {
        const cleanVars = {};
        for (const [k, v] of Object.entries(raw.customTheme.variables)) {
            if (!ALLOWED_CSS_VARS.has(k) || typeof v !== 'string') continue;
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
    };
}

const WORKFLOWS_STORAGE_KEY = 'workflows';

export async function loadSettings() {
    const [syncData, localData] = await Promise.all([
        storageGet('sync', ['settings']),
        storageGet('local', [WORKFLOWS_STORAGE_KEY]),
    ]);
    let settings = syncData.settings;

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

    // One-time migration of workflows from storage.sync (8KB limit) to storage.local
    let workflows = Array.isArray(localData[WORKFLOWS_STORAGE_KEY]) ? localData[WORKFLOWS_STORAGE_KEY] : null;
    if (!workflows && Array.isArray(settings?.workflows)) {
        workflows = settings.workflows;
        await storageSet('local', { [WORKFLOWS_STORAGE_KEY]: workflows });
        const cleanedSync = mergeSettings(settings);
        await storageSet('sync', { settings: cleanedSync });
    }

    return { ...mergeSettings(settings || {}), workflows };
}

export async function saveSettings(partial) {
    const current = await loadSettings();
    let nextWorkflows = current.workflows;
    if ('workflows' in partial) {
        nextWorkflows = Array.isArray(partial.workflows) ? partial.workflows : null;
        await storageSet('local', { [WORKFLOWS_STORAGE_KEY]: nextWorkflows });
    }

    const { workflows: _ignored, ...syncPartial } = partial || {};
    const merged = mergeSettings({
        ...current,
        ...syncPartial,
        sources: {
            ...current.sources,
            ...(syncPartial.sources || {}),
        },
    });
    await storageSet('sync', { settings: merged });
    return { ...merged, workflows: nextWorkflows };
}

export async function exportAllSettings() {
    const settings = await loadSettings();
    const localData = await storageGet('local', ['workspaces', 'frecency', WORKFLOWS_STORAGE_KEY]);
    const { workflows: _wf, ...syncSettings } = settings;
    return {
        version: 2,
        exportedAt: new Date().toISOString(),
        settings: syncSettings,
        workflows: Array.isArray(localData[WORKFLOWS_STORAGE_KEY]) ? localData[WORKFLOWS_STORAGE_KEY] : null,
        workspaces: Array.isArray(localData.workspaces) ? localData.workspaces : [],
        frecency: localData.frecency && typeof localData.frecency === 'object' ? localData.frecency : {},
    };
}

export async function importAllSettings(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new Error('Invalid backup file');
    }

    const hasFullSettings = Boolean(payload.settings && typeof payload.settings === 'object')
        || 'theme' in payload || 'bangs' in payload || 'sources' in payload;
    const localUpdates = {};

    if (Array.isArray(payload.workflows)) {
        localUpdates[WORKFLOWS_STORAGE_KEY] = payload.workflows;
    } else if (Array.isArray(payload.settings?.workflows)) {
        localUpdates[WORKFLOWS_STORAGE_KEY] = payload.settings.workflows;
    }

    if (Array.isArray(payload.workspaces)) {
        localUpdates.workspaces = payload.workspaces.filter(
            (w) => w && typeof w === 'object' && typeof w.name === 'string' && Array.isArray(w.tabs)
        );
    }

    if (payload.frecency && typeof payload.frecency === 'object' && !Array.isArray(payload.frecency)) {
        localUpdates.frecency = payload.frecency;
    }

    if (Object.keys(localUpdates).length > 0) {
        await storageSet('local', localUpdates);
    }

    if (hasFullSettings) {
        const nextSettings = mergeSettings(payload.settings || payload);
        await storageSet('sync', { settings: nextSettings });
    }

    return await loadSettings();
}

export function resetMemoryStorageForTests() {
    memorySync.clear();
    memoryLocal.clear();
}
