import { getApi, callApi, getShortcutsPageUrl } from './js/browser.js';
import { debounce, parseDomainFilter, normalizeUrl, isSafeNavigableUrl } from './js/utils.js';
import { loadSettings } from './js/storage.js';
import { applyTheme, setTheme, getAvailableThemes, THEME_LABELS, THEME_SWATCHES } from './js/theme.js';
import { recordSelection } from './js/frecency.js';
import { matchBang, listBangResults } from './js/bangs.js';
import {
    searchUnified,
    searchHistory,
    searchTabs,
    searchRecentlyClosed,
    searchBookmarks,
    findDuplicateTabs,
    searchAudibleTabs,
    searchTabGroups,
    invalidateHistoryCache,
    warmSearchCaches,
} from './js/search.js';
import { listWorkspaces, saveWorkspace, restoreWorkspace, deleteWorkspace, findWorkspace } from './js/workspaces.js';
import { searchRecallPages } from './js/recall.js';
import {
    getEffectiveWorkflows,
    findWorkflows,
    matchWorkflowsForUnifiedSearch,
    planWorkflow,
    describeAction,
    executeWorkflowPlan,
    formatWorkflowMeta,
} from './js/workflows.js';
import { handleCalculator, getHelpCommands, autocompleteCommand } from './js/commands.js';
import { getActionsForItem, copyText } from './js/actions.js';
import { renderResults, updateSelectionDOM, showToast } from './js/ui.js';

const api = getApi();
const params = new URLSearchParams(window.location.search);
const VIEW_MODE = params.get('mode') || 'popup'; // 'overlay' | 'popup' | 'standalone'
const OVERLAY_NONCE = params.get('nonce') || '';
const PARENT_ORIGIN = (() => {
    const raw = params.get('po') || '';
    if (raw && /^https?:\/\//i.test(raw)) return raw;
    try {
        if (document.referrer) return new URL(document.referrer).origin;
    } catch { /* ignore */ }
    return '*';
})();

const searchInput = document.getElementById('flashback-input');
const resultsList = document.getElementById('flashback-results');
const modePill = document.getElementById('flashback-mode-pill');
const countEl = document.getElementById('flashback-result-count');
const toastEl = document.getElementById('flashback-toast');
const containerEl = document.getElementById('flashback-container');

let settings = null;
let currentResults = [];
let selectedIndex = -1;
let requestId = 0;
let lastQuery = '';
let clearConfirmArmed = false;

// Quick actions sub-menu state
let actionsMode = false;
let actionTargetItem = null;
let savedQueryBeforeActions = '';

// Live theme preview state
let previewingTheme = false;
let committedTheme = 'glass';
let overlayInitialized = false;
let isActivating = false;

function notifyOverlay(type, payload = {}) {
    if (VIEW_MODE === 'overlay' && window.parent && window.parent !== window) {
        window.parent.postMessage({ source: 'flashback', nonce: OVERLAY_NONCE, type, ...payload }, PARENT_ORIGIN);
    }
}

function closePalette() {
    if (previewingTheme && settings) {
        applyTheme(document.documentElement, committedTheme, settings.customTheme);
        previewingTheme = false;
    }
    if (VIEW_MODE === 'overlay') {
        notifyOverlay('close');
    } else {
        window.close();
    }
}

function measurePaletteHeight() {
    if (!containerEl) return 0;
    // offsetHeight is immune to CSS transform: scale(...) mid-animation
    return Math.ceil(containerEl.offsetHeight);
}

function syncOverlayHeight() {
    if (VIEW_MODE !== 'overlay' || !overlayInitialized || !containerEl) return;
    const height = measurePaletteHeight();
    if (height > 0) notifyOverlay('resize', { height });
}

function setModePill(label) {
    if (modePill) modePill.textContent = label || '';
}

function showResults(results, { mode = 'results' } = {}) {
    currentResults = results || [];
    renderResults(currentResults, resultsList, activateResult, updateSelection, { mode });
    selectedIndex = currentResults.length > 0 ? 0 : -1;
    updateSelectionDOM(selectedIndex, resultsList, searchInput);
    if (countEl) {
        countEl.textContent = currentResults.length > 0 ? `${currentResults.length}` : '';
    }
    // Live preview first theme item if browsing /theme
    if (mode === 'results' && currentResults[0]?.previewTheme) {
        previewTheme(currentResults[0].previewTheme);
    }
    requestAnimationFrame(syncOverlayHeight);
}

function previewTheme(themeName) {
    if (!settings) return;
    previewingTheme = true;
    applyTheme(document.documentElement, themeName, settings.customTheme);
}

function revertThemePreview() {
    if (previewingTheme && settings) {
        applyTheme(document.documentElement, committedTheme, settings.customTheme);
        previewingTheme = false;
    }
}

function updateSelection(index) {
    selectedIndex = index;
    updateSelectionDOM(selectedIndex, resultsList, searchInput);
    const item = currentResults[index];
    if (!actionsMode && item?.previewTheme) {
        previewTheme(item.previewTheme);
    }
}

function setInputAndRun(text) {
    searchInput.value = text;
    searchInput.focus();
    debouncedSearch.cancel();
    performSearch(text);
}

async function performSearch(query) {
    const myRequestId = ++requestId;
    const rawQuery = (query || '').trim();
    lastQuery = rawQuery;

    if (actionsMode) {
        exitActionsMode({ restoreInput: false });
    }

    if (rawQuery.toLowerCase() !== '/clear') {
        clearConfirmArmed = false;
    }

    if (!/^\/theme(?:\s|$)/i.test(rawQuery)) {
        revertThemePreview();
    }

    // 0. Help / command palette filter
    if (rawQuery === '/' || rawQuery.toLowerCase() === '/help') {
        setModePill('Commands');
        showResults(getHelpCommands(rawQuery));
        return;
    }

    // 1. Calculator / Converter Mode
    if (rawQuery.startsWith('=')) {
        setModePill('Calc');
        const calcItem = handleCalculator(rawQuery.slice(1));
        showResults([
            {
                ...calcItem,
                action: async () => {
                    if (calcItem.ok && calcItem.copyValue) {
                        const copied = await copyText(calcItem.copyValue);
                        showToast(toastEl, copied ? `Copied ${calcItem.copyValue}` : 'Copy failed — select and press Ctrl+C');
                        if (copied) setTimeout(closePalette, 350);
                    }
                },
            },
        ]);
        return;
    }

    // 2. Clear History (two-step inline confirmation)
    if (rawQuery.toLowerCase() === '/clear') {
        setModePill('Danger');
        if (!clearConfirmArmed) {
            clearConfirmArmed = true;
            showResults([
                {
                    title: 'Clear All Browser History?',
                    url: 'Cannot be undone. Does not clear Flashback settings. Press Enter again to confirm.',
                    source: 'command',
                    isCommand: true,
                    danger: true,
                    action: () => performSearch('/clear'),
                },
            ]);
        } else {
            showResults([{ title: 'Clearing history…', url: 'Please wait', source: 'command', isCommand: true }]);
            if (api?.history?.deleteAll) {
                await callApi(api.history.deleteAll.bind(api.history));
            }
            invalidateHistoryCache();
            clearConfirmArmed = false;
            showToast(toastEl, 'Browser history cleared');
            setInputAndRun('');
        }
        return;
    }

    // 3. Explicit source filters
    if (/^\/tabs(?:\s|$)/i.test(rawQuery)) {
        setModePill('Tabs');
        const results = await searchTabs(rawQuery.slice(5).trim(), settings);
        if (myRequestId === requestId) showResults(results);
        return;
    }

    if (/^\/closed(?:\s|$)/i.test(rawQuery)) {
        setModePill('Closed');
        const results = await searchRecentlyClosed(rawQuery.slice(7).trim(), settings);
        if (myRequestId === requestId) showResults(results);
        return;
    }

    if (/^\/bookmarks(?:\s|$)/i.test(rawQuery)) {
        setModePill('Bookmarks');
        const results = await searchBookmarks(rawQuery.slice(10).trim(), settings);
        if (myRequestId === requestId) showResults(results);
        return;
    }

    if (/^\/history(?:\s|$)/i.test(rawQuery)) {
        setModePill('History');
        const { filterDomain, textQuery } = parseDomainFilter(rawQuery.slice(8).trim());
        const results = await searchHistory(textQuery, filterDomain, settings);
        if (myRequestId === requestId) showResults(results);
        return;
    }

    // 4. Tab Hygiene commands
    if (/^\/dupes(?:\s|$)/i.test(rawQuery)) {
        setModePill('Duplicates');
        const dupes = await findDuplicateTabs();
        if (myRequestId !== requestId) return;
        if (dupes.length === 0) {
            showResults([{ title: 'No duplicate tabs found', url: 'Everything is clean', source: 'command', isCommand: true }]);
            return;
        }
        const totalExtras = dupes.reduce((sum, d) => sum + d.extras.length, 0);
        const items = [
            {
                title: `Close all ${totalExtras} duplicate tab${totalExtras === 1 ? '' : 's'}`,
                url: `Across ${dupes.length} URL${dupes.length === 1 ? '' : 's'} (keeps active/pinned copies)`,
                source: 'command',
                isCommand: true,
                danger: true,
                action: async () => {
                    const ids = dupes.flatMap((d) => d.extras.map((t) => t.id)).filter((id) => id != null);
                    if (ids.length > 0 && api?.tabs?.remove) {
                        await callApi(api.tabs.remove.bind(api.tabs), ids);
                    }
                    showToast(toastEl, `Closed ${ids.length} duplicate tabs`);
                    performSearch('/dupes');
                },
            },
            ...dupes.map((d) => ({
                title: `${d.keep.title || d.normalizedUrl} (${d.all.length}×)`,
                url: `Close ${d.extras.length} duplicate${d.extras.length === 1 ? '' : 's'}`,
                source: 'command',
                isCommand: true,
                action: async () => {
                    const ids = d.extras.map((t) => t.id).filter((id) => id != null);
                    if (ids.length > 0 && api?.tabs?.remove) {
                        await callApi(api.tabs.remove.bind(api.tabs), ids);
                    }
                    showToast(toastEl, `Closed ${ids.length} duplicate${ids.length === 1 ? '' : 's'}`);
                    performSearch('/dupes');
                },
            })),
        ];
        showResults(items);
        return;
    }

    if (/^\/audible(?:\s|$)/i.test(rawQuery)) {
        setModePill('Audio');
        const results = await searchAudibleTabs();
        if (myRequestId === requestId) {
            if (results.length === 0) {
                showResults([{ title: 'No audible or muted tabs', url: 'Quiet right now', source: 'command', isCommand: true }]);
            } else {
                showResults(results);
            }
        }
        return;
    }

    if (/^\/groups(?:\s|$)/i.test(rawQuery)) {
        setModePill('Groups');
        const groups = await searchTabGroups(rawQuery.slice(7).trim());
        if (myRequestId !== requestId) return;
        if (groups.length === 0) {
            showResults([{ title: 'No tab groups found', url: 'Create a group in your browser to manage it here', source: 'command', isCommand: true }]);
            return;
        }
        showResults(
            groups.map((g) => ({
                ...g,
                action: async () => {
                    if (api?.tabGroups?.update) {
                        await callApi(api.tabGroups.update.bind(api.tabGroups), g.groupId, { collapsed: !g.collapsed });
                        showToast(toastEl, g.collapsed ? 'Group expanded' : 'Group collapsed');
                        performSearch(rawQuery);
                    }
                },
            }))
        );
        return;
    }

    // 4.5 User-Definable Tab Actions / Workflows (/actions & /run <name>)
    if (/^\/actions(?:\s|$)/i.test(rawQuery)) {
        setModePill('Actions');
        const filter = rawQuery.slice(8).trim();
        const workflows = getEffectiveWorkflows(settings);
        const matches = findWorkflows(workflows, filter);
        if (matches.length === 0) {
            showResults([
                { title: 'No matching custom actions', url: 'Create or edit actions in Settings', source: 'command', isCommand: true, action: openSettingsPage },
            ]);
            return;
        }
        const items = matches.map((wf) => ({
            title: wf.name,
            url: `${formatWorkflowMeta(wf)}${wf.description ? ` · ${wf.description}` : ''}`,
            source: 'action',
            isCommand: true,
            action: () => runOrPreviewWorkflow(wf),
        }));
        items.push({
            title: 'Create or edit custom actions…',
            url: 'Open Settings → Custom Actions Builder',
            source: 'command',
            isCommand: true,
            action: openSettingsPage,
        });
        showResults(items);
        return;
    }

    if (/^\/run(?:\s|$)/i.test(rawQuery)) {
        setModePill('Run');
        const q = rawQuery.slice(4).trim();
        const workflows = getEffectiveWorkflows(settings);
        const matches = findWorkflows(workflows, q);
        if (!q) {
            showResults(matches.map((wf) => ({
                title: wf.name,
                url: `${formatWorkflowMeta(wf)}${wf.description ? ` · ${wf.description}` : ''}`,
                source: 'action',
                isCommand: true,
                action: () => runOrPreviewWorkflow(wf),
            })));
            return;
        }
        const exact = matches.find((w) => (w.trigger || '').toLowerCase() === q.toLowerCase())
            || matches.find((w) => (w.name || '').toLowerCase() === q.toLowerCase());
        if (exact) {
            await renderWorkflowPreview(exact, myRequestId);
            return;
        }
        if (matches.length === 0) {
            showResults([
                { title: `No action matching "${q}"`, url: 'Type /actions to browse or open Settings to create one', source: 'command', isCommand: true, action: openSettingsPage },
            ]);
            return;
        }
        showResults(matches.map((wf) => ({
            title: wf.name,
            url: `${formatWorkflowMeta(wf)}${wf.description ? ` · ${wf.description}` : ''}`,
            source: 'action',
            isCommand: true,
            action: () => runOrPreviewWorkflow(wf),
        })));
        return;
    }

    // 5. Workspaces
    if (/^\/save(?:\s|$)/i.test(rawQuery)) {
        setModePill('Workspace');
        const name = rawQuery.slice(5).trim();
        if (!name) {
            showResults([{ title: 'Save current window as workspace', url: 'Type /save <name> (e.g. /save work)', source: 'command', isCommand: true }]);
            return;
        }
        showResults([
            {
                title: `Save workspace "${name}"`,
                url: 'Snapshots all web tabs in the current window locally',
                source: 'workspace',
                isWorkspace: true,
                action: async () => {
                    try {
                        const ws = await saveWorkspace(name);
                        showToast(toastEl, `Saved "${ws.name}" (${ws.tabs.length} tabs)`);
                        setInputAndRun('/workspaces');
                    } catch (err) {
                        showToast(toastEl, err.message || 'Could not save workspace');
                    }
                },
            },
        ]);
        return;
    }

    if (/^\/(?:restore|workspaces)(?:\s|$)/i.test(rawQuery)) {
        setModePill('Workspaces');
        const isRestore = /^\/restore(?:\s|$)/i.test(rawQuery);
        const q = isRestore ? rawQuery.slice(8).trim() : rawQuery.slice(11).trim();
        const list = q ? await findWorkspace(q) : await listWorkspaces();
        if (myRequestId !== requestId) return;
        if (list.length === 0) {
            showResults([{ title: 'No saved workspaces', url: 'Save one with /save <name>', source: 'command', isCommand: true }]);
            return;
        }
        const items = [];
        for (const ws of list) {
            items.push({
                title: ws.name,
                url: `${ws.tabs.length} tab${ws.tabs.length === 1 ? '' : 's'} — Enter to open, Ctrl+Enter for new window`,
                source: 'workspace',
                isWorkspace: true,
                workspaceId: ws.id,
                action: async ({ newWindow = false } = {}) => {
                    const res = await restoreWorkspace(ws.id, { newWindow });
                    showToast(toastEl, `Opened ${res.opened} tabs from "${ws.name}"`);
                    setTimeout(closePalette, 250);
                },
            });
            if (!isRestore) {
                items.push({
                    title: `Delete "${ws.name}"`,
                    url: 'Remove saved workspace',
                    source: 'command',
                    isCommand: true,
                    danger: true,
                    action: async () => {
                        await deleteWorkspace(ws.id);
                        showToast(toastEl, `Deleted "${ws.name}"`);
                        performSearch('/workspaces');
                    },
                });
            }
        }
        showResults(items);
        return;
    }

    // 6. Bangs list
    if (/^\/bangs(?:\s|$)/i.test(rawQuery)) {
        setModePill('Bangs');
        showResults(listBangResults(rawQuery.slice(6).trim(), settings.bangs));
        return;
    }

    // 7. Opt-in Recall search
    if (/^\/recall(?:\s|$)/i.test(rawQuery)) {
        setModePill('Recall');
        if (!settings.recallEnabled) {
            showResults([
                {
                    title: 'Enable Local Page Recall in Settings',
                    url: 'Opt-in IndexedDB full-text search across pages you visit (zero cloud)',
                    source: 'command',
                    isCommand: true,
                    action: openSettingsPage,
                },
            ]);
            return;
        }
        const rq = rawQuery.slice(7).trim();
        if (!rq) {
            showResults([{ title: 'Search inside visited pages', url: 'Type /recall <keywords>', source: 'command', isCommand: true }]);
            return;
        }
        const results = await searchRecallPages(rq, 20);
        if (myRequestId === requestId) showResults(results);
        return;
    }

    // 8. Theme switcher with live preview
    if (/^\/theme(?:\s|$)/i.test(rawQuery)) {
        setModePill('Theme');
        const filter = rawQuery.slice(6).trim().toLowerCase();
        const available = getAvailableThemes(settings.customTheme);
        const matches = available.filter(
            (t) => !filter || t.includes(filter) || (THEME_LABELS[t] || t).toLowerCase().includes(filter)
        );
        const items = matches.map((t) => ({
            title: `Theme: ${t === 'custom' && settings.customTheme?.name ? settings.customTheme.name : (THEME_LABELS[t] || t)}`,
            url: t === committedTheme ? 'Current theme' : 'Arrow keys to preview · Enter to save',
            source: 'command',
            isCommand: true,
            previewTheme: t,
            swatchColor: THEME_SWATCHES[t] || '#0a84ff',
            action: async () => {
                committedTheme = await setTheme(t, document.documentElement);
                settings.theme = committedTheme;
                previewingTheme = false;
                showToast(toastEl, `Theme set to ${THEME_LABELS[committedTheme] || committedTheme}`);
                setInputAndRun('');
            },
        }));
        showResults(items);
        return;
    }

    // 9. Settings & Shortcut commands
    if (/^\/settings(?:\s|$)/i.test(rawQuery)) {
        setModePill('Settings');
        showResults([
            {
                title: 'Open Flashback Settings',
                url: 'Configure themes, sources, bangs, excluded domains, and opt-in Page Recall',
                source: 'command',
                isCommand: true,
                action: openSettingsPage,
            },
        ]);
        return;
    }

    if (/^\/shortcut(?:\s|$)/i.test(rawQuery)) {
        setModePill('Shortcut');
        showResults([
            {
                title: 'Change Flashback Shortcut',
                url: "Opens your browser's extension shortcuts page",
                source: 'command',
                isCommand: true,
                action: () => {
                    if (api?.tabs?.create) api.tabs.create({ url: getShortcutsPageUrl() });
                    closePalette();
                },
            },
        ]);
        return;
    }

    // 10. Partial "/" command filter
    if (rawQuery.startsWith('/')) {
        setModePill('Commands');
        showResults(getHelpCommands(rawQuery));
        return;
    }

    // 11. Bang match + Custom Workflow match + Unified Blended Search
    const { filterDomain, textQuery } = parseDomainFilter(rawQuery);
    setModePill(filterDomain ? `site:${filterDomain}` : '');

    const results = await searchUnified(textQuery, filterDomain, settings);
    if (myRequestId !== requestId) return;

    const matchedWorkflows = matchWorkflowsForUnifiedSearch(getEffectiveWorkflows(settings), rawQuery);
    for (let i = matchedWorkflows.length - 1; i >= 0; i--) {
        const wf = matchedWorkflows[i];
        results.unshift({
            title: wf.name,
            url: `${formatWorkflowMeta(wf)}${wf.description ? ` · ${wf.description}` : ''}`,
            source: 'action',
            isCommand: true,
            action: () => runOrPreviewWorkflow(wf),
        });
    }

    const bangMatch = matchBang(rawQuery, settings.bangs);
    if (bangMatch) {
        results.unshift(bangMatch);
    }

    showResults(results);
}

async function fetchLiveTabsAndGroups() {
    const rawTabs = api?.tabs?.query ? await callApi(api.tabs.query.bind(api.tabs), {}) : [];
    const extPrefix = api?.runtime?.getURL ? api.runtime.getURL('') : '';
    const liveTabs = (rawTabs || []).filter((t) => !extPrefix || !String(t.url || '').startsWith(extPrefix));

    if (api?.tabs?.query && liveTabs.length > 0) {
        try {
            const winTabs = await callApi(api.tabs.query.bind(api.tabs), { currentWindow: true });
            const currentWinIds = new Set(
                (winTabs || [])
                    .filter((t) => !extPrefix || !String(t.url || '').startsWith(extPrefix))
                    .map((t) => t.id)
            );
            for (const t of liveTabs) {
                if (currentWinIds.has(t.id)) t._currentWindow = true;
            }
        } catch {
            // Ignore if currentWindow query isn't supported
        }
    }

    let liveGroups = [];
    if (api?.tabGroups?.query) {
        try {
            liveGroups = (await callApi(api.tabGroups.query.bind(api.tabGroups), {})) || [];
        } catch {
            liveGroups = [];
        }
    }

    return { liveTabs, liveGroups };
}

async function runOrPreviewWorkflow(workflow) {
    if (!workflow) return;
    if (workflow.confirm === 'instant') {
        const { liveTabs, liveGroups } = await fetchLiveTabsAndGroups();
        const plan = planWorkflow(workflow, liveTabs, liveGroups);
        if (plan.actions.length === 0) {
            showToast(toastEl, `${workflow.name}: nothing to change`);
            return;
        }
        try {
            const outcome = await executeWorkflowPlan(plan.actions, liveTabs, workflow.name);
            const undoNote = outcome.undoWorkspace ? ` · Undo via /restore ${outcome.undoWorkspace.name}` : '';
            showToast(toastEl, `${outcome.summary}${undoNote}`, 2800);
            setInputAndRun('/tabs');
        } catch (err) {
            showToast(toastEl, err?.message || 'Action failed');
        }
        return;
    }
    searchInput.value = `/run ${workflow.trigger || workflow.name}`;
    lastQuery = searchInput.value;
    await renderWorkflowPreview(workflow, ++requestId);
}

async function renderWorkflowPreview(workflow, myRequestId) {
    setModePill('Preview');
    const { liveTabs, liveGroups } = await fetchLiveTabsAndGroups();
    if (myRequestId !== requestId) return;
    const plan = planWorkflow(workflow, liveTabs, liveGroups);

    if (!plan.actions || plan.actions.length === 0) {
        const note = plan.warnings?.[0] || 'No matching tabs or groups right now';
        showResults([
            { title: plan.summary, url: note, source: 'action', isCommand: true },
            { title: 'Back to all actions', url: 'Type /actions', source: 'command', isCommand: true, insertText: '/actions' },
        ]);
        return;
    }

    const items = [];
    const applyAll = async () => {
        try {
            const outcome = await executeWorkflowPlan(plan.actions, liveTabs, workflow.name);
            const undoNote = outcome.undoWorkspace ? ` · Undo via /restore ${outcome.undoWorkspace.name}` : '';
            showToast(toastEl, `${outcome.summary}${undoNote}`, 2800);
            setInputAndRun('/tabs');
        } catch (err) {
            showToast(toastEl, err?.message || 'Action failed');
        }
    };

    items.push({
        title: `Apply: ${plan.summary}`,
        url: 'Enter to run all steps · Esc to cancel',
        source: 'action',
        isCommand: true,
        action: applyAll,
    });

    for (const action of plan.actions) {
        const desc = describeAction(action, liveTabs);
        items.push({
            title: desc.title,
            url: `${desc.subtitle ? `${desc.subtitle} · ` : ''}Enter to run this step only`,
            source: 'action',
            isCommand: true,
            danger: desc.danger,
            action: async () => {
                try {
                    const outcome = await executeWorkflowPlan([action], liveTabs, workflow.name);
                    const undoNote = outcome.undoWorkspace ? ` · Undo via /restore ${outcome.undoWorkspace.name}` : '';
                    showToast(toastEl, `${outcome.summary}${undoNote}`, 2800);
                    await renderWorkflowPreview(workflow, ++requestId);
                } catch (err) {
                    showToast(toastEl, err?.message || 'Step failed');
                }
            },
        });
    }

    for (const warning of plan.warnings || []) {
        items.push({
            title: warning,
            url: 'Safety guard',
            source: 'command',
            isCommand: true,
        });
    }

    showResults(items);
}

function openSettingsPage() {
    if (api?.runtime?.openOptionsPage) {
        api.runtime.openOptionsPage();
    } else if (api?.tabs?.create) {
        api.tabs.create({ url: api.runtime.getURL('options.html') });
    }
    closePalette();
}

function openActionsForSelected() {
    const item = currentResults[selectedIndex];
    if (!item) return;
    const actions = getActionsForItem(item, {
        onClose: closePalette,
        onToast: (msg) => showToast(toastEl, msg),
        onRefresh: () => {
            exitActionsMode({ restoreInput: true });
            performSearch(searchInput.value);
        },
    });
    if (actions.length === 0) return;

    actionsMode = true;
    actionTargetItem = item;
    savedQueryBeforeActions = searchInput.value;
    setModePill('Actions');
    searchInput.value = '';
    searchInput.placeholder = `Actions for "${(item.title || item.url).slice(0, 32)}"…`;
    showResults(actions, { mode: 'actions' });
}

function exitActionsMode({ restoreInput = true } = {}) {
    actionsMode = false;
    actionTargetItem = null;
    searchInput.placeholder = 'Search tabs, history, bookmarks, or type /';
    if (restoreInput) {
        searchInput.value = savedQueryBeforeActions;
    }
}

async function activateResult(item, modifiers = {}) {
    if (!item || isActivating) return;
    isActivating = true;

    try {
        // Action menu execution
        if (actionsMode && typeof item.run === 'function') {
            await item.run();
            return;
        }

        // Command autocomplete insert
        if (item.insertText) {
            setInputAndRun(item.insertText);
            return;
        }

        // Workspace or custom command
        if (item.action) {
            await item.action({ newWindow: Boolean(modifiers.ctrlOrMeta) });
            return;
        }

        // Closed tab / window restore
        if (item.isClosedTab && item.sessionId && api?.sessions?.restore) {
            await callApi(api.sessions.restore.bind(api.sessions), item.sessionId);
            closePalette();
            return;
        }

        // Shift+Enter / Shift+Click copies URL directly
        if (modifiers.shift && isSafeNavigableUrl(item.url)) {
            const copied = await copyText(item.url);
            showToast(toastEl, copied ? 'Copied URL' : 'Copy failed');
            if (copied) setTimeout(closePalette, 300);
            return;
        }

        // Record frecency for real web navigations
        if (isSafeNavigableUrl(item.url) && lastQuery && !item.isBang) {
            recordSelection(lastQuery, item.url).catch(() => {});
        }

        // Ctrl/Cmd+Enter / Ctrl/Cmd+Click always opens in a new tab
        if (modifiers.ctrlOrMeta && isSafeNavigableUrl(item.url)) {
            await callApi(api.tabs.create.bind(api.tabs), { url: item.url, active: true });
            closePalette();
            return;
        }

        // Switch directly to open tab
        if (item.isTab && item.id != null) {
            if (api?.windows?.update && item.windowId != null) {
                await callApi(api.windows.update.bind(api.windows), item.windowId, { focused: true });
            }
            if (api?.tabs?.update) await callApi(api.tabs.update.bind(api.tabs), item.id, { active: true });
            closePalette();
            return;
        }

        // Smart switch-to-tab using normalized URLs (handles trailing slashes / hashes / utm_*)
        if (isSafeNavigableUrl(item.url) && api?.tabs?.query) {
            const tabs = await callApi(api.tabs.query.bind(api.tabs), {});
            const targetNorm = normalizeUrl(item.url);
            const existingTab = (tabs || []).find((t) => normalizeUrl(t.url) === targetNorm);
            if (existingTab) {
                if (api?.windows?.update && existingTab.windowId != null) {
                    await callApi(api.windows.update.bind(api.windows), existingTab.windowId, { focused: true });
                }
                await callApi(api.tabs.update.bind(api.tabs), existingTab.id, { active: true });
            } else {
                await callApi(api.tabs.create.bind(api.tabs), { url: item.url, active: true });
            }
            closePalette();
        }
    } catch (err) {
        showToast(toastEl, err?.message || 'Action failed — tab may have closed');
    } finally {
        isActivating = false;
    }
}

const debouncedSearch = debounce((val) => {
    if (actionsMode) {
        const q = (val || '').trim().toLowerCase();
        const actions = getActionsForItem(actionTargetItem, {
            onClose: closePalette,
            onToast: (msg) => showToast(toastEl, msg),
            onRefresh: () => {
                exitActionsMode({ restoreInput: true });
                performSearch(searchInput.value);
            },
        }).filter((a) => !q || a.title.toLowerCase().includes(q));
        showResults(actions, { mode: 'actions' });
        return;
    }
    performSearch(val);
}, 20);

function handleKeyNavigation(e) {
    if (e.key === 'Escape') {
        e.preventDefault();
        if (actionsMode) {
            exitActionsMode({ restoreInput: true });
            performSearch(searchInput.value);
            return;
        }
        closePalette();
        return;
    }

    if (e.key === 'Tab') {
        e.preventDefault();
        if (actionsMode) {
            exitActionsMode({ restoreInput: true });
            performSearch(searchInput.value);
            return;
        }
        const completed = autocompleteCommand(searchInput.value);
        if (completed) {
            setInputAndRun(completed);
            return;
        }
        openActionsForSelected();
        return;
    }

    const vimDown = settings?.keybindingMode === 'vim' && e.ctrlKey && (e.key === 'j' || e.key === 'n');
    const vimUp = settings?.keybindingMode === 'vim' && e.ctrlKey && (e.key === 'k' || e.key === 'p');

    if (e.key === 'ArrowDown' || vimDown) {
        e.preventDefault();
        if (currentResults.length === 0) return;
        const next = selectedIndex < currentResults.length - 1 ? selectedIndex + 1 : 0;
        updateSelection(next);
        return;
    }

    if (e.key === 'ArrowUp' || vimUp) {
        e.preventDefault();
        if (currentResults.length === 0) return;
        const prev = selectedIndex > 0 ? selectedIndex - 1 : currentResults.length - 1;
        updateSelection(prev);
        return;
    }

    // Single-key shortcuts inside Quick Actions menu (when filter box is empty)
    if (actionsMode && searchInput.value === '' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const keyLower = e.key.toLowerCase();
        const match = currentResults.find((a) => a.shortcut === keyLower && typeof a.run === 'function');
        if (match) {
            e.preventDefault();
            match.run();
            return;
        }
    }

    if (e.key === 'Enter') {
        e.preventDefault();
        const modifiers = { ctrlOrMeta: e.ctrlKey || e.metaKey, shift: e.shiftKey };
        // Flush any pending keystroke synchronously so Enter NEVER activates stale results
        if (!actionsMode && debouncedSearch.pending()) {
            debouncedSearch.cancel();
            const expectedQuery = searchInput.value;
            performSearch(expectedQuery)
                .then(() => {
                    if (searchInput.value !== expectedQuery) return;
                    const target = currentResults[selectedIndex] || currentResults[0];
                    if (target) activateResult(target, modifiers);
                })
                .catch((err) => showToast(toastEl, err?.message || 'Search failed'));
            return;
        }
        const target = currentResults[selectedIndex] || currentResults[0];
        if (target) {
            activateResult(target, modifiers);
        }
    }
}

async function init() {
    document.body.classList.remove('mode-popup', 'mode-overlay', 'mode-standalone');
    document.body.classList.add(`mode-${VIEW_MODE}`);

    // Self-heal if an older build left Chrome's toolbar action popup stuck on
    if (VIEW_MODE === 'popup' && api?.action?.setPopup) {
        api.action.setPopup({ popup: '' });
    }

    settings = await loadSettings();
    committedTheme = settings.theme || 'glass';
    applyTheme(document.documentElement, committedTheme, settings.customTheme);

    searchInput.addEventListener('input', (e) => {
        const val = e.target.value;
        // Run commands and calculator synchronously for instant feedback
        if (!actionsMode && (val.trim().startsWith('=') || val.trim() === '/' || val.trim() === '/help')) {
            debouncedSearch.cancel();
            performSearch(val);
            return;
        }
        debouncedSearch(val);
    });

    function focusSearchInput() {
        if (searchInput && document.activeElement !== searchInput) {
            searchInput.focus({ preventScroll: true });
        }
    }

    searchInput.addEventListener('keydown', handleKeyNavigation);

    // Ensure keystrokes work immediately when the cross-origin overlay iframe receives focus
    window.addEventListener('focus', focusSearchInput);
    window.addEventListener('message', (event) => {
        if (VIEW_MODE !== 'overlay' || event.source !== window.parent) return;
        const msg = event.data;
        if (msg && msg.source === 'flashback' && msg.nonce === OVERLAY_NONCE && msg.type === 'focus') {
            focusSearchInput();
        }
    });
    document.addEventListener('keydown', (e) => {
        if (document.activeElement === searchInput) return;
        if (e.key === 'Escape' || e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === 'Tab') {
            focusSearchInput();
            handleKeyNavigation(e);
            return;
        }
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
            focusSearchInput();
        }
    });

    // Track pointer position softly for Apple Liquid Glass specular light refraction (rAF-throttled)
    if (containerEl && !window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) {
        let cachedRect = null;
        let ptrRaf = null;
        let lastX = 0;
        let lastY = 0;
        const refreshRect = () => { cachedRect = containerEl.getBoundingClientRect(); };
        containerEl.addEventListener('pointerenter', refreshRect, { passive: true });
        containerEl.addEventListener('pointermove', (e) => {
            lastX = e.clientX;
            lastY = e.clientY;
            if (ptrRaf !== null) return;
            ptrRaf = requestAnimationFrame(() => {
                ptrRaf = null;
                const rect = cachedRect || containerEl.getBoundingClientRect();
                if (rect.width > 0 && rect.height > 0) {
                    containerEl.style.setProperty('--lx', `${((lastX - rect.left) / rect.width) * 100}%`);
                    containerEl.style.setProperty('--ly', `${((lastY - rect.top) / rect.height) * 100}%`);
                }
            });
        }, { passive: true });
    }

    if (typeof ResizeObserver !== 'undefined' && containerEl) {
        const ro = new ResizeObserver(syncOverlayHeight);
        ro.observe(containerEl);
    }

    searchInput.focus({ preventScroll: true });
    await performSearch('');
    overlayInitialized = true;
    if (VIEW_MODE === 'overlay') {
        requestAnimationFrame(() => {
            notifyOverlay('ready', { height: measurePaletteHeight() });
        });
    }
    // Warm full history & bookmark caches quietly after the palette is already visible
    setTimeout(() => {
        warmSearchCaches(settings);
    }, 60);
}

document.addEventListener('DOMContentLoaded', init);
