import { getApi, callApi, getShortcutsPageUrl } from './js/browser.js';
import { debounce, parseDomainFilter, normalizeUrl, isSafeNavigableUrl } from './js/utils.js';
import { loadSettings, loadAiKeys } from './js/storage.js';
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
import { planDeterministic, describeAction, executeActionPlan } from './js/ai-planner.js';
import { generateActionPlan, PROVIDER_LABELS } from './js/ai-providers.js';
import { handleCalculator, getHelpCommands, autocompleteCommand } from './js/commands.js';
import { getActionsForItem } from './js/actions.js';
import { renderResults, updateSelectionDOM, showToast } from './js/ui.js';

const api = getApi();
const params = new URLSearchParams(window.location.search);
const VIEW_MODE = params.get('mode') || 'popup'; // 'overlay' | 'popup' | 'standalone'
const OVERLAY_NONCE = params.get('nonce') || '';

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

function notifyOverlay(type, payload = {}) {
    if (VIEW_MODE === 'overlay' && window.parent && window.parent !== window) {
        window.parent.postMessage({ source: 'flashback', nonce: OVERLAY_NONCE, type, ...payload }, '*');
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
    updateSelectionDOM(selectedIndex, resultsList);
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
    updateSelectionDOM(selectedIndex, resultsList);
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
    const aiEnabled = Boolean(settings?.ai?.provider && settings.ai.provider !== 'off');
    if (rawQuery === '/' || rawQuery.toLowerCase() === '/help') {
        setModePill('Commands');
        showResults(getHelpCommands(rawQuery, { aiEnabled }));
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
                        const copied = await safeCopyText(calcItem.copyValue);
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

    // 4.5 AI / Natural-Language Tab Actions (completely disabled when provider === 'off')
    if (/^\/ai(?:\s|$)/i.test(rawQuery)) {
        if (!aiEnabled) {
            setModePill('AI Off');
            showResults([
                {
                    title: 'AI features are disabled',
                    url: '/ai is turned off. Enable an AI backend in Settings to use it.',
                    source: 'command',
                    isCommand: true,
                    action: openSettingsPage,
                },
            ]);
            return;
        }
        setModePill('AI');
        const instruction = rawQuery.slice(3).trim();
        if (!instruction) {
            showResults([
                { title: 'Plan tab actions with /ai <instruction>', url: 'Instant rules work with zero AI · typos like "clode tab" auto-correct', source: 'ai', isCommand: true, insertText: '/ai group tabs by domain' },
                { title: 'group tabs by domain', url: 'Instant rule · groups every domain with 2+ tabs', source: 'command', isCommand: true, insertText: '/ai group tabs by domain' },
                { title: 'close other tabs', url: 'Instant rule · keeps active & pinned tabs, saves undo snapshot', source: 'command', isCommand: true, insertText: '/ai close other tabs' },
                { title: 'mute audible tabs', url: 'Instant rule · preview before applying', source: 'command', isCommand: true, insertText: '/ai mute audible tabs' },
                { title: 'close dupes', url: 'Instant rule · saves undo snapshot', source: 'command', isCommand: true, insertText: '/ai close dupes' },
            ]);
            return;
        }

        const rawTabs = api?.tabs?.query ? await callApi(api.tabs.query.bind(api.tabs), {}) : [];
        if (myRequestId !== requestId) return;

        // Exclude Flashback's own popup/options windows so /ai never targets itself
        const extPrefix = api?.runtime?.getURL ? api.runtime.getURL('') : '';
        const liveTabs = (rawTabs || []).filter((t) => !extPrefix || !String(t.url || '').startsWith(extPrefix));

        // Mark tabs in the user's current/host browser window for "this tab" / "other tabs"
        if (api?.tabs?.query && liveTabs.length > 0) {
            try {
                const winTabs = await callApi(api.tabs.query.bind(api.tabs), { currentWindow: true });
                const currentWinIds = new Set(
                    (winTabs || [])
                        .filter((t) => !extPrefix || !String(t.url || '').startsWith(extPrefix))
                        .map((t) => t.id)
                );
                if (currentWinIds.size > 0) {
                    for (const t of liveTabs) {
                        if (currentWinIds.has(t.id)) t._currentWindow = true;
                    }
                }
            } catch {
                // Ignore if currentWindow query isn't supported
            }
        }
        if (myRequestId !== requestId) return;

        // Instant zero-LLM preview when a deterministic rule matches
        const fastPlan = planDeterministic(instruction, liveTabs);
        if (fastPlan) {
            renderAiPlanPreview(fastPlan, liveTabs);
            return;
        }

        const provider = settings.ai.provider;

        // Wait for explicit Enter before invoking the LLM (never call model on every keystroke)
        const providerLabel = provider === 'builtin' || provider === 'antigravity'
            ? (PROVIDER_LABELS[provider] || provider)
            : (settings.ai.model || PROVIDER_LABELS[provider] || provider);
        showResults([
            {
                title: `Ask ${providerLabel} to plan: "${instruction}"`,
                url: 'Press Enter to generate a preview (nothing runs until you confirm)',
                source: 'ai',
                isCommand: true,
                action: async () => {
                    const activeReqId = requestId;
                    const isLocal = ['builtin', 'ollama', 'openai-compatible', 'antigravity'].includes(provider);
                    showResults([{ title: isLocal ? 'Thinking locally…' : `Asking ${PROVIDER_LABELS[provider] || provider}…`, url: 'Preparing validated tab action preview', source: 'ai', isCommand: true }]);
                    try {
                        const apiKeys = await loadAiKeys();
                        const plan = await generateActionPlan(instruction, liveTabs, settings.ai, apiKeys);
                        if (activeReqId !== requestId) return;
                        renderAiPlanPreview(plan, liveTabs);
                    } catch (err) {
                        if (activeReqId !== requestId) return;
                        showResults([
                            {
                                title: 'AI action error',
                                url: err.message || 'Check your AI settings',
                                source: 'ai',
                                isCommand: true,
                                danger: true,
                                action: openSettingsPage,
                            },
                            {
                                title: 'Try instant rule: group tabs by domain',
                                url: 'Works offline without an AI backend',
                                source: 'command',
                                isCommand: true,
                                insertText: '/ai group tabs by domain',
                            },
                        ]);
                    }
                },
            },
        ]);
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
        showResults(getHelpCommands(rawQuery, { aiEnabled }));
        return;
    }

    // 11. Bang match + Unified Blended Search
    const { filterDomain, textQuery } = parseDomainFilter(rawQuery);
    setModePill(filterDomain ? `site:${filterDomain}` : '');

    const results = await searchUnified(textQuery, filterDomain, settings);
    if (myRequestId !== requestId) return;

    const bangMatch = matchBang(rawQuery, settings.bangs);
    if (bangMatch) {
        results.unshift(bangMatch);
    }

    showResults(results);
}

function renderAiPlanPreview(plan, liveTabs) {
    if (!plan || !plan.actions || plan.actions.length === 0) {
        const note = plan?.warnings?.[0] || 'Try phrasing more specifically, e.g. "group github tabs as Dev"';
        showResults([
            { title: plan?.summary || 'No applicable actions', url: note, source: 'ai', isCommand: true },
        ]);
        return;
    }

    const items = [];
    const applyAll = async () => {
        const outcome = await executeActionPlan(plan.actions, liveTabs);
        const undoNote = outcome.undoWorkspace ? ` · Undo via /restore ${outcome.undoWorkspace.name}` : '';
        showToast(toastEl, `${outcome.summary}${undoNote}`, 2800);
        setInputAndRun('/tabs');
    };

    const sourceNote = plan.source === 'rules' ? 'Instant rule' : `Planned by ${plan.source}`;
    const typoNote = plan.interpretedFrom ? `Interpreted "${plan.interpretedFrom}" → "${plan.interpretedAs}" · ` : '';

    items.push({
        title: `Apply: ${plan.summary}`,
        url: `${typoNote}${sourceNote} · Enter to apply · Esc to cancel`,
        source: 'ai',
        isCommand: true,
        action: applyAll,
    });

    for (const action of plan.actions) {
        const desc = describeAction(action, liveTabs);
        items.push({
            title: desc.title,
            url: `${desc.subtitle ? `${desc.subtitle} · ` : ''}Enter to run this action only`,
            source: 'ai',
            isCommand: true,
            danger: desc.danger,
            action: async () => {
                const outcome = await executeActionPlan([action], liveTabs);
                const undoNote = outcome.undoWorkspace ? ` · Undo via /restore ${outcome.undoWorkspace.name}` : '';
                showToast(toastEl, `${outcome.summary}${undoNote}`, 2800);
                setInputAndRun('/tabs');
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

async function safeCopyText(text) {
    try {
        if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch { /* fall back to execCommand below */ }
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

async function activateResult(item, modifiers = {}) {
    if (!item) return;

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

    try {
        // Closed tab / window restore
        if (item.isClosedTab && item.sessionId && api?.sessions?.restore) {
            await callApi(api.sessions.restore.bind(api.sessions), item.sessionId);
            closePalette();
            return;
        }

        // Shift+Enter / Shift+Click copies URL directly
        if (modifiers.shift && isSafeNavigableUrl(item.url)) {
            const copied = await safeCopyText(item.url);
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
        const aiEnabled = Boolean(settings?.ai?.provider && settings.ai.provider !== 'off');
        const completed = autocompleteCommand(searchInput.value, { aiEnabled });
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
        // Flush any pending keystroke synchronously so Enter NEVER activates stale results
        if (!actionsMode && debouncedSearch.pending()) {
            debouncedSearch.cancel();
            performSearch(searchInput.value).then(() => {
                if (currentResults[selectedIndex]) {
                    activateResult(currentResults[selectedIndex], {
                        ctrlOrMeta: e.ctrlKey || e.metaKey,
                        shift: e.shiftKey,
                    });
                }
            });
            return;
        }
        const target = currentResults[selectedIndex] || currentResults[0];
        if (target) {
            activateResult(target, {
                ctrlOrMeta: e.ctrlKey || e.metaKey,
                shift: e.shiftKey,
            });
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

    // Track pointer position softly for Apple Liquid Glass specular light refraction
    if (containerEl && !window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) {
        containerEl.addEventListener('pointermove', (e) => {
            const rect = containerEl.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
                containerEl.style.setProperty('--lx', `${((e.clientX - rect.left) / rect.width) * 100}%`);
                containerEl.style.setProperty('--ly', `${((e.clientY - rect.top) / rect.height) * 100}%`);
            }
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
