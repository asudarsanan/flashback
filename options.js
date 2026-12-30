import { getApi, getShortcutsPageUrl } from './js/browser.js';
import {
    loadSettings,
    saveSettings,
    loadAiKeys,
    saveAiKeys,
    DEFAULT_BANGS,
    exportAllSettings,
    importAllSettings,
} from './js/storage.js';
import {
    getAvailableThemes,
    THEME_LABELS,
    applyTheme,
    setTheme,
    sanitizeCustomTheme,
} from './js/theme.js';
import { clearFrecency } from './js/frecency.js';
import { listWorkspaces, restoreWorkspace, deleteWorkspace } from './js/workspaces.js';
import {
    hasRecallHostPermission,
    requestRecallHostPermission,
    removeRecallHostPermission,
    getRecallStats,
    clearRecallIndex,
} from './js/recall.js';
import {
    PROVIDER_DEFAULTS,
    requestProviderHostPermission,
    removeProviderHostPermission,
    testAiConnection,
} from './js/ai-providers.js';

const api = getApi();
const banner = document.getElementById('status-banner');
const themeGrid = document.getElementById('theme-grid');
const customThemeInput = document.getElementById('custom-theme-input');
const applyCustomThemeBtn = document.getElementById('apply-custom-theme-btn');
const optOverlay = document.getElementById('opt-overlay');
const optKeybinding = document.getElementById('opt-keybinding');
const optMaxResults = document.getElementById('opt-max-results');
const optHistoryDays = document.getElementById('opt-history-days');
const shortcutBtn = document.getElementById('shortcut-btn');
const srcTabs = document.getElementById('src-tabs');
const srcBookmarks = document.getElementById('src-bookmarks');
const srcHistory = document.getElementById('src-history');
const srcClosed = document.getElementById('src-closed');
const optRecall = document.getElementById('opt-recall');
const recallStats = document.getElementById('recall-stats');
const clearRecallBtn = document.getElementById('clear-recall-btn');
const optAiProvider = document.getElementById('opt-ai-provider');
const aiServerFields = document.getElementById('ai-server-fields');
const aiModelRow = document.getElementById('ai-model-row');
const aiKeyRow = document.getElementById('ai-key-row');
const aiKeyLabel = document.getElementById('ai-key-label');
const optAiKey = document.getElementById('opt-ai-key');
const aiAntigravityNote = document.getElementById('ai-antigravity-note');
const optAiEndpoint = document.getElementById('opt-ai-endpoint');
const optAiModel = document.getElementById('opt-ai-model');
const testAiBtn = document.getElementById('test-ai-btn');
const aiStatus = document.getElementById('ai-status');
const excludedTextarea = document.getElementById('excluded-domains');
const saveExcludedBtn = document.getElementById('save-excluded-btn');
const bangsList = document.getElementById('bangs-list');
const addBangForm = document.getElementById('add-bang-form');
const resetBangsBtn = document.getElementById('reset-bangs-btn');
const workspacesList = document.getElementById('workspaces-list');
const exportBtn = document.getElementById('export-btn');
const importBtn = document.getElementById('import-btn');
const importFile = document.getElementById('import-file');
const clearFrecencyBtn = document.getElementById('clear-frecency-btn');

let settings = null;
let aiKeys = { claude: '', gemini: '' };

function toast(msg) {
    banner.textContent = msg;
    banner.classList.add('visible');
    clearTimeout(banner.__timer);
    banner.__timer = setTimeout(() => banner.classList.remove('visible'), 1800);
}

function renderThemes() {
    themeGrid.textContent = '';
    const available = getAvailableThemes(settings.customTheme);
    for (const id of available) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `theme-chip${id === settings.theme ? ' active' : ''}`;
        btn.textContent = id === 'custom' && settings.customTheme?.name
            ? settings.customTheme.name
            : (THEME_LABELS[id] || id);
        btn.addEventListener('click', async () => {
            settings.theme = await setTheme(id, document.documentElement);
            renderThemes();
            toast(`Theme set to ${THEME_LABELS[id] || id}`);
        });
        themeGrid.appendChild(btn);
    }
}

function renderBangs() {
    bangsList.textContent = '';
    if (!settings.bangs || settings.bangs.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'row-sub';
        empty.textContent = 'No bangs configured.';
        bangsList.appendChild(empty);
        return;
    }
    for (const bang of settings.bangs) {
        const row = document.createElement('div');
        row.className = 'list-item';

        const left = document.createElement('div');
        const code = document.createElement('code');
        code.textContent = bang.prefix;
        const text = document.createElement('span');
        text.textContent = ` ${bang.name} — ${bang.url}`;
        left.appendChild(code);
        left.appendChild(text);

        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'btn btn-danger';
        del.textContent = 'Remove';
        del.addEventListener('click', async () => {
            const next = settings.bangs.filter((b) => b.prefix !== bang.prefix);
            settings = await saveSettings({ bangs: next });
            renderBangs();
            toast(`Removed bang "${bang.prefix}"`);
        });

        row.appendChild(left);
        row.appendChild(del);
        bangsList.appendChild(row);
    }
}

async function renderWorkspaces() {
    workspacesList.textContent = '';
    const list = await listWorkspaces();
    if (list.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'row-sub';
        empty.textContent = 'No saved workspaces yet.';
        workspacesList.appendChild(empty);
        return;
    }
    for (const ws of list) {
        const row = document.createElement('div');
        row.className = 'list-item';

        const left = document.createElement('div');
        left.textContent = `${ws.name} (${ws.tabs.length} tab${ws.tabs.length === 1 ? '' : 's'})`;

        const actions = document.createElement('div');
        actions.className = 'btn-row';
        actions.style.marginTop = '0';

        const openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'btn';
        openBtn.textContent = 'Open Window';
        openBtn.addEventListener('click', async () => {
            try {
                await restoreWorkspace(ws.id, { newWindow: true });
                toast(`Opened "${ws.name}"`);
            } catch (err) {
                toast(err?.message || 'Could not open workspace');
            }
        });

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-danger';
        delBtn.textContent = 'Delete';
        delBtn.addEventListener('click', async () => {
            await deleteWorkspace(ws.id);
            renderWorkspaces();
            toast(`Deleted "${ws.name}"`);
        });

        actions.appendChild(openBtn);
        actions.appendChild(delBtn);
        row.appendChild(left);
        row.appendChild(actions);
        workspacesList.appendChild(row);
    }
}

async function refreshRecallStats() {
    const { count } = await getRecallStats();
    const granted = await hasRecallHostPermission();
    recallStats.textContent = `${count} page${count === 1 ? '' : 's'} indexed locally${granted ? '' : ' (host permission off)'}`;
}

function updateAiFieldsUI(provider) {
    const isLocalServer = ['ollama', 'openai-compatible', 'antigravity'].includes(provider);
    const showModel = ['ollama', 'openai-compatible', 'claude', 'gemini'].includes(provider);
    const showKey = provider === 'claude' || provider === 'gemini';

    aiServerFields.style.display = isLocalServer ? 'block' : 'none';
    aiModelRow.style.display = showModel ? 'block' : 'none';
    aiKeyRow.style.display = showKey ? 'block' : 'none';
    aiAntigravityNote.style.display = provider === 'antigravity' ? 'block' : 'none';

    if (provider === 'claude') {
        aiKeyLabel.textContent = 'Anthropic API key';
        optAiKey.placeholder = 'sk-ant-...';
        optAiKey.value = aiKeys.claude || '';
    } else if (provider === 'gemini') {
        aiKeyLabel.textContent = 'Google Gemini API key';
        optAiKey.placeholder = 'AIza...';
        optAiKey.value = aiKeys.gemini || '';
    }
}

function hydrateForm() {
    applyTheme(document.documentElement, settings.theme, settings.customTheme);
    renderThemes();
    if (settings.customTheme) {
        customThemeInput.value = JSON.stringify(settings.customTheme, null, 2);
    }
    optOverlay.checked = settings.overlayEnabled;
    optKeybinding.value = settings.keybindingMode;
    optMaxResults.value = String(settings.maxResults);
    optHistoryDays.value = String(settings.historyDays);
    srcTabs.checked = settings.sources.tabs;
    srcBookmarks.checked = settings.sources.bookmarks;
    srcHistory.checked = settings.sources.history;
    srcClosed.checked = settings.sources.closed;
    optRecall.checked = settings.recallEnabled;
    optAiProvider.value = settings.ai.provider;
    optAiEndpoint.value = settings.ai.endpoint;
    optAiModel.value = settings.ai.model;
    updateAiFieldsUI(settings.ai.provider);
    excludedTextarea.value = settings.excludedDomains.join('\n');
    renderBangs();
}

async function init() {
    [settings, aiKeys] = await Promise.all([loadSettings(), loadAiKeys()]);
    hydrateForm();
    await Promise.all([refreshRecallStats(), renderWorkspaces()]);

    applyCustomThemeBtn.addEventListener('click', async () => {
        try {
            const parsed = JSON.parse(customThemeInput.value);
            const clean = sanitizeCustomTheme(parsed);
            await setTheme('custom', document.documentElement, clean);
            settings = await loadSettings();
            renderThemes();
            toast(`Applied "${clean.name}"`);
        } catch (err) {
            toast(`Invalid theme JSON: ${err.message}`);
        }
    });

    optOverlay.addEventListener('change', async () => {
        settings = await saveSettings({ overlayEnabled: optOverlay.checked });
        toast(optOverlay.checked ? 'Overlay mode enabled' : 'Popup-only mode enabled');
    });

    optKeybinding.addEventListener('change', async () => {
        settings = await saveSettings({ keybindingMode: optKeybinding.value });
        toast(`Keybindings: ${optKeybinding.value}`);
    });

    optMaxResults.addEventListener('change', async () => {
        const val = parseInt(optMaxResults.value, 10);
        if (Number.isFinite(val)) {
            settings = await saveSettings({ maxResults: val });
            optMaxResults.value = String(settings.maxResults);
            toast('Saved max results');
        }
    });

    optHistoryDays.addEventListener('change', async () => {
        const val = parseInt(optHistoryDays.value, 10);
        if (Number.isFinite(val)) {
            settings = await saveSettings({ historyDays: val });
            optHistoryDays.value = String(settings.historyDays);
            toast('Saved history window');
        }
    });

    shortcutBtn.addEventListener('click', () => {
        if (api?.tabs?.create) api.tabs.create({ url: getShortcutsPageUrl() });
    });

    for (const [el, key] of [
        [srcTabs, 'tabs'],
        [srcBookmarks, 'bookmarks'],
        [srcHistory, 'history'],
        [srcClosed, 'closed'],
    ]) {
        el.addEventListener('change', async () => {
            settings = await saveSettings({ sources: { [key]: el.checked } });
            toast('Updated search sources');
        });
    }

    optRecall.addEventListener('change', async () => {
        if (optRecall.checked) {
            const granted = await requestRecallHostPermission();
            if (!granted) {
                optRecall.checked = false;
                toast('Permission declined — Page Recall stays off');
                return;
            }
            settings = await saveSettings({ recallEnabled: true, sources: { recall: true } });
            toast('Local Page Recall enabled');
        } else {
            settings = await saveSettings({ recallEnabled: false, sources: { recall: false } });
            await removeRecallHostPermission();
            toast('Local Page Recall disabled & permission removed');
        }
        await refreshRecallStats();
    });

    clearRecallBtn.addEventListener('click', async () => {
        await clearRecallIndex();
        await refreshRecallStats();
        toast('Recall index cleared');
    });

    optAiProvider.addEventListener('change', async () => {
        const provider = optAiProvider.value;
        const prevProvider = settings.ai.provider;
        if (provider !== 'off' && provider !== 'builtin') {
            const granted = await requestProviderHostPermission(provider);
            if (!granted) {
                optAiProvider.value = prevProvider;
                toast('Host permission declined');
                return;
            }
        }
        if (prevProvider !== provider && prevProvider !== 'off' && prevProvider !== 'builtin') {
            const prevLocal = ['ollama', 'openai-compatible', 'antigravity'].includes(prevProvider);
            const nextLocal = ['ollama', 'openai-compatible', 'antigravity'].includes(provider);
            if (!(prevLocal && nextLocal)) {
                await removeProviderHostPermission(prevProvider);
            }
        }
        const defaults = PROVIDER_DEFAULTS[provider] || {};
        const nextEndpoint = defaults.endpoint || settings.ai.endpoint;
        const nextModel = defaults.model || settings.ai.model;
        optAiEndpoint.value = nextEndpoint;
        optAiModel.value = nextModel;
        settings = await saveSettings({ ai: { provider, endpoint: nextEndpoint, model: nextModel } });
        updateAiFieldsUI(provider);
        aiStatus.textContent = '';
        toast(`AI backend: ${provider}`);
    });

    let keySaveTimer = null;
    async function persistActiveAiKey() {
        const provider = settings.ai.provider;
        if (provider === 'claude' || provider === 'gemini') {
            aiKeys = await saveAiKeys({ [provider]: optAiKey.value });
        }
    }

    optAiKey.addEventListener('input', () => {
        clearTimeout(keySaveTimer);
        keySaveTimer = setTimeout(() => {
            persistActiveAiKey().catch(() => {});
        }, 250);
    });

    optAiKey.addEventListener('change', async () => {
        clearTimeout(keySaveTimer);
        const provider = settings.ai.provider;
        if (provider === 'claude' || provider === 'gemini') {
            aiKeys = await saveAiKeys({ [provider]: optAiKey.value });
            toast('API key saved locally (never synced)');
        }
    });

    optAiEndpoint.addEventListener('change', async () => {
        settings = await saveSettings({ ai: { endpoint: optAiEndpoint.value.trim() } });
        toast('Saved AI endpoint');
    });

    optAiModel.addEventListener('change', async () => {
        settings = await saveSettings({ ai: { model: optAiModel.value.trim() } });
        toast('Saved AI model');
    });

    testAiBtn.addEventListener('click', async () => {
        clearTimeout(keySaveTimer);
        const provider = settings.ai.provider;
        const liveEndpoint = optAiEndpoint.value.trim();
        const liveModel = optAiModel.value.trim();
        const liveSettings = {
            ...settings.ai,
            ...(liveEndpoint ? { endpoint: liveEndpoint } : {}),
            ...(liveModel ? { model: liveModel } : {}),
        };
        if (provider === 'claude' || provider === 'gemini') {
            aiKeys = await saveAiKeys({ [provider]: optAiKey.value });
        }
        aiStatus.textContent = 'Checking…';
        const res = await testAiConnection(liveSettings, aiKeys);
        aiStatus.textContent = res.message;
        toast(res.ok ? res.message : `AI check failed: ${res.message}`);
    });

    saveExcludedBtn.addEventListener('click', async () => {
        const domains = excludedTextarea.value
            .split(/\r?\n/)
            .map((d) => d.trim())
            .filter(Boolean);
        settings = await saveSettings({ excludedDomains: domains });
        excludedTextarea.value = settings.excludedDomains.join('\n');
        toast('Saved excluded domains');
    });

    addBangForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const prefix = document.getElementById('bang-prefix').value.trim().toLowerCase();
        const name = document.getElementById('bang-name').value.trim();
        const url = document.getElementById('bang-url').value.trim();
        if (!prefix || /\s/.test(prefix) || prefix.startsWith('/') || prefix.startsWith('=')) {
            toast('Prefix must be a single word (no spaces, /, or =)');
            return;
        }
        if (!/^https?:\/\//.test(url)) {
            toast('URL must start with http:// or https://');
            return;
        }
        const filtered = settings.bangs.filter((b) => b.prefix !== prefix);
        settings = await saveSettings({ bangs: [...filtered, { prefix, name, url }] });
        addBangForm.reset();
        renderBangs();
        toast(`Saved bang "${prefix}"`);
    });

    resetBangsBtn.addEventListener('click', async () => {
        settings = await saveSettings({ bangs: structuredClone(DEFAULT_BANGS) });
        renderBangs();
        toast('Restored default bangs');
    });

    exportBtn.addEventListener('click', async () => {
        const payload = await exportAllSettings();
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `flashback-backup-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast('Exported JSON backup');
    });

    importBtn.addEventListener('click', () => importFile.click());

    importFile.addEventListener('change', async () => {
        const file = importFile.files?.[0];
        if (!file) return;
        try {
            const text = await file.text();
            settings = await importAllSettings(JSON.parse(text));
            hydrateForm();
            await renderWorkspaces();
            toast('Imported backup successfully');
        } catch (err) {
            toast(`Import failed: ${err.message}`);
        } finally {
            importFile.value = '';
        }
    });

    clearFrecencyBtn.addEventListener('click', async () => {
        await clearFrecency();
        toast('Ranking history reset');
    });
}

document.addEventListener('DOMContentLoaded', init);
