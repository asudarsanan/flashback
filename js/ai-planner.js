// Safe local AI action planner, deterministic fast-path, strict validator,
// inline preview formatter, and undo-backed executor for tab operations.

import { getApi, callApi } from './browser.js';
import { detectDuplicateTabs, damerauDistance } from './search.js';
import { saveWorkspace } from './workspaces.js';
import { extractDomain, truncate, isSafeNavigableUrl } from './utils.js';

export const ALLOWED_GROUP_COLORS = [
    'grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange',
];

export const ALLOWED_ACTION_TYPES = new Set([
    'group_tabs',
    'close_tabs',
    'mute_tabs',
    'unmute_tabs',
    'pin_tabs',
    'unpin_tabs',
    'move_to_window',
    'save_workspace',
    'dedupe_tabs',
]);

export const ACTION_PLAN_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    properties: {
        summary: { type: 'string' },
        actions: {
            type: 'array',
            items: {
                type: 'object',
                properties: {
                    type: {
                        type: 'string',
                        enum: [...ALLOWED_ACTION_TYPES],
                    },
                    tabIds: {
                        type: 'array',
                        items: { type: 'integer' },
                    },
                    title: { type: 'string' },
                    color: { type: 'string', enum: ALLOWED_GROUP_COLORS },
                    name: { type: 'string' },
                    reason: { type: 'string' },
                },
                required: ['type'],
            },
        },
    },
    required: ['actions'],
};

/**
 * Strips full URL paths/query strings/tokens before passing tab context to a model.
 */
export function sanitizeTabsForModel(tabs = []) {
    return (tabs || [])
        .filter((t) => t && Number.isInteger(t.id))
        .map((t) => ({
            id: t.id,
            title: truncate(t.title || '', 80),
            domain: extractDomain(t.url) || '',
            pinned: Boolean(t.pinned),
            active: Boolean(t.active),
            audible: Boolean(t.audible),
            muted: Boolean(t.mutedInfo?.muted ?? t.muted),
            groupId: typeof t.groupId === 'number' ? t.groupId : -1,
        }));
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
    if (/dev|code|git|doc|api|work/.test(lower)) return 'blue';
    if (/music|audio|video|watch|media|youtube/.test(lower)) return 'red';
    if (/shop|buy|cart|finance|bill/.test(lower)) return 'green';
    if (/read|news|blog|research|learn/.test(lower)) return 'purple';
    if (/travel|trip|flight|map/.test(lower)) return 'orange';
    if (/social|chat|mail|slack/.test(lower)) return 'cyan';
    return 'blue';
}

const VERB_ALIASES = {
    close: ['clode', 'clsoe', 'colse', 'clse', 'cls', 'cose', 'clos', 'cloxe', 'cloe', 'shut', 'kill', 'rm', 'remove', 'delete', 'del', 'quit', 'exit', 'dismiss'],
    group: ['grop', 'grp', 'gropu', 'groop', 'gruop', 'goup', 'gorup', 'groupe', 'bundle', 'collect', 'cluster'],
    mute: ['mte', 'muet', 'mut', 'mure', 'silence', 'quiet', 'hush', 'shush'],
    unmute: ['unmte', 'unmuet', 'unmut', 'unsilence'],
    pin: ['pni', 'pinn'],
    unpin: ['unpni', 'unpinn'],
    move: ['mv', 'mvoe', 'moev', 'detach', 'popout'],
    save: ['sv', 'svae', 'saev', 'bookmark', 'store', 'snapshot', 'backup'],
    dedupe: ['dedup', 'deduplicate', 'cleanup'],
};

const FUZZY_VERBS = ['close', 'group', 'unmute', 'unpin', 'dedupe'];

const VERB_ALIAS_LOOKUP = new Map();
for (const [canonical, aliases] of Object.entries(VERB_ALIASES)) {
    VERB_ALIAS_LOOKUP.set(canonical, canonical);
    for (const alias of aliases) {
        VERB_ALIAS_LOOKUP.set(alias, canonical);
    }
}

function normalizeVerbToken(word) {
    const lower = (word || '').toLowerCase();
    if (!lower) return word;
    const direct = VERB_ALIAS_LOOKUP.get(lower);
    if (direct) return direct;
    if (lower.length >= 5) {
        let best = null;
        let bestDist = 2;
        for (const verb of FUZZY_VERBS) {
            const dist = damerauDistance(lower, verb, 1);
            if (dist < bestDist) {
                bestDist = dist;
                best = verb;
            }
        }
        if (best) return best;
    }
    return lower;
}

function normalizeTabWord(word) {
    const lower = (word || '').toLowerCase();
    if (lower === 'tb' || lower === 'tba' || lower === 'taab' || lower === 'tabb' || lower === 'atb') return 'tab';
    if (lower === 'tbs' || lower === 'tbas' || lower === 'tabss' || lower === 'taabs' || lower === 'tabbs' || lower === 'atbs') return 'tabs';
    return word;
}

function normalizeInstruction(rawInstruction) {
    const original = (rawInstruction || '').trim();
    let cleaned = original
        .replace(/[.!?]+$/g, '')
        .replace(/^(?:(?:please|pls|plz|hey|just|can\s+you|could\s+you|would\s+you|i\s+want\s+to|help\s+me|let'?s)\s+)+/i, '')
        .replace(/\s+/g, ' ')
        .trim();

    if (!cleaned) return { normalized: '', corrected: false };

    const parts = cleaned.split(' ');
    const firstOrig = parts[0];
    const firstNorm = normalizeVerbToken(firstOrig);
    parts[0] = firstNorm;

    // Normalize obvious "tab"/"tabs" typos (avoid altering group names after "as"/"into"/"named"/"called")
    let afterGroupName = false;
    for (let i = 1; i < parts.length; i++) {
        const lower = parts[i].toLowerCase();
        if (lower === 'as' || lower === 'into' || lower === 'under' || lower === 'named' || lower === 'called') {
            afterGroupName = true;
            continue;
        }
        if (!afterGroupName) {
            parts[i] = normalizeTabWord(parts[i]);
        }
    }

    const normalized = parts.join(' ');
    const corrected = normalized.toLowerCase() !== original.replace(/[.!?]+$/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
    return { normalized, corrected };
}

function getCurrentWindowTabs(liveTabs) {
    const preferredActive = liveTabs.find((t) => t.active && t._currentWindow)
        || liveTabs.find((t) => t.active);
    if (!preferredActive) {
        return { activeTab: null, windowTabs: liveTabs };
    }
    const winId = preferredActive.windowId;
    const windowTabs = winId != null
        ? liveTabs.filter((t) => t.windowId === winId)
        : liveTabs;
    return { activeTab: preferredActive, windowTabs };
}

function matchSingleTermExact(hay, hayCompact, term) {
    return hay.includes(term) || hayCompact.includes(term.replace(/[-_\s]+/g, ''));
}

function matchSingleTermFuzzy(words, term) {
    if (term.length < 4) return false;
    const maxDist = term.length >= 7 ? 2 : 1;
    for (const word of words) {
        if (word.length < 3) continue;
        if (damerauDistance(term, word, maxDist) <= maxDist) return true;
        if (word.length > term.length && damerauDistance(term, word.slice(0, term.length), maxDist) <= maxDist) {
            return true;
        }
    }
    return false;
}

function matchTabsByKeyword(tabs, keyword, excludeKeyword = null) {
    const kw = (keyword || '').trim().toLowerCase();
    const ex = (excludeKeyword || '').trim().toLowerCase();
    if (!kw) return [];

    // Support comma/"and" separated keywords like "github and mdn"
    const terms = kw
        .split(/\s*(?:,|\band\b)\s*/i)
        .map((s) => s.replace(/^(?:my|the)\s+/i, '').trim())
        .filter(Boolean);

    const exTerms = ex
        ? ex.split(/\s*(?:,|\band\b)\s*/i).map((s) => s.replace(/^(?:my|the)\s+/i, '').trim()).filter(Boolean)
        : [];

    const exactMatches = tabs.filter((t) => {
        const hay = `${t.title || ''} ${extractDomain(t.url)} ${t.url || ''}`.toLowerCase();
        const hayCompact = hay.replace(/[-_\s]+/g, '');
        if (!terms.some((term) => matchSingleTermExact(hay, hayCompact, term))) return false;
        if (exTerms.some((term) => matchSingleTermExact(hay, hayCompact, term))) return false;
        return true;
    });

    if (exactMatches.length > 0) return exactMatches;

    // Fuzzy typo fallback (e.g. "close githbu tabs" -> github.com)
    return tabs.filter((t) => {
        const hay = `${t.title || ''} ${extractDomain(t.url)} ${t.url || ''}`.toLowerCase();
        const hayCompact = hay.replace(/[-_\s]+/g, '');
        const words = `${t.title || ''} ${extractDomain(t.url)}`.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
        if (!terms.some((term) => matchSingleTermExact(hay, hayCompact, term) || matchSingleTermFuzzy(words, term))) {
            return false;
        }
        if (exTerms.some((term) => matchSingleTermExact(hay, hayCompact, term))) return false;
        return true;
    });
}

function parseExceptClause(text) {
    const match = text.match(/\bexcept\s+(.+)$/i);
    if (!match) return { main: text.trim(), exclude: null };
    return {
        main: text.slice(0, match.index).trim(),
        exclude: match[1].trim(),
    };
}

function allowsProtected(instruction) {
    return /\b(including|even|also)\s+(pinned|active)|--force\b/i.test(instruction || '');
}

function attachMeta(plan, original, normalized, corrected) {
    if (!plan) return null;
    if (corrected && original) {
        return { ...plan, interpretedFrom: original, interpretedAs: normalized };
    }
    return plan;
}

const SEMANTIC_KEYWORD_GUARD = /\b(?:distract\w*|unused|old|irrelevant|stale|unneeded|boring|random|junk|clutter\w*|everything|by\s+topic|by\s+project|smart(?:ly)?|automatically)\b/i;

/**
 * Deterministic <5ms rule engine for clear, unambiguous tab instructions.
 * Handles common verb/tab typos, bare active-tab commands, relative closes,
 * domain auto-grouping, and fuzzy keyword fallback.
 * Returns { summary, actions, source: 'rules', ... } or null to fall back to an LLM.
 */
export function planDeterministic(rawInstruction, liveTabs = []) {
    const original = (rawInstruction || '').trim();
    if (!original) return null;

    const { normalized: instruction, corrected } = normalizeInstruction(original);
    if (!instruction) return null;

    const lower = instruction.toLowerCase();
    const allowProt = allowsProtected(instruction);
    const { main, exclude } = parseExceptClause(instruction);
    const { activeTab, windowTabs } = getCurrentWindowTabs(liveTabs);
    const wrap = (plan) => attachMeta(plan, original, instruction, corrected);

    // 1. Deduplicate
    if (/^(?:close|remove|clean(?:\s+up)?|dedupe)\s+(?:all\s+)?(?:dup(?:e|licate)s?(?:\s+tabs?)?)$/i.test(main)
        || /^dedupe(?:\s+(?:all\s+)?tabs?)?$/i.test(main)) {
        const dupes = detectDuplicateTabs(liveTabs);
        const count = dupes.reduce((sum, d) => sum + d.extras.length, 0);
        if (count === 0) {
            return wrap({ summary: 'No duplicate tabs found', actions: [], warnings: [], source: 'rules' });
        }
        return wrap(validateActionPlan(
            { summary: `Close ${count} duplicate tab${count === 1 ? '' : 's'}`, actions: [{ type: 'dedupe_tabs' }] },
            liveTabs,
            { allowProtected: allowProt, source: 'rules' }
        ));
    }

    // 2. Single active / current / this tab commands: "close tab", "clode tab", "mute this tab", "pin tab"
    const activeMatch = main.match(/^(close|mute|unmute|pin|unpin|move)\s+(?:(?:this|the|current|active)\s+)?tab(?:\s+(?:to|into)\s+(?:a\s+)?new\s+window)?$/i);
    if (activeMatch) {
        if (!activeTab) {
            return wrap({ summary: 'No active tab found', actions: [], warnings: [], source: 'rules' });
        }
        const verb = activeMatch[1].toLowerCase();
        if (verb === 'close') {
            return wrap(validateActionPlan(
                {
                    summary: `Close active tab (${truncate(activeTab.title || extractDomain(activeTab.url) || 'tab', 40)})`,
                    actions: [{ type: 'close_tabs', tabIds: [activeTab.id], reason: 'Active tab' }],
                },
                liveTabs,
                { allowProtected: allowProt, allowActive: true, source: 'rules' }
            ));
        }
        if (verb === 'move') {
            if (!/\bnew\s+window\b/i.test(main)) return null;
            return wrap(validateActionPlan(
                {
                    summary: 'Move active tab to a new window',
                    actions: [{ type: 'move_to_window', tabIds: [activeTab.id] }],
                },
                liveTabs,
                { allowProtected: allowProt, source: 'rules' }
            ));
        }
        const typeMap = {
            mute: 'mute_tabs',
            unmute: 'unmute_tabs',
            pin: 'pin_tabs',
            unpin: 'unpin_tabs',
        };
        const labelMap = {
            mute: 'Mute',
            unmute: 'Unmute',
            pin: 'Pin',
            unpin: 'Unpin',
        };
        return wrap(validateActionPlan(
            {
                summary: `${labelMap[verb]} active tab`,
                actions: [{ type: typeMap[verb], tabIds: [activeTab.id] }],
            },
            liveTabs,
            { allowProtected: allowProt, source: 'rules' }
        ));
    }

    // 3. Relative closes: "close other tabs", "close tabs to the right/left", "close all tabs except <kw>"
    if (/^close\s+(?:all\s+)?other(?:\s+tabs?)?$/i.test(main)) {
        const targets = windowTabs.filter((t) => (!activeTab || t.id !== activeTab.id) && (allowProt || !t.pinned));
        const filtered = exclude
            ? targets.filter((t) => {
                const hay = `${t.title || ''} ${extractDomain(t.url)} ${t.url || ''}`.toLowerCase();
                const hayCompact = hay.replace(/[-_\s]+/g, '');
                const exTerms = exclude.toLowerCase().split(/\s*(?:,|\band\b)\s*/i).map((s) => s.trim()).filter(Boolean);
                return !exTerms.some((term) => matchSingleTermExact(hay, hayCompact, term));
            })
            : targets;
        if (filtered.length === 0) {
            return wrap({ summary: 'No other tabs to close', actions: [], warnings: [], source: 'rules' });
        }
        return wrap(validateActionPlan(
            {
                summary: `Close ${filtered.length} other tab${filtered.length === 1 ? '' : 's'}`,
                actions: [{ type: 'close_tabs', tabIds: filtered.map((t) => t.id), reason: 'Other tabs' }],
            },
            liveTabs,
            { allowProtected: allowProt, source: 'rules' }
        ));
    }

    const sideMatch = main.match(/^close\s+(?:all\s+)?(?:tabs?\s+(?:to\s+the\s+|on\s+the\s+)?(right|left)|(right|left)\s+tabs?)$/i);
    if (sideMatch) {
        if (!activeTab || typeof activeTab.index !== 'number') {
            return wrap({ summary: 'Cannot determine tab positions', actions: [], warnings: [], source: 'rules' });
        }
        const side = (sideMatch[1] || sideMatch[2]).toLowerCase();
        const targets = windowTabs.filter((t) =>
            typeof t.index === 'number'
            && (side === 'right' ? t.index > activeTab.index : t.index < activeTab.index)
            && (allowProt || !t.pinned)
        );
        if (targets.length === 0) {
            return wrap({ summary: `No tabs to the ${side}`, actions: [], warnings: [], source: 'rules' });
        }
        return wrap(validateActionPlan(
            {
                summary: `Close ${targets.length} tab${targets.length === 1 ? '' : 's'} to the ${side}`,
                actions: [{ type: 'close_tabs', tabIds: targets.map((t) => t.id), reason: `To the ${side}` }],
            },
            liveTabs,
            { allowProtected: allowProt, source: 'rules' }
        ));
    }

    if (exclude && /^close\s+(?:all|every)(?:\s+tabs?)?$/i.test(main)) {
        const exTerms = exclude.toLowerCase().split(/\s*(?:,|\band\b)\s*/i).map((s) => s.replace(/^(?:my|the)\s+/i, '').trim()).filter(Boolean);
        const targets = windowTabs.filter((t) => {
            const hay = `${t.title || ''} ${extractDomain(t.url)} ${t.url || ''}`.toLowerCase();
            const hayCompact = hay.replace(/[-_\s]+/g, '');
            return !exTerms.some((term) => matchSingleTermExact(hay, hayCompact, term));
        });
        if (targets.length === 0) {
            return wrap({ summary: 'No matching tabs to close', actions: [], warnings: [], source: 'rules' });
        }
        return wrap(validateActionPlan(
            {
                summary: `Close ${targets.length} tab${targets.length === 1 ? '' : 's'} except "${exclude}"`,
                actions: [{ type: 'close_tabs', tabIds: targets.map((t) => t.id), reason: `Except "${exclude}"` }],
            },
            liveTabs,
            { allowProtected: allowProt, source: 'rules' }
        ));
    }

    // 4. Group all tabs by domain (zero LLM needed!)
    if (/^group\s+(?:(?:all|my|these|open)\s+)?(?:tabs?\s+)?by\s+(?:domain|site|host|website)$/i.test(main)) {
        const byDomain = new Map();
        for (const t of windowTabs) {
            const domain = extractDomain(t.url);
            if (!domain) continue;
            if (!byDomain.has(domain)) byDomain.set(domain, []);
            byDomain.get(domain).push(t.id);
        }
        const rawActions = [];
        for (const [domain, ids] of byDomain.entries()) {
            if (ids.length < 2) continue;
            const label = titleCase(domain.replace(/\.(com|org|net|io|dev|co|app)$/i, '').replace(/[-_.]/g, ' '));
            rawActions.push({
                type: 'group_tabs',
                tabIds: ids,
                title: truncate(label || domain, 32),
                color: pickColorForName(domain),
            });
        }
        if (rawActions.length === 0) {
            return wrap({ summary: 'No domains have 2+ tabs to group', actions: [], warnings: [], source: 'rules' });
        }
        return wrap(validateActionPlan(
            {
                summary: `Group tabs into ${rawActions.length} domain group${rawActions.length === 1 ? '' : 's'}`,
                actions: rawActions,
            },
            liveTabs,
            { allowProtected: allowProt, source: 'rules' }
        ));
    }

    // 5. Mute / unmute
    const muteMatch = main.match(/^(unmute|mute)\s+(?:all\s+)?(?:(audible|noisy|playing|sound|audio|muted)\s+)?(?:(.+?)\s+)?tabs?$/i)
        || main.match(/^(unmute|mute)\s+(all|audible|noisy|playing|sound|audio|muted)$/i);
    if (muteMatch) {
        const type = muteMatch[1].toLowerCase() === 'unmute' ? 'unmute_tabs' : 'mute_tabs';
        const filterToken = (muteMatch[2] || '').toLowerCase();
        const isAudioFilter = Boolean(filterToken && filterToken !== 'all');
        const kw = muteMatch[3] ? muteMatch[3].replace(/\ball\b/i, '').trim() : '';
        let targets = liveTabs;
        if (isAudioFilter) {
            if (filterToken === 'muted') {
                targets = liveTabs.filter((t) => Boolean(t.mutedInfo?.muted ?? t.muted));
            } else {
                targets = type === 'mute_tabs'
                    ? liveTabs.filter((t) => t.audible && !(t.mutedInfo?.muted ?? t.muted))
                    : liveTabs.filter((t) => t.audible || (t.mutedInfo?.muted ?? t.muted));
            }
        }
        if (kw) targets = matchTabsByKeyword(targets, kw, exclude);
        else if (exclude) targets = matchTabsByKeyword(targets, 'http', exclude);
        const tabIds = targets.map((t) => t.id);
        if (tabIds.length === 0) {
            return wrap({ summary: 'No matching tabs found', actions: [], warnings: [], source: 'rules' });
        }
        return wrap(validateActionPlan(
            { summary: `${type === 'mute_tabs' ? 'Mute' : 'Unmute'} ${tabIds.length} tab${tabIds.length === 1 ? '' : 's'}`, actions: [{ type, tabIds }] },
            liveTabs,
            { allowProtected: allowProt, source: 'rules' }
        ));
    }

    // 6. Group tabs: "group github and mdn tabs as Dev [blue]" (also "group github as Dev" / "group github")
    const groupMatch = main.match(/^group\s+(?:all\s+)?(?:my\s+)?(.+?)\s+tabs?(?:\s+(?:as|into|under|named|called)\s+["']?([^"']+?)["']?)?$/i)
        || main.match(/^group\s+(?:all\s+)?(?:my\s+)?(.+?)(?:\s+(?:as|into|under|named|called)\s+["']?([^"']+?)["']?)?$/i);
    if (groupMatch && !SEMANTIC_KEYWORD_GUARD.test(lower)) {
        const keyword = groupMatch[1].trim();
        let groupTitle = (groupMatch[2] || '').trim();
        let color = null;
        if (groupTitle) {
            const colorSuffix = groupTitle.match(/\b(grey|gray|blue|red|yellow|green|pink|purple|cyan|orange)$/i);
            if (colorSuffix && groupTitle.split(/\s+/).length > 1) {
                color = colorSuffix[1].toLowerCase() === 'gray' ? 'grey' : colorSuffix[1].toLowerCase();
                groupTitle = groupTitle.slice(0, colorSuffix.index).trim();
            }
        }
        const targets = matchTabsByKeyword(liveTabs, keyword, exclude);
        if (targets.length === 0) {
            return null; // Let LLM attempt semantic matching if keyword didn't match
        }
        const finalTitle = truncate(groupTitle || titleCase(keyword.split(/\s*(?:,|\band\b)\s*/i)[0]), 32);
        return wrap(validateActionPlan(
            {
                summary: `Group ${targets.length} tab${targets.length === 1 ? '' : 's'} as "${finalTitle}"`,
                actions: [{ type: 'group_tabs', tabIds: targets.map((t) => t.id), title: finalTitle, color: color || pickColorForName(finalTitle) }],
            },
            liveTabs,
            { allowProtected: allowProt, source: 'rules' }
        ));
    }

    // 7. Close tabs: "close youtube tabs [except ...]" (also "close youtube" when a tab matches)
    const closeMatch = main.match(/^close\s+(?:all\s+)?(?:my\s+)?(.+?)\s+tabs?(?:\s+including\s+pinned)?$/i)
        || main.match(/^close\s+(?:all\s+)?(?:my\s+)?(.+?)(?:\s+including\s+pinned)?$/i);
    if (closeMatch && !SEMANTIC_KEYWORD_GUARD.test(lower)) {
        const keyword = closeMatch[1].replace(/\b(?:except|that|which|from|haven't)\b.*$/i, '').trim();
        if (!keyword || /^(?:other|these|all|this|current|active|them|it)$/i.test(keyword)) return null;
        const targets = matchTabsByKeyword(liveTabs, keyword, exclude);
        if (targets.length === 0) return null;
        return wrap(validateActionPlan(
            {
                summary: `Close ${targets.length} "${keyword}" tab${targets.length === 1 ? '' : 's'}`,
                actions: [{ type: 'close_tabs', tabIds: targets.map((t) => t.id), reason: `Matched "${keyword}"` }],
            },
            liveTabs,
            { allowProtected: allowProt, source: 'rules' }
        ));
    }

    // 8. Pin / unpin tabs
    const pinMatch = main.match(/^(unpin|pin)\s+(?:all\s+)?(?:my\s+)?(.+?)\s+tabs?$/i)
        || main.match(/^(unpin|pin)\s+(?:all\s+)?(?:my\s+)?(.+?)$/i);
    if (pinMatch && !SEMANTIC_KEYWORD_GUARD.test(lower)) {
        const type = pinMatch[1].toLowerCase() === 'unpin' ? 'unpin_tabs' : 'pin_tabs';
        const targets = matchTabsByKeyword(liveTabs, pinMatch[2], exclude);
        if (targets.length === 0) return null;
        return wrap(validateActionPlan(
            {
                summary: `${type === 'pin_tabs' ? 'Pin' : 'Unpin'} ${targets.length} tab${targets.length === 1 ? '' : 's'}`,
                actions: [{ type, tabIds: targets.map((t) => t.id) }],
            },
            liveTabs,
            { allowProtected: allowProt, source: 'rules' }
        ));
    }

    // 9. Move tabs to new window
    const moveMatch = main.match(/^move\s+(?:all\s+)?(?:my\s+)?(.+?)(?:\s+tabs?)?\s+(?:to|into)\s+(?:a\s+)?new\s+window$/i);
    if (moveMatch) {
        const targets = matchTabsByKeyword(liveTabs, moveMatch[1], exclude);
        if (targets.length === 0) return null;
        return wrap(validateActionPlan(
            {
                summary: `Move ${targets.length} tab${targets.length === 1 ? '' : 's'} to a new window`,
                actions: [{ type: 'move_to_window', tabIds: targets.map((t) => t.id) }],
            },
            liveTabs,
            { allowProtected: allowProt, source: 'rules' }
        ));
    }

    // 10. Save workspace
    const saveMatch = main.match(/^save\s+(?:all\s+)?(?:my\s+)?(.+?)\s+tabs?\s+(?:as|to|into)\s+["']?([^"']+?)["']?$/i);
    if (saveMatch) {
        const scope = saveMatch[1].trim().toLowerCase();
        const name = truncate(saveMatch[2].trim(), 48);
        const targets = /^(?:these|current|all|open)$/.test(scope)
            ? liveTabs
            : matchTabsByKeyword(liveTabs, scope, exclude);
        if (targets.length === 0 || !name) return null;
        return wrap(validateActionPlan(
            {
                summary: `Save ${targets.length} tab${targets.length === 1 ? '' : 's'} as workspace "${name}"`,
                actions: [{ type: 'save_workspace', name, tabIds: targets.map((t) => t.id) }],
            },
            liveTabs,
            { allowProtected: allowProt, source: 'rules' }
        ));
    }

    return null;
}

/**
 * Extracts JSON from raw model text (handles fenced ```json blocks safely).
 */
export function parseModelJson(raw) {
    if (raw && typeof raw === 'object') return raw;
    if (typeof raw !== 'string') throw new Error('Model returned empty output');
    const trimmed = raw.trim();
    const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = fence ? fence[1].trim() : trimmed;
    try {
        return JSON.parse(candidate);
    } catch {
        const firstBrace = candidate.indexOf('{');
        const lastBrace = candidate.lastIndexOf('}');
        if (firstBrace !== -1 && lastBrace > firstBrace) {
            return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
        }
        throw new Error('Could not parse JSON action plan from model output');
    }
}

/**
 * Validates and sanitizes an LLM-proposed action plan against real live tabs.
 * Drops unknown actions, hallucinated tabIds, and protects pinned/active tabs
 * on close_tabs unless allowProtected is true.
 */
export function validateActionPlan(rawInput, liveTabs = [], { allowProtected = false, allowActive = false, source = 'ai' } = {}) {
    const parsed = parseModelJson(rawInput);
    const rawActions = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.actions)
            ? parsed.actions
            : [];

    const byId = new Map();
    for (const tab of liveTabs || []) {
        if (tab && Number.isInteger(tab.id)) byId.set(tab.id, tab);
    }

    const actions = [];
    const warnings = [];

    for (const item of rawActions) {
        if (!item || typeof item !== 'object') continue;
        const type = String(item.type || '').trim();
        if (!ALLOWED_ACTION_TYPES.has(type)) {
            warnings.push(`Ignored unsupported action "${type}"`);
            continue;
        }

        if (type === 'dedupe_tabs') {
            actions.push({ type: 'dedupe_tabs' });
            continue;
        }

        const uniqueIds = [];
        const seen = new Set();
        for (const rawId of Array.isArray(item.tabIds) ? item.tabIds : []) {
            const id = Number(rawId);
            if (!Number.isInteger(id) || seen.has(id) || !byId.has(id)) continue;
            seen.add(id);
            uniqueIds.push(id);
        }

        if (type === 'close_tabs') {
            const filtered = [];
            let skippedProtected = 0;
            for (const id of uniqueIds) {
                const tab = byId.get(id);
                const isProtected = tab.pinned
                    ? !allowProtected
                    : (tab.active ? !(allowProtected || allowActive) : false);
                if (isProtected) {
                    skippedProtected++;
                    continue;
                }
                filtered.push(id);
            }
            if (skippedProtected > 0) {
                warnings.push(`Protected ${skippedProtected} pinned/active tab${skippedProtected === 1 ? '' : 's'} (say "including pinned" to override)`);
            }
            if (filtered.length > 0) {
                actions.push({
                    type,
                    tabIds: filtered,
                    reason: typeof item.reason === 'string' ? truncate(item.reason.trim(), 80) : '',
                });
            }
            continue;
        }

        if (uniqueIds.length === 0) continue;

        if (type === 'group_tabs') {
            const rawColor = String(item.color || '').toLowerCase();
            const normColor = rawColor === 'gray' ? 'grey' : rawColor;
            const title = truncate(String(item.title || 'Group').trim() || 'Group', 32);
            const color = ALLOWED_GROUP_COLORS.includes(normColor) ? normColor : pickColorForName(title);
            actions.push({ type, tabIds: uniqueIds, title, color });
            continue;
        }

        if (type === 'save_workspace') {
            const name = truncate(String(item.name || item.title || 'AI Workspace').trim() || 'AI Workspace', 48);
            actions.push({ type, tabIds: uniqueIds, name });
            continue;
        }

        actions.push({ type, tabIds: uniqueIds });
    }

    const summary = typeof parsed?.summary === 'string' && parsed.summary.trim()
        ? truncate(parsed.summary.trim(), 100)
        : actions.length > 0
            ? `${actions.length} planned action${actions.length === 1 ? '' : 's'}`
            : 'No applicable actions';

    return { summary, actions, warnings, source };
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
        case 'close_tabs':
            return {
                title: `Close ${action.tabIds.length} tab${action.tabIds.length === 1 ? '' : 's'} (saves undo snapshot)`,
                subtitle: action.reason ? `${action.reason} · ${sample(action.tabIds)}` : sample(action.tabIds),
                danger: true,
            };
        case 'dedupe_tabs': {
            const dupes = detectDuplicateTabs(liveTabs);
            const count = dupes.reduce((sum, d) => sum + d.extras.length, 0);
            return {
                title: `Close ${count} duplicate tab${count === 1 ? '' : 's'}`,
                subtitle: `Across ${dupes.length} normalized URL${dupes.length === 1 ? '' : 's'}`,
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

/**
 * Executes a validated action plan. Snapshots closed tabs to a local workspace
 * first so accidental closes can be restored with /restore.
 */
export async function executeActionPlan(actions = [], liveTabsInput = null) {
    const api = getApi();
    const liveTabs = liveTabsInput || (api?.tabs?.query ? await callApi(api.tabs.query.bind(api.tabs), {}) : []);
    const byId = new Map((liveTabs || []).map((t) => [t.id, t]));
    const results = [];
    let undoWorkspace = null;

    for (const action of actions) {
        if (action.type === 'dedupe_tabs') {
            const dupes = detectDuplicateTabs(liveTabs);
            const extras = dupes.flatMap((d) => d.extras);
            const ids = extras.map((t) => t.id).filter((id) => id != null);
            if (ids.length > 0 && extras.some((t) => isSafeNavigableUrl(t.url))) {
                undoWorkspace = await saveUndoSnapshot(extras).catch(() => null);
            }
            if (ids.length > 0 && api?.tabs?.remove) {
                await callApi(api.tabs.remove.bind(api.tabs), ids);
            }
            results.push(`Closed ${ids.length} duplicate tab${ids.length === 1 ? '' : 's'}`);
            continue;
        }

        if (action.type === 'group_tabs') {
            if (api?.tabs?.group) {
                // Group per window so Chrome never throws on cross-window tabIds
                const buckets = new Map();
                for (const id of action.tabIds) {
                    const tab = byId.get(id);
                    if (!tab) continue;
                    const winKey = tab.windowId != null ? tab.windowId : 'default';
                    if (!buckets.has(winKey)) buckets.set(winKey, []);
                    buckets.get(winKey).push(id);
                }
                let groupedCount = 0;
                for (const ids of buckets.values()) {
                    if (ids.length === 0) continue;
                    const groupId = await callApi(api.tabs.group.bind(api.tabs), { tabIds: ids });
                    if (api?.tabGroups?.update && groupId != null) {
                        await callApi(api.tabGroups.update.bind(api.tabGroups), groupId, {
                            title: action.title,
                            color: action.color,
                        });
                    }
                    groupedCount += ids.length;
                }
                results.push(`Grouped ${groupedCount} tab${groupedCount === 1 ? '' : 's'} as "${action.title}"`);
            } else {
                results.push('Tab groups API unavailable in this browser');
            }
            continue;
        }

        if (action.type === 'close_tabs') {
            const closingTabs = action.tabIds.map((id) => byId.get(id)).filter(Boolean);
            if (closingTabs.some((t) => isSafeNavigableUrl(t.url))) {
                undoWorkspace = await saveUndoSnapshot(closingTabs).catch(() => null);
            }
            if (api?.tabs?.remove) {
                await callApi(api.tabs.remove.bind(api.tabs), action.tabIds);
            }
            results.push(`Closed ${action.tabIds.length} tab${action.tabIds.length === 1 ? '' : 's'}`);
            continue;
        }

        if (action.type === 'mute_tabs' || action.type === 'unmute_tabs') {
            const muted = action.type === 'mute_tabs';
            for (const id of action.tabIds) {
                if (api?.tabs?.update) await callApi(api.tabs.update.bind(api.tabs), id, { muted });
            }
            results.push(`${muted ? 'Muted' : 'Unmuted'} ${action.tabIds.length} tab${action.tabIds.length === 1 ? '' : 's'}`);
            continue;
        }

        if (action.type === 'pin_tabs' || action.type === 'unpin_tabs') {
            const pinned = action.type === 'pin_tabs';
            for (const id of action.tabIds) {
                if (api?.tabs?.update) await callApi(api.tabs.update.bind(api.tabs), id, { pinned });
            }
            results.push(`${pinned ? 'Pinned' : 'Unpinned'} ${action.tabIds.length} tab${action.tabIds.length === 1 ? '' : 's'}`);
            continue;
        }

        if (action.type === 'move_to_window') {
            if (api?.windows?.create && action.tabIds.length > 0) {
                const [first, ...rest] = action.tabIds;
                const win = await callApi(api.windows.create.bind(api.windows), { tabId: first, focused: true });
                if (rest.length > 0 && win?.id != null && api?.tabs?.move) {
                    await callApi(api.tabs.move.bind(api.tabs), rest, { windowId: win.id, index: -1 });
                }
                results.push(`Moved ${action.tabIds.length} tab${action.tabIds.length === 1 ? '' : 's'} to new window`);
            }
            continue;
        }

        if (action.type === 'save_workspace') {
            const subset = action.tabIds.map((id) => byId.get(id)).filter(Boolean);
            const ws = await saveWorkspace(action.name, subset);
            results.push(`Saved workspace "${ws.name}" (${ws.tabs.length} tabs)`);
        }
    }

    return {
        results,
        undoWorkspace,
        summary: results.join(' · ') || 'Done',
    };
}

async function saveUndoSnapshot(tabs) {
    const stamp = new Date().toISOString().slice(11, 16);
    return await saveWorkspace(`Undo Close ${stamp}`, tabs);
}
