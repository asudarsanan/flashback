// Deterministic, zero-AI user-definable tab workflows (Custom Actions).
// Every workflow compiles into concrete, previewable actions against live tabs
// and saves an automatic local undo snapshot before closing tabs.

import { getApi, callApi } from './browser.js';
import { detectDuplicateTabs } from './search.js';
import { saveWorkspace } from './workspaces.js';
import { extractDomain, truncate, isSafeNavigableUrl } from './utils.js';

export const ALLOWED_GROUP_COLORS = [
    'grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange',
];

export const STEP_DEFINITIONS = {
    group_by_domain: { label: 'Group tabs by domain', category: 'Group', fields: ['scope', 'minTabs', 'exceptDomains'] },
    group_matching: { label: 'Group matching tabs', category: 'Group', fields: ['scope', 'domains', 'keywords', 'exceptDomains', 'title', 'color'] },
    ungroup_all: { label: 'Ungroup all tabs (keep open)', category: 'Group', fields: ['scope'] },
    collapse_all_groups: { label: 'Collapse all tab groups', category: 'Group', fields: [] },
    expand_all_groups: { label: 'Expand all tab groups', category: 'Group', fields: [] },
    close_matching: { label: 'Close matching tabs', category: 'Close', danger: true, fields: ['scope', 'domains', 'keywords', 'exceptDomains', 'protectPinned', 'protectActive'] },
    close_all_groups: { label: 'Close all grouped tabs', category: 'Close', danger: true, fields: ['scope', 'protectPinned', 'protectActive'] },
    close_duplicates: { label: 'Close duplicate tabs', category: 'Close', danger: true, fields: ['scope', 'protectPinned', 'protectActive'] },
    close_others: { label: 'Close other tabs', category: 'Close', danger: true, fields: ['exceptDomains', 'protectPinned'] },
    close_right: { label: 'Close tabs to the right', category: 'Close', danger: true, fields: ['exceptDomains', 'protectPinned'] },
    close_left: { label: 'Close tabs to the left', category: 'Close', danger: true, fields: ['exceptDomains', 'protectPinned'] },
    mute_audible: { label: 'Mute all audible tabs', category: 'Audio & Pin', fields: ['scope', 'exceptDomains'] },
    unmute_all: { label: 'Unmute all muted tabs', category: 'Audio & Pin', fields: ['scope'] },
    pin_matching: { label: 'Pin matching tabs', category: 'Audio & Pin', fields: ['scope', 'domains', 'keywords', 'exceptDomains'] },
    unpin_all: { label: 'Unpin all tabs', category: 'Audio & Pin', fields: ['scope'] },
    move_matching_to_window: { label: 'Move matching tabs to new window', category: 'Windows', fields: ['scope', 'domains', 'keywords', 'exceptDomains'] },
    save_workspace: { label: 'Save tabs as workspace', category: 'Windows', fields: ['scope', 'domains', 'keywords', 'name'] },
};

export const ALLOWED_STEP_TYPES = new Set(Object.keys(STEP_DEFINITIONS));

export const DEFAULT_WORKFLOWS = [
    {
        id: 'group-by-domain',
        name: 'Group by Domain',
        trigger: 'group',
        description: 'Group every domain with 2+ open tabs in the current window',
        confirm: 'preview',
        enabled: true,
        steps: [
            { type: 'group_by_domain', scope: 'current_window', minTabs: 2, exceptDomains: [] },
        ],
    },
    {
        id: 'close-all-groups',
        name: 'Close All Groups',
        trigger: 'closegroups',
        description: 'Close tabs inside every tab group (saves undo snapshot)',
        confirm: 'preview',
        enabled: true,
        steps: [
            { type: 'close_all_groups', scope: 'current_window', protectPinned: true, protectActive: true },
        ],
    },
    {
        id: 'ungroup-all',
        name: 'Ungroup All',
        trigger: 'ungroup',
        description: 'Remove all tab groups while keeping every tab open',
        confirm: 'preview',
        enabled: true,
        steps: [
            { type: 'ungroup_all', scope: 'current_window' },
        ],
    },
    {
        id: 'collapse-groups',
        name: 'Collapse All Groups',
        trigger: 'collapse',
        description: 'Collapse every tab group in one step',
        confirm: 'instant',
        enabled: true,
        steps: [
            { type: 'collapse_all_groups' },
        ],
    },
    {
        id: 'expand-groups',
        name: 'Expand All Groups',
        trigger: 'expand',
        description: 'Expand every collapsed tab group',
        confirm: 'instant',
        enabled: true,
        steps: [
            { type: 'expand_all_groups' },
        ],
    },
    {
        id: 'focus-mode',
        name: 'Focus Mode',
        trigger: 'focus',
        description: 'Mute noise, close distraction sites, and group remaining tabs by domain',
        confirm: 'preview',
        enabled: true,
        steps: [
            { type: 'mute_audible', scope: 'all_windows', exceptDomains: ['meet.google.com', 'zoom.us'] },
            { type: 'close_matching', scope: 'current_window', domains: ['youtube.com', 'reddit.com', 'x.com', 'twitter.com'], keywords: [], exceptDomains: [], protectPinned: true, protectActive: true },
            { type: 'group_by_domain', scope: 'current_window', minTabs: 2, exceptDomains: [] },
        ],
    },
    {
        id: 'clean-dupes',
        name: 'Clean Duplicates',
        trigger: 'dedupe',
        description: 'Close duplicate tabs across all windows (keeps active & pinned)',
        confirm: 'preview',
        enabled: true,
        steps: [
            { type: 'close_duplicates', scope: 'all_windows', protectPinned: true, protectActive: true },
        ],
    },
    {
        id: 'mute-noisy',
        name: 'Mute Noisy Tabs',
        trigger: 'mute',
        description: 'Mute all tabs playing audio except meeting calls',
        confirm: 'instant',
        enabled: true,
        steps: [
            { type: 'mute_audible', scope: 'all_windows', exceptDomains: ['meet.google.com', 'zoom.us'] },
        ],
    },
    {
        id: 'close-right',
        name: 'Close Tabs to the Right',
        trigger: 'closeright',
        description: 'Close unpinned tabs to the right of the active tab',
        confirm: 'preview',
        enabled: true,
        steps: [
            { type: 'close_right', exceptDomains: [], protectPinned: true },
        ],
    },
    {
        id: 'end-of-day',
        name: 'End of Day',
        trigger: 'eod',
        description: 'Save current window as a workspace, dedupe, and close other tabs',
        confirm: 'preview',
        enabled: true,
        steps: [
            { type: 'save_workspace', scope: 'current_window', domains: [], keywords: [], name: 'End of Day' },
            { type: 'close_duplicates', scope: 'current_window', protectPinned: true, protectActive: true },
            { type: 'close_others', exceptDomains: [], protectPinned: true },
        ],
    },
];

function cleanStringList(input, { lower = true, max = 30 } = {}) {
    const arr = Array.isArray(input)
        ? input
        : typeof input === 'string'
            ? input.split(/[,\n]+/)
            : [];
    const seen = new Set();
    const out = [];
    for (const raw of arr) {
        let item = String(raw || '').trim();
        if (lower) item = item.toLowerCase().replace(/^www\./, '');
        if (!item || seen.has(item)) continue;
        seen.add(item);
        out.push(truncate(item, 64));
        if (out.length >= max) break;
    }
    return out;
}

export function sanitizeTrigger(raw) {
    return String(raw || '')
        .trim()
        .toLowerCase()
        .replace(/^\/+/, '')
        .replace(/[^a-z0-9_-]+/g, '')
        .slice(0, 24);
}

export function sanitizeStep(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const type = String(raw.type || '').trim();
    if (!ALLOWED_STEP_TYPES.has(type)) return null;

    const scope = raw.scope === 'all_windows' ? 'all_windows' : 'current_window';
    const def = STEP_DEFINITIONS[type];
    const step = { type };

    if (def.fields.includes('scope')) step.scope = scope;
    if (def.fields.includes('domains')) step.domains = cleanStringList(raw.domains);
    if (def.fields.includes('keywords')) step.keywords = cleanStringList(raw.keywords);
    if (def.fields.includes('exceptDomains')) step.exceptDomains = cleanStringList(raw.exceptDomains);
    if (def.fields.includes('protectPinned')) step.protectPinned = raw.protectPinned !== false;
    if (def.fields.includes('protectActive')) step.protectActive = raw.protectActive !== false;
    if (def.fields.includes('minTabs')) {
        const n = Number(raw.minTabs);
        step.minTabs = Number.isInteger(n) ? Math.min(20, Math.max(2, n)) : 2;
    }
    if (def.fields.includes('title')) {
        step.title = truncate(String(raw.title || '').trim() || 'Group', 32);
    }
    if (def.fields.includes('color')) {
        const c = String(raw.color || '').toLowerCase();
        const norm = c === 'gray' ? 'grey' : c;
        step.color = ALLOWED_GROUP_COLORS.includes(norm) ? norm : 'blue';
    }
    if (def.fields.includes('name')) {
        step.name = truncate(String(raw.name || '').trim() || 'Workspace', 48);
    }
    return step;
}

export function sanitizeWorkflow(raw, fallbackIdx = 0) {
    if (!raw || typeof raw !== 'object') return null;
    const name = truncate(String(raw.name || '').trim(), 48);
    if (!name) return null;

    const steps = (Array.isArray(raw.steps) ? raw.steps : [])
        .map(sanitizeStep)
        .filter(Boolean)
        .slice(0, 12);
    if (steps.length === 0) return null;

    const rawId = String(raw.id || '').trim().replace(/[^a-zA-Z0-9_-]+/g, '');
    const id = rawId || `wf-${Date.now().toString(36)}-${fallbackIdx}`;
    const trigger = sanitizeTrigger(raw.trigger || name.toLowerCase().replace(/\s+/g, ''));

    return {
        id,
        name,
        trigger,
        description: truncate(String(raw.description || '').trim(), 120),
        confirm: raw.confirm === 'instant' ? 'instant' : 'preview',
        enabled: raw.enabled !== false,
        steps,
    };
}

export function sanitizeWorkflowList(rawList) {
    if (!Array.isArray(rawList)) return structuredClone(DEFAULT_WORKFLOWS);
    const seenIds = new Set();
    const out = [];
    rawList.forEach((raw, idx) => {
        const clean = sanitizeWorkflow(raw, idx);
        if (!clean) return;
        let id = clean.id;
        if (seenIds.has(id)) id = `${id}-${idx}`;
        seenIds.add(id);
        out.push({ ...clean, id });
    });
    return out;
}

function formatLocalDate(date = new Date()) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function formatLocalTime(date = new Date()) {
    const hh = String(date.getHours()).padStart(2, '0');
    const mm = String(date.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
}

function hasMatchFilter(step) {
    return (Array.isArray(step.domains) && step.domains.length > 0)
        || (Array.isArray(step.keywords) && step.keywords.length > 0);
}

export function makeUniqueTrigger(rawBase, existingWorkflows = []) {
    const base = sanitizeTrigger(rawBase) || 'action';
    const used = new Set((existingWorkflows || []).map((w) => (w.trigger || '').toLowerCase()).filter(Boolean));
    if (!used.has(base)) return base;
    let n = 2;
    while (used.has(`${base}${n}`.slice(0, 24))) n++;
    return `${base}${n}`.slice(0, 24);
}

function titleCase(str) {
    return (str || '')
        .trim()
        .split(/\s+/)
        .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
        .join(' ');
}

function pickColorForName(name) {
    const lower = (name || '').toLowerCase();
    if (/dev|code|git|doc|api|work|stack/.test(lower)) return 'blue';
    if (/music|audio|video|watch|media|youtube/.test(lower)) return 'red';
    if (/shop|buy|cart|finance|bill/.test(lower)) return 'green';
    if (/read|news|blog|research|learn|mdn/.test(lower)) return 'purple';
    if (/travel|trip|flight|map/.test(lower)) return 'orange';
    if (/social|chat|mail|slack|meet/.test(lower)) return 'cyan';
    return 'blue';
}

function getScopedTabs(liveTabs, scope) {
    const preferredActive = liveTabs.find((t) => t.active && t._currentWindow)
        || liveTabs.find((t) => t.active);
    if (scope === 'all_windows' || !preferredActive || preferredActive.windowId == null) {
        return { activeTab: preferredActive || null, tabs: liveTabs };
    }
    return {
        activeTab: preferredActive,
        tabs: liveTabs.filter((t) => t.windowId === preferredActive.windowId),
    };
}

function domainMatches(url, domains) {
    if (!domains || domains.length === 0) return false;
    const host = extractDomain(url);
    if (!host) return false;
    return domains.some((d) => host === d || host.endsWith(`.${d}`));
}

function tabMatchesCriteria(tab, { domains = [], keywords = [], exceptDomains = [] } = {}) {
    if (exceptDomains.length > 0 && domainMatches(tab.url, exceptDomains)) return false;
    const hasFilter = domains.length > 0 || keywords.length > 0;
    if (!hasFilter) return true;
    if (domains.length > 0 && domainMatches(tab.url, domains)) return true;
    if (keywords.length > 0) {
        const hay = `${tab.title || ''} ${extractDomain(tab.url)} ${tab.url || ''}`.toLowerCase();
        if (keywords.some((kw) => hay.includes(kw))) return true;
    }
    return false;
}

function filterProtected(tabs, { protectPinned = true, protectActive = true } = {}, warnings = []) {
    const kept = [];
    let skipped = 0;
    for (const tab of tabs) {
        if ((protectPinned && tab.pinned) || (protectActive && tab.active)) {
            skipped++;
            continue;
        }
        kept.push(tab);
    }
    if (skipped > 0) {
        warnings.push(`Protected ${skipped} pinned/active tab${skipped === 1 ? '' : 's'}`);
    }
    return kept;
}

/**
 * Compiles a workflow against live tabs into concrete, preview-ready actions
 * without performing any mutations.
 */
export function planWorkflow(workflow, liveTabs = [], liveGroups = []) {
    if (!workflow || !Array.isArray(workflow.steps)) {
        return { workflow: null, summary: 'Invalid workflow', actions: [], warnings: [] };
    }

    const validTabs = (liveTabs || []).filter((t) => t && Number.isInteger(t.id));
    const actions = [];
    const warnings = [];
    const seenCloseIds = new Set();

    for (const rawStep of workflow.steps) {
        const step = sanitizeStep(rawStep);
        if (!step) continue;

        const { activeTab, tabs: scopedTabs } = getScopedTabs(validTabs, step.scope || 'current_window');

        if (step.type === 'group_by_domain') {
            const minTabs = step.minTabs || 2;
            const byWinDomain = new Map();
            for (const tab of scopedTabs) {
                if (seenCloseIds.has(tab.id)) continue;
                if (step.exceptDomains?.length && domainMatches(tab.url, step.exceptDomains)) continue;
                const domain = extractDomain(tab.url);
                if (!domain) continue;
                const key = `${tab.windowId ?? 'd'}::${domain}`;
                if (!byWinDomain.has(key)) byWinDomain.set(key, { domain, tabIds: [] });
                byWinDomain.get(key).tabIds.push(tab.id);
            }
            for (const { domain, tabIds } of byWinDomain.values()) {
                if (tabIds.length < minTabs) continue;
                const label = titleCase(domain.replace(/\.(com|org|net|io|dev|co|app|in)$/i, '').replace(/[-_.]/g, ' '));
                actions.push({
                    type: 'group_tabs',
                    tabIds,
                    title: truncate(label || domain, 32),
                    color: pickColorForName(domain),
                });
            }
            continue;
        }

        if (step.type === 'group_matching') {
            if (!hasMatchFilter(step)) {
                warnings.push('Skipped "Group matching" step with no domains or keywords');
                continue;
            }
            const matched = scopedTabs.filter((t) => !seenCloseIds.has(t.id) && tabMatchesCriteria(t, step));
            if (matched.length > 0) {
                actions.push({
                    type: 'group_tabs',
                    tabIds: matched.map((t) => t.id),
                    title: step.title || 'Group',
                    color: step.color || pickColorForName(step.title),
                });
            }
            continue;
        }

        if (step.type === 'ungroup_all') {
            const grouped = scopedTabs.filter((t) => !seenCloseIds.has(t.id) && typeof t.groupId === 'number' && t.groupId >= 0);
            if (grouped.length > 0) {
                actions.push({ type: 'ungroup_tabs', tabIds: grouped.map((t) => t.id) });
            }
            continue;
        }

        if (step.type === 'collapse_all_groups' || step.type === 'expand_all_groups') {
            const collapse = step.type === 'collapse_all_groups';
            const groupIds = (liveGroups || [])
                .filter((g) => g && Number.isInteger(g.id) && Boolean(g.collapsed) !== collapse)
                .map((g) => g.id);
            if (groupIds.length > 0) {
                actions.push({
                    type: collapse ? 'collapse_groups' : 'expand_groups',
                    groupIds,
                });
            }
            continue;
        }

        if (step.type === 'close_matching') {
            if (!hasMatchFilter(step)) {
                warnings.push('Skipped "Close matching" step with no domains or keywords');
                continue;
            }
            const matched = scopedTabs.filter((t) => tabMatchesCriteria(t, step));
            const closable = filterProtected(matched, step, warnings)
                .map((t) => t.id)
                .filter((id) => !seenCloseIds.has(id));
            if (closable.length > 0) {
                closable.forEach((id) => seenCloseIds.add(id));
                actions.push({ type: 'close_tabs', tabIds: closable, reason: workflow.name });
            }
            continue;
        }

        if (step.type === 'close_all_groups') {
            const grouped = scopedTabs.filter((t) => typeof t.groupId === 'number' && t.groupId >= 0);
            const closable = filterProtected(grouped, step, warnings)
                .map((t) => t.id)
                .filter((id) => !seenCloseIds.has(id));
            if (closable.length > 0) {
                closable.forEach((id) => seenCloseIds.add(id));
                actions.push({ type: 'close_tabs', tabIds: closable, reason: 'All grouped tabs' });
            }
            continue;
        }

        if (step.type === 'close_duplicates') {
            const dupes = detectDuplicateTabs(scopedTabs);
            const extras = dupes.flatMap((d) => d.extras);
            const closable = filterProtected(extras, step, warnings)
                .map((t) => t.id)
                .filter((id) => !seenCloseIds.has(id));
            if (closable.length > 0) {
                closable.forEach((id) => seenCloseIds.add(id));
                actions.push({ type: 'close_tabs', tabIds: closable, reason: `${dupes.length} duplicate URL${dupes.length === 1 ? '' : 's'}` });
            }
            continue;
        }

        if (step.type === 'close_others') {
            const { tabs: winTabs, activeTab: cur } = getScopedTabs(validTabs, 'current_window');
            const anchorLabel = cur ? truncate(extractDomain(cur.url) || cur.title || 'active tab', 24) : '';
            const candidates = winTabs.filter(
                (t) => (!cur || t.id !== cur.id) && !(step.exceptDomains?.length && domainMatches(t.url, step.exceptDomains))
            );
            const closable = filterProtected(candidates, { protectPinned: step.protectPinned, protectActive: true }, warnings)
                .map((t) => t.id)
                .filter((id) => !seenCloseIds.has(id));
            if (closable.length > 0) {
                closable.forEach((id) => seenCloseIds.add(id));
                actions.push({ type: 'close_tabs', tabIds: closable, reason: anchorLabel ? `Other than ${anchorLabel}` : 'Other tabs' });
            }
            continue;
        }

        if (step.type === 'close_right' || step.type === 'close_left') {
            const { tabs: winTabs, activeTab: cur } = getScopedTabs(validTabs, 'current_window');
            if (!cur || typeof cur.index !== 'number') {
                warnings.push('Cannot determine active tab position');
                continue;
            }
            const anchorLabel = truncate(extractDomain(cur.url) || cur.title || 'active tab', 24);
            const candidates = winTabs.filter((t) => {
                if (typeof t.index !== 'number') return false;
                if (step.type === 'close_right' ? t.index <= cur.index : t.index >= cur.index) return false;
                if (step.exceptDomains?.length && domainMatches(t.url, step.exceptDomains)) return false;
                return true;
            });
            const closable = filterProtected(candidates, { protectPinned: step.protectPinned, protectActive: true }, warnings)
                .map((t) => t.id)
                .filter((id) => !seenCloseIds.has(id));
            if (closable.length > 0) {
                closable.forEach((id) => seenCloseIds.add(id));
                actions.push({
                    type: 'close_tabs',
                    tabIds: closable,
                    reason: step.type === 'close_right' ? `Right of ${anchorLabel}` : `Left of ${anchorLabel}`,
                });
            }
            continue;
        }

        if (step.type === 'mute_audible') {
            const matched = scopedTabs.filter(
                (t) => !seenCloseIds.has(t.id) && t.audible && !(t.mutedInfo?.muted ?? t.muted) && !(step.exceptDomains?.length && domainMatches(t.url, step.exceptDomains))
            );
            if (matched.length > 0) {
                actions.push({ type: 'mute_tabs', tabIds: matched.map((t) => t.id) });
            }
            continue;
        }

        if (step.type === 'unmute_all') {
            const matched = scopedTabs.filter((t) => !seenCloseIds.has(t.id) && Boolean(t.mutedInfo?.muted ?? t.muted));
            if (matched.length > 0) {
                actions.push({ type: 'unmute_tabs', tabIds: matched.map((t) => t.id) });
            }
            continue;
        }

        if (step.type === 'pin_matching') {
            if (!hasMatchFilter(step)) {
                warnings.push('Skipped "Pin matching" step with no domains or keywords');
                continue;
            }
            const matched = scopedTabs.filter((t) => !seenCloseIds.has(t.id) && !t.pinned && tabMatchesCriteria(t, step));
            if (matched.length > 0) {
                actions.push({ type: 'pin_tabs', tabIds: matched.map((t) => t.id) });
            }
            continue;
        }

        if (step.type === 'unpin_all') {
            const matched = scopedTabs.filter((t) => !seenCloseIds.has(t.id) && Boolean(t.pinned));
            if (matched.length > 0) {
                actions.push({ type: 'unpin_tabs', tabIds: matched.map((t) => t.id) });
            }
            continue;
        }

        if (step.type === 'move_matching_to_window') {
            if (!hasMatchFilter(step)) {
                warnings.push('Skipped "Move matching" step with no domains or keywords');
                continue;
            }
            const matched = scopedTabs.filter((t) => !seenCloseIds.has(t.id) && tabMatchesCriteria(t, step));
            if (matched.length > 0) {
                actions.push({ type: 'move_to_window', tabIds: matched.map((t) => t.id) });
            }
            continue;
        }

        if (step.type === 'save_workspace') {
            const matched = scopedTabs.filter((t) => tabMatchesCriteria(t, step) && isSafeNavigableUrl(t.url));
            if (matched.length > 0) {
                const stamp = formatLocalDate();
                const wsName = step.name === 'End of Day' ? `EOD ${stamp}` : (step.name || `Workspace ${stamp}`);
                actions.push({ type: 'save_workspace', tabIds: matched.map((t) => t.id), name: wsName });
            }
            continue;
        }

        void activeTab;
    }

    const summary = actions.length > 0
        ? `${workflow.name} (${actions.length} action${actions.length === 1 ? '' : 's'})`
        : `${workflow.name}: nothing to change`;

    return { workflow, summary, actions, warnings };
}

export function describeAction(action, liveTabs = []) {
    const byId = new Map((liveTabs || []).map((t) => [t.id, t]));
    const sample = (ids) => {
        const names = (ids || [])
            .slice(0, 3)
            .map((id) => extractDomain(byId.get(id)?.url) || truncate(byId.get(id)?.title || '', 18))
            .filter(Boolean);
        const extra = Math.max(0, (ids?.length || 0) - names.length);
        return extra > 0 ? `${names.join(', ')} +${extra} more` : names.join(', ');
    };

    switch (action.type) {
        case 'group_tabs':
            return {
                title: `Group ${action.tabIds.length} tab${action.tabIds.length === 1 ? '' : 's'} as "${action.title}" (${action.color})`,
                subtitle: sample(action.tabIds),
                danger: false,
            };
        case 'ungroup_tabs':
            return {
                title: `Ungroup ${action.tabIds.length} tab${action.tabIds.length === 1 ? '' : 's'} (keeps tabs open)`,
                subtitle: sample(action.tabIds),
                danger: false,
            };
        case 'collapse_groups':
            return { title: `Collapse ${action.groupIds.length} tab group${action.groupIds.length === 1 ? '' : 's'}`, subtitle: '', danger: false };
        case 'expand_groups':
            return { title: `Expand ${action.groupIds.length} tab group${action.groupIds.length === 1 ? '' : 's'}`, subtitle: '', danger: false };
        case 'close_tabs': {
            const hasSavable = action.tabIds.some((id) => isSafeNavigableUrl(byId.get(id)?.url));
            const undoLabel = hasSavable ? ' (saves undo snapshot)' : '';
            return {
                title: `Close ${action.tabIds.length} tab${action.tabIds.length === 1 ? '' : 's'}${undoLabel}`,
                subtitle: action.reason ? `${action.reason} · ${sample(action.tabIds)}` : sample(action.tabIds),
                danger: true,
            };
        }
        case 'mute_tabs':
            return { title: `Mute ${action.tabIds.length} tab${action.tabIds.length === 1 ? '' : 's'}`, subtitle: sample(action.tabIds), danger: false };
        case 'unmute_tabs':
            return { title: `Unmute ${action.tabIds.length} tab${action.tabIds.length === 1 ? '' : 's'}`, subtitle: sample(action.tabIds), danger: false };
        case 'pin_tabs':
            return { title: `Pin ${action.tabIds.length} tab${action.tabIds.length === 1 ? '' : 's'}`, subtitle: sample(action.tabIds), danger: false };
        case 'unpin_tabs':
            return { title: `Unpin ${action.tabIds.length} tab${action.tabIds.length === 1 ? '' : 's'}`, subtitle: sample(action.tabIds), danger: false };
        case 'move_to_window':
            return { title: `Move ${action.tabIds.length} tab${action.tabIds.length === 1 ? '' : 's'} to new window`, subtitle: sample(action.tabIds), danger: false };
        case 'save_workspace':
            return { title: `Save ${action.tabIds.length} tab${action.tabIds.length === 1 ? '' : 's'} as workspace "${action.name}"`, subtitle: sample(action.tabIds), danger: false };
        default:
            return { title: action.type, subtitle: '', danger: false };
    }
}

export async function executeWorkflowPlan(actions = [], liveTabsInput = null, workflowName = 'Action') {
    const api = getApi();
    const liveTabs = liveTabsInput || (api?.tabs?.query ? await callApi(api.tabs.query.bind(api.tabs), {}) : []);
    const byId = new Map((liveTabs || []).map((t) => [t.id, t]));
    const results = [];
    const closingSnapshotTabs = [];
    let undoWorkspace = null;

    // Collect all tabs scheduled to close so one clean undo snapshot restores everything
    for (const action of actions) {
        if (action.type === 'close_tabs') {
            for (const id of action.tabIds) {
                const t = byId.get(id);
                if (t && isSafeNavigableUrl(t.url)) closingSnapshotTabs.push(t);
            }
        }
    }
    if (closingSnapshotTabs.length > 0) {
        const stamp = formatLocalTime();
        undoWorkspace = await saveWorkspace(`Undo ${truncate(workflowName, 24)} ${stamp}`, closingSnapshotTabs).catch(() => null);
    }

    const removedIds = new Set();

    for (const action of actions) {
        if (action.type === 'save_workspace') {
            const subset = action.tabIds.map((id) => byId.get(id)).filter(Boolean);
            const ws = await saveWorkspace(action.name, subset);
            results.push(`Saved "${ws.name}" (${ws.tabs.length} tabs)`);
            continue;
        }

        if (action.type === 'group_tabs') {
            if (api?.tabs?.group) {
                const buckets = new Map();
                for (const id of action.tabIds) {
                    if (removedIds.has(id)) continue;
                    const tab = byId.get(id);
                    if (!tab) continue;
                    const winKey = tab.windowId != null ? tab.windowId : 'default';
                    if (!buckets.has(winKey)) buckets.set(winKey, []);
                    buckets.get(winKey).push(id);
                }
                let grouped = 0;
                for (const ids of buckets.values()) {
                    const groupId = await callApi(api.tabs.group.bind(api.tabs), { tabIds: ids });
                    if (api?.tabGroups?.update && groupId != null) {
                        await callApi(api.tabGroups.update.bind(api.tabGroups), groupId, {
                            title: action.title,
                            color: action.color,
                        });
                    }
                    grouped += ids.length;
                }
                results.push(`Grouped ${grouped} tab${grouped === 1 ? '' : 's'} as "${action.title}"`);
            } else {
                results.push('Tab groups API unavailable');
            }
            continue;
        }

        if (action.type === 'ungroup_tabs') {
            const ids = action.tabIds.filter((id) => !removedIds.has(id));
            if (ids.length === 0) continue;
            if (api?.tabs?.ungroup) {
                await callApi(api.tabs.ungroup.bind(api.tabs), ids);
                results.push(`Ungrouped ${ids.length} tab${ids.length === 1 ? '' : 's'}`);
            } else {
                results.push('Tab groups API unavailable');
            }
            continue;
        }

        if (action.type === 'collapse_groups' || action.type === 'expand_groups') {
            const collapsed = action.type === 'collapse_groups';
            if (api?.tabGroups?.update) {
                for (const gid of action.groupIds) {
                    await callApi(api.tabGroups.update.bind(api.tabGroups), gid, { collapsed });
                }
                results.push(`${collapsed ? 'Collapsed' : 'Expanded'} ${action.groupIds.length} group${action.groupIds.length === 1 ? '' : 's'}`);
            } else {
                results.push('Tab groups API unavailable');
            }
            continue;
        }

        if (action.type === 'close_tabs') {
            const ids = action.tabIds.filter((id) => !removedIds.has(id));
            if (ids.length === 0) continue;
            if (api?.tabs?.remove) {
                await callApi(api.tabs.remove.bind(api.tabs), ids);
            }
            ids.forEach((id) => removedIds.add(id));
            results.push(`Closed ${ids.length} tab${ids.length === 1 ? '' : 's'}`);
            continue;
        }

        if (action.type === 'mute_tabs' || action.type === 'unmute_tabs') {
            const muted = action.type === 'mute_tabs';
            const ids = action.tabIds.filter((id) => !removedIds.has(id));
            for (const id of ids) {
                if (api?.tabs?.update) await callApi(api.tabs.update.bind(api.tabs), id, { muted });
            }
            if (ids.length > 0) results.push(`${muted ? 'Muted' : 'Unmuted'} ${ids.length} tab${ids.length === 1 ? '' : 's'}`);
            continue;
        }

        if (action.type === 'pin_tabs' || action.type === 'unpin_tabs') {
            const pinned = action.type === 'pin_tabs';
            const ids = action.tabIds.filter((id) => !removedIds.has(id));
            for (const id of ids) {
                if (api?.tabs?.update) await callApi(api.tabs.update.bind(api.tabs), id, { pinned });
            }
            if (ids.length > 0) results.push(`${pinned ? 'Pinned' : 'Unpinned'} ${ids.length} tab${ids.length === 1 ? '' : 's'}`);
            continue;
        }

        if (action.type === 'move_to_window') {
            const ids = action.tabIds.filter((id) => !removedIds.has(id));
            if (api?.windows?.create && ids.length > 0) {
                const [first, ...rest] = ids;
                const win = await callApi(api.windows.create.bind(api.windows), { tabId: first, focused: true });
                if (rest.length > 0 && win?.id != null && api?.tabs?.move) {
                    await callApi(api.tabs.move.bind(api.tabs), rest, { windowId: win.id, index: -1 });
                }
                results.push(`Moved ${ids.length} tab${ids.length === 1 ? '' : 's'} to new window`);
            }
        }
    }

    return {
        results,
        undoWorkspace,
        summary: results.join(' · ') || 'Done',
    };
}

export function findWorkflows(workflows = [], query = '') {
    const enabled = (workflows || []).filter((w) => w && w.enabled !== false);
    const q = (query || '').trim().toLowerCase().replace(/^\/+/, '');
    if (!q) return enabled;
    return enabled.filter(
        (w) =>
            (w.trigger || '').toLowerCase() === q ||
            (w.trigger || '').toLowerCase().includes(q) ||
            (w.name || '').toLowerCase().includes(q) ||
            (w.description || '').toLowerCase().includes(q)
    );
}

/**
 * Surfaces matching workflows directly in unified search when the user types
 * a trigger alias (exact match) or workflow name (>= 3 chars).
 */
export function matchWorkflowsForUnifiedSearch(workflows = [], rawQuery = '') {
    const q = (rawQuery || '').trim().toLowerCase();
    if (!q || q.startsWith('/') || q.startsWith('=')) return [];
    const enabled = (workflows || []).filter((w) => w && w.enabled !== false);
    return enabled
        .filter((w) => {
            const trigger = (w.trigger || '').toLowerCase();
            const name = (w.name || '').toLowerCase();
            if (trigger && trigger === q) return true;
            if (q.length >= 3 && trigger && trigger.startsWith(q)) return true;
            if (q.length >= 4 && name.includes(q)) return true;
            return false;
        })
        .slice(0, 2);
}

export function formatWorkflowMeta(workflow) {
    const stepCount = Array.isArray(workflow?.steps) ? workflow.steps.length : 0;
    const triggerPart = workflow?.trigger ? `/${workflow.trigger} · ` : '';
    const modePart = workflow?.confirm === 'instant' ? 'instant' : 'preview';
    return `${triggerPart}${stepCount} step${stepCount === 1 ? '' : 's'} · ${modePart}`;
}

export function getEffectiveWorkflows(settings) {
    if (Array.isArray(settings?.workflows)) {
        return sanitizeWorkflowList(settings.workflows);
    }
    return structuredClone(DEFAULT_WORKFLOWS);
}
