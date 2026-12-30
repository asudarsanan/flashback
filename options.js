import { getApi, callApi, getShortcutsPageUrl } from './js/browser.js';
import {
    loadSettings,
    saveSettings,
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
    STEP_DEFINITIONS,
    ALLOWED_GROUP_COLORS,
    DEFAULT_WORKFLOWS,
    getEffectiveWorkflows,
    sanitizeWorkflow,
    sanitizeWorkflowList,
    sanitizeTrigger,
    makeUniqueTrigger,
    planWorkflow,
    describeAction,
    formatWorkflowMeta,
} from './js/workflows.js';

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
const workflowsList = document.getElementById('workflows-list');
const newWorkflowBtn = document.getElementById('new-workflow-btn');
const resetWorkflowsBtn = document.getElementById('reset-workflows-btn');
const exportWorkflowsBtn = document.getElementById('export-workflows-btn');
const importWorkflowsBtn = document.getElementById('import-workflows-btn');
const importWorkflowsFile = document.getElementById('import-workflows-file');
const workflowEditor = document.getElementById('workflow-editor');
const wfEditorTitle = document.getElementById('wf-editor-title');
const wfName = document.getElementById('wf-name');
const wfTrigger = document.getElementById('wf-trigger');
const wfConfirm = document.getElementById('wf-confirm');
const wfDesc = document.getElementById('wf-desc');
const wfAddStepBtn = document.getElementById('wf-add-step-btn');
const wfStepsList = document.getElementById('wf-steps-list');
const wfPreviewBox = document.getElementById('wf-preview-box');
const wfSaveBtn = document.getElementById('wf-save-btn');
const wfPreviewBtn = document.getElementById('wf-preview-btn');
const wfCancelBtn = document.getElementById('wf-cancel-btn');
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
let editingWorkflowId = null;
let editingSteps = [];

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

function renderWorkflows() {
    workflowsList.textContent = '';
    const list = getEffectiveWorkflows(settings);
    if (list.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'row-sub';
        empty.textContent = 'No custom actions configured. Click "+ New Action" to build one.';
        workflowsList.appendChild(empty);
        return;
    }

    for (const wf of list) {
        const row = document.createElement('div');
        row.className = 'wf-row';

        const main = document.createElement('div');
        main.className = 'wf-row-main';

        const toggle = document.createElement('input');
        toggle.type = 'checkbox';
        toggle.checked = wf.enabled !== false;
        toggle.title = 'Enable or disable action';
        toggle.setAttribute('aria-label', `Enable ${wf.name}`);
        toggle.addEventListener('change', async () => {
            try {
                const current = getEffectiveWorkflows(settings);
                const next = current.map((w) => (w.id === wf.id ? { ...w, enabled: toggle.checked } : w));
                settings = await saveSettings({ workflows: next });
                toast(`${wf.name} ${toggle.checked ? 'enabled' : 'disabled'}`);
            } catch (err) {
                toggle.checked = !toggle.checked;
                toast(`Could not save: ${err.message}`);
            }
        });

        const info = document.createElement('div');
        const title = document.createElement('div');
        title.className = 'wf-row-title';
        title.textContent = wf.name;
        if (wf.trigger) {
            const pill = document.createElement('span');
            pill.className = 'wf-trigger';
            pill.textContent = `/${wf.trigger}`;
            title.appendChild(pill);
        }
        const sub = document.createElement('div');
        sub.className = 'row-sub';
        sub.textContent = `${formatWorkflowMeta(wf)}${wf.description ? ` — ${wf.description}` : ''}`;
        info.appendChild(title);
        info.appendChild(sub);

        main.appendChild(toggle);
        main.appendChild(info);

        const actions = document.createElement('div');
        actions.className = 'wf-row-actions';

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'btn';
        editBtn.textContent = 'Edit';
        editBtn.addEventListener('click', () => openWorkflowEditor(wf));

        const dupBtn = document.createElement('button');
        dupBtn.type = 'button';
        dupBtn.className = 'btn';
        dupBtn.textContent = 'Duplicate';
        dupBtn.addEventListener('click', async () => {
            try {
                const current = getEffectiveWorkflows(settings);
                const copy = sanitizeWorkflow({
                    ...structuredClone(wf),
                    id: `${wf.id}-${Date.now().toString(36)}`,
                    name: `${wf.name} Copy`,
                    trigger: wf.trigger ? makeUniqueTrigger(wf.trigger, current) : '',
                });
                if (!copy) return;
                settings = await saveSettings({ workflows: [...current, copy] });
                renderWorkflows();
                toast(`Duplicated "${wf.name}"`);
            } catch (err) {
                toast(`Could not duplicate: ${err.message}`);
            }
        });

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-danger';
        delBtn.textContent = 'Delete';
        delBtn.addEventListener('click', async () => {
            try {
                const current = getEffectiveWorkflows(settings);
                const next = current.filter((w) => w.id !== wf.id);
                settings = await saveSettings({ workflows: next });
                if (editingWorkflowId === wf.id) closeWorkflowEditor();
                renderWorkflows();
                toast(`Deleted "${wf.name}"`);
            } catch (err) {
                toast(`Could not delete: ${err.message}`);
            }
        });

        actions.appendChild(editBtn);
        actions.appendChild(dupBtn);
        actions.appendChild(delBtn);

        row.appendChild(main);
        row.appendChild(actions);
        workflowsList.appendChild(row);
    }
}

function createEmptyStep(type = 'group_by_domain') {
    const def = STEP_DEFINITIONS[type] || STEP_DEFINITIONS.group_by_domain;
    const step = { type };
    if (def.fields.includes('scope')) step.scope = 'current_window';
    if (def.fields.includes('minTabs')) step.minTabs = 2;
    if (def.fields.includes('domains')) step.domains = [];
    if (def.fields.includes('keywords')) step.keywords = [];
    if (def.fields.includes('exceptDomains')) step.exceptDomains = [];
    if (def.fields.includes('title')) step.title = 'Group';
    if (def.fields.includes('color')) step.color = 'blue';
    if (def.fields.includes('name')) step.name = 'Saved Session';
    if (def.fields.includes('protectPinned')) step.protectPinned = true;
    if (def.fields.includes('protectActive')) step.protectActive = true;
    return step;
}

function openWorkflowEditor(wf = null) {
    editingWorkflowId = wf ? wf.id : null;
    wfEditorTitle.textContent = wf ? `Edit "${wf.name}"` : 'New Custom Action';
    wfName.value = wf ? wf.name : '';
    wfTrigger.value = wf ? wf.trigger : '';
    wfConfirm.value = wf ? wf.confirm : 'preview';
    wfDesc.value = wf ? wf.description : '';
    editingSteps = wf ? structuredClone(wf.steps) : [createEmptyStep('group_by_domain')];
    wfPreviewBox.style.display = 'none';
    renderEditorSteps();
    workflowEditor.style.display = 'block';
    wfName.focus();
}

function closeWorkflowEditor() {
    workflowEditor.style.display = 'none';
    editingWorkflowId = null;
    editingSteps = [];
    wfPreviewBox.style.display = 'none';
}

function buildStepSelect(selectedType, onChange) {
    const sel = document.createElement('select');
    const byCat = new Map();
    for (const [type, def] of Object.entries(STEP_DEFINITIONS)) {
        if (!byCat.has(def.category)) byCat.set(def.category, []);
        byCat.get(def.category).push({ type, label: def.label });
    }
    for (const [cat, items] of byCat.entries()) {
        const og = document.createElement('optgroup');
        og.label = cat;
        for (const item of items) {
            const opt = document.createElement('option');
            opt.value = item.type;
            opt.textContent = item.label;
            if (item.type === selectedType) opt.selected = true;
            og.appendChild(opt);
        }
        sel.appendChild(og);
    }
    sel.addEventListener('change', () => onChange(sel.value));
    return sel;
}

function renderEditorSteps() {
    wfStepsList.textContent = '';
    editingSteps.forEach((step, idx) => {
        const def = STEP_DEFINITIONS[step.type] || STEP_DEFINITIONS.group_by_domain;
        const card = document.createElement('div');
        card.className = 'wf-step-card';

        const head = document.createElement('div');
        head.className = 'wf-step-head';

        const typeSel = buildStepSelect(step.type, (nextType) => {
            editingSteps[idx] = createEmptyStep(nextType);
            renderEditorSteps();
        });

        const upBtn = document.createElement('button');
        upBtn.type = 'button';
        upBtn.className = 'btn';
        upBtn.textContent = '↑';
        upBtn.setAttribute('aria-label', `Move step ${idx + 1} up`);
        upBtn.title = 'Move step up';
        upBtn.disabled = idx === 0;
        upBtn.addEventListener('click', () => {
            [editingSteps[idx - 1], editingSteps[idx]] = [editingSteps[idx], editingSteps[idx - 1]];
            renderEditorSteps();
        });

        const downBtn = document.createElement('button');
        downBtn.type = 'button';
        downBtn.className = 'btn';
        downBtn.textContent = '↓';
        downBtn.setAttribute('aria-label', `Move step ${idx + 1} down`);
        downBtn.title = 'Move step down';
        downBtn.disabled = idx === editingSteps.length - 1;
        downBtn.addEventListener('click', () => {
            [editingSteps[idx], editingSteps[idx + 1]] = [editingSteps[idx + 1], editingSteps[idx]];
            renderEditorSteps();
        });

        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'btn btn-danger';
        rmBtn.textContent = 'Remove';
        rmBtn.disabled = editingSteps.length <= 1;
        rmBtn.addEventListener('click', () => {
            editingSteps.splice(idx, 1);
            renderEditorSteps();
        });

        head.appendChild(typeSel);
        head.appendChild(upBtn);
        head.appendChild(downBtn);
        head.appendChild(rmBtn);
        card.appendChild(head);

        const fieldsGrid = document.createElement('div');
        fieldsGrid.className = 'wf-step-fields';

        const addTextField = (label, value, placeholder, onInput) => {
            const wrap = document.createElement('label');
            wrap.className = 'wf-field';
            const span = document.createElement('span');
            span.textContent = label;
            const input = document.createElement('input');
            input.type = 'text';
            input.value = value;
            input.placeholder = placeholder;
            input.addEventListener('input', () => onInput(input.value));
            wrap.appendChild(span);
            wrap.appendChild(input);
            fieldsGrid.appendChild(wrap);
        };

        if (def.fields.includes('scope')) {
            const wrap = document.createElement('label');
            wrap.className = 'wf-field';
            const span = document.createElement('span');
            span.textContent = 'Scope';
            const sel = document.createElement('select');
            for (const [val, txt] of [['current_window', 'Current window'], ['all_windows', 'All windows']]) {
                const o = document.createElement('option');
                o.value = val;
                o.textContent = txt;
                if ((step.scope || 'current_window') === val) o.selected = true;
                sel.appendChild(o);
            }
            sel.addEventListener('change', () => { step.scope = sel.value; });
            wrap.appendChild(span);
            wrap.appendChild(sel);
            fieldsGrid.appendChild(wrap);
        }

        if (def.fields.includes('minTabs')) {
            const wrap = document.createElement('label');
            wrap.className = 'wf-field';
            const span = document.createElement('span');
            span.textContent = 'Min tabs per group';
            const input = document.createElement('input');
            input.type = 'number';
            input.min = '2';
            input.max = '20';
            input.value = String(step.minTabs || 2);
            input.addEventListener('input', () => { step.minTabs = parseInt(input.value, 10) || 2; });
            wrap.appendChild(span);
            wrap.appendChild(input);
            fieldsGrid.appendChild(wrap);
        }

        if (def.fields.includes('title')) {
            addTextField('Group name', step.title || '', 'e.g. Research', (v) => { step.title = v; });
        }

        if (def.fields.includes('color')) {
            const wrap = document.createElement('label');
            wrap.className = 'wf-field';
            const span = document.createElement('span');
            span.textContent = 'Group color';
            const sel = document.createElement('select');
            for (const c of ALLOWED_GROUP_COLORS) {
                const o = document.createElement('option');
                o.value = c;
                o.textContent = c[0].toUpperCase() + c.slice(1);
                if ((step.color || 'blue') === c) o.selected = true;
                sel.appendChild(o);
            }
            sel.addEventListener('change', () => { step.color = sel.value; });
            wrap.appendChild(span);
            wrap.appendChild(sel);
            fieldsGrid.appendChild(wrap);
        }

        if (def.fields.includes('name')) {
            addTextField('Workspace name', step.name || '', 'e.g. End of Day', (v) => { step.name = v; });
        }

        if (def.fields.includes('domains')) {
            addTextField('Domains (comma-separated)', (step.domains || []).join(', '), 'youtube.com, reddit.com', (v) => {
                step.domains = v.split(',').map((s) => s.trim()).filter(Boolean);
            });
        }

        if (def.fields.includes('keywords')) {
            addTextField('Title keywords (comma-separated)', (step.keywords || []).join(', '), 'docs, pull request', (v) => {
                step.keywords = v.split(',').map((s) => s.trim()).filter(Boolean);
            });
        }

        if (def.fields.includes('exceptDomains')) {
            addTextField('Except domains', (step.exceptDomains || []).join(', '), 'meet.google.com, zoom.us', (v) => {
                step.exceptDomains = v.split(',').map((s) => s.trim()).filter(Boolean);
            });
        }

        if (fieldsGrid.children.length > 0) card.appendChild(fieldsGrid);

        if (def.fields.includes('protectPinned') || def.fields.includes('protectActive')) {
            const checks = document.createElement('div');
            checks.className = 'wf-checks';
            if (def.fields.includes('protectPinned')) {
                const lbl = document.createElement('label');
                const cb = document.createElement('input');
                cb.type = 'checkbox';
                cb.checked = step.protectPinned !== false;
                cb.addEventListener('change', () => { step.protectPinned = cb.checked; });
                lbl.appendChild(cb);
                lbl.appendChild(document.createTextNode('Protect pinned tabs'));
                checks.appendChild(lbl);
            }
            if (def.fields.includes('protectActive')) {
                const lbl = document.createElement('label');
                const cb = document.createElement('input');
                cb.type = 'checkbox';
                cb.checked = step.protectActive !== false;
                cb.addEventListener('change', () => { step.protectActive = cb.checked; });
                lbl.appendChild(cb);
                lbl.appendChild(document.createTextNode('Protect active tab'));
                checks.appendChild(lbl);
            }
            card.appendChild(checks);
        }

        wfStepsList.appendChild(card);
    });
}

function collectDraftWorkflow() {
    return sanitizeWorkflow({
        id: editingWorkflowId || `wf-${Date.now().toString(36)}`,
        name: wfName.value.trim(),
        trigger: sanitizeTrigger(wfTrigger.value),
        description: wfDesc.value.trim(),
        confirm: wfConfirm.value === 'instant' ? 'instant' : 'preview',
        enabled: true,
        steps: editingSteps,
    });
}

async function runDryRunPreview() {
    const draft = collectDraftWorkflow();
    if (!draft) {
        toast('Add a name and at least one step first');
        return;
    }
    const rawTabs = api?.tabs?.query ? await callApi(api.tabs.query.bind(api.tabs), {}) : [];
    const extPrefix = api?.runtime?.getURL ? api.runtime.getURL('') : '';
    const liveTabs = (rawTabs || []).filter((t) => !extPrefix || !String(t.url || '').startsWith(extPrefix));
    let liveGroups = [];
    if (api?.tabGroups?.query) {
        try {
            liveGroups = (await callApi(api.tabGroups.query.bind(api.tabGroups), {})) || [];
        } catch {
            liveGroups = [];
        }
    }
    const plan = planWorkflow(draft, liveTabs, liveGroups);

    wfPreviewBox.textContent = '';
    const heading = document.createElement('strong');
    heading.textContent = `Dry run on ${liveTabs.length} open tab${liveTabs.length === 1 ? '' : 's'}: ${plan.summary}`;
    wfPreviewBox.appendChild(heading);

    if (plan.actions.length === 0) {
        const line = document.createElement('div');
        line.className = 'wf-preview-item';
        line.textContent = 'No matching tabs or groups right now (zero changes).';
        wfPreviewBox.appendChild(line);
    } else {
        for (const action of plan.actions) {
            const desc = describeAction(action, liveTabs);
            const line = document.createElement('div');
            line.className = `wf-preview-item${desc.danger ? ' danger' : ''}`;
            line.textContent = `• ${desc.title}${desc.subtitle ? ` — ${desc.subtitle}` : ''}`;
            wfPreviewBox.appendChild(line);
        }
    }
    for (const w of plan.warnings || []) {
        const line = document.createElement('div');
        line.className = 'wf-preview-item';
        line.textContent = `Note: ${w}`;
        wfPreviewBox.appendChild(line);
    }
    wfPreviewBox.style.display = 'block';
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
    renderWorkflows();
    excludedTextarea.value = settings.excludedDomains.join('\n');
    renderBangs();
}

async function init() {
    settings = await loadSettings();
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

    newWorkflowBtn.addEventListener('click', () => openWorkflowEditor(null));
    wfCancelBtn.addEventListener('click', closeWorkflowEditor);
    wfAddStepBtn.addEventListener('click', () => {
        if (editingSteps.length >= 12) {
            toast('Maximum 12 steps per action');
            return;
        }
        editingSteps.push(createEmptyStep('close_matching'));
        renderEditorSteps();
    });
    wfPreviewBtn.addEventListener('click', runDryRunPreview);
    wfSaveBtn.addEventListener('click', async () => {
        const draft = collectDraftWorkflow();
        if (!draft) {
            toast('Enter an action name and at least one valid step');
            return;
        }
        try {
            const list = getEffectiveWorkflows(settings);
            const collision = draft.trigger
                ? list.find((w) => w.id !== editingWorkflowId && (w.trigger || '').toLowerCase() === draft.trigger.toLowerCase())
                : null;
            if (collision) {
                toast(`Trigger "/${draft.trigger}" is already used by "${collision.name}"`);
                return;
            }
            const idx = list.findIndex((w) => w.id === editingWorkflowId);
            const next = idx >= 0 ? list.map((w, i) => (i === idx ? draft : w)) : [...list, draft];
            settings = await saveSettings({ workflows: next });
            closeWorkflowEditor();
            renderWorkflows();
            toast(`Saved "${draft.name}"`);
        } catch (err) {
            toast(`Could not save: ${err.message}`);
        }
    });

    resetWorkflowsBtn.addEventListener('click', async () => {
        try {
            settings = await saveSettings({ workflows: structuredClone(DEFAULT_WORKFLOWS) });
            closeWorkflowEditor();
            renderWorkflows();
            toast('Restored default actions');
        } catch (err) {
            toast(`Could not reset: ${err.message}`);
        }
    });

    exportWorkflowsBtn.addEventListener('click', () => {
        const payload = { version: 2, workflows: getEffectiveWorkflows(settings) };
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        const d = new Date();
        const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        a.download = `flashback-actions-${stamp}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast('Exported actions JSON');
    });

    importWorkflowsBtn.addEventListener('click', () => importWorkflowsFile.click());
    importWorkflowsFile.addEventListener('change', async () => {
        const file = importWorkflowsFile.files?.[0];
        if (!file) return;
        try {
            const text = await file.text();
            if (text.length > 512 * 1024) throw new Error('File too large (max 512 KB)');
            const parsed = JSON.parse(text);
            const rawArr = Array.isArray(parsed) ? parsed : parsed?.workflows;
            if (!Array.isArray(rawArr)) throw new Error('Expected a JSON array or { workflows: [...] }');
            const clean = sanitizeWorkflowList(rawArr);
            settings = await saveSettings({ workflows: clean });
            closeWorkflowEditor();
            renderWorkflows();
            toast(`Imported ${clean.length} action${clean.length === 1 ? '' : 's'} (replaced previous list)`);
        } catch (err) {
            toast(`Import failed: ${err.message}`);
        } finally {
            importWorkflowsFile.value = '';
        }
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
        const d = new Date();
        const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        a.download = `flashback-backup-${stamp}.json`;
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
