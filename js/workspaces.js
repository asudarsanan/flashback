// Local tab/session workspaces stored on-device in storage.local.

import { getApi, callApi } from './browser.js';
import { storageGet, storageSet } from './storage.js';
import { isSafeNavigableUrl } from './utils.js';

const STORAGE_KEY = 'workspaces';

export async function listWorkspaces() {
    const data = await storageGet('local', [STORAGE_KEY]);
    const list = Array.isArray(data[STORAGE_KEY]) ? data[STORAGE_KEY] : [];
    return [...list].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export function normalizeWorkspaceName(raw) {
    return (raw || '').trim().replace(/\s+/g, ' ').slice(0, 60);
}

export async function saveWorkspace(rawName, tabsInput = null) {
    const name = normalizeWorkspaceName(rawName);
    if (!name) throw new Error('Workspace name is required');

    let tabs = tabsInput;
    if (!tabs) {
        const api = getApi();
        if (!api?.tabs?.query) throw new Error('Tabs API unavailable');
        tabs = await callApi(api.tabs.query.bind(api.tabs), { currentWindow: true });
    }

    const entries = (tabs || [])
        .filter((t) => isSafeNavigableUrl(t.url))
        .map((t) => ({
            title: t.title || t.url,
            url: t.url,
            pinned: Boolean(t.pinned),
        }));

    if (entries.length === 0) {
        throw new Error('No savable web tabs in the current window');
    }

    const workspaces = await listWorkspaces();
    const now = Date.now();
    const existingIdx = workspaces.findIndex((w) => w.name.toLowerCase() === name.toLowerCase());
    const workspace = {
        id: existingIdx >= 0 ? workspaces[existingIdx].id : `ws-${now.toString(36)}`,
        name,
        tabs: entries,
        createdAt: existingIdx >= 0 ? workspaces[existingIdx].createdAt : now,
        updatedAt: now,
    };

    if (existingIdx >= 0) {
        workspaces[existingIdx] = workspace;
    } else {
        workspaces.unshift(workspace);
    }

    await storageSet('local', { [STORAGE_KEY]: workspaces });
    return workspace;
}

export async function deleteWorkspace(idOrName) {
    const key = (idOrName || '').trim().toLowerCase();
    const workspaces = await listWorkspaces();
    const next = workspaces.filter((w) => w.id.toLowerCase() !== key && w.name.toLowerCase() !== key);
    if (next.length === workspaces.length) return false;
    await storageSet('local', { [STORAGE_KEY]: next });
    return true;
}

export async function findWorkspace(query) {
    const q = (query || '').trim().toLowerCase();
    const workspaces = await listWorkspaces();
    if (!q) return workspaces;
    return workspaces.filter((w) => w.name.toLowerCase().includes(q));
}

export async function restoreWorkspace(idOrName, { newWindow = false } = {}) {
    const key = (idOrName || '').trim().toLowerCase();
    const workspaces = await listWorkspaces();
    const ws = workspaces.find((w) => w.id.toLowerCase() === key || w.name.toLowerCase() === key);
    if (!ws) throw new Error('Workspace not found');

    const api = getApi();
    if (!api?.tabs?.create) throw new Error('Tabs API unavailable');

    const validTabs = (ws.tabs || []).filter((t) => isSafeNavigableUrl(t.url));
    if (validTabs.length === 0) return { workspace: ws, opened: 0 };

    if (newWindow && api.windows?.create) {
        await callApi(api.windows.create.bind(api.windows), {
            url: validTabs.map((t) => t.url),
            focused: true,
        });
        return { workspace: ws, opened: validTabs.length };
    }

    for (const tab of validTabs) {
        await callApi(api.tabs.create.bind(api.tabs), {
            url: tab.url,
            pinned: Boolean(tab.pinned),
            active: false,
        });
    }
    return { workspace: ws, opened: validTabs.length };
}
