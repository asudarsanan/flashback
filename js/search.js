// Unified, typo-tolerant fuzzy search engine across tabs, bookmarks,
// recently closed sessions, full browsing history, and opt-in page recall.

import { getApi, callApi } from './browser.js';
import { getFrecencyBoostMap } from './frecency.js';
import { searchRecallPages } from './recall.js';
import { normalizeUrl, isExcludedUrl } from './utils.js';

// --- SCORING ENGINE ---

function isWordBoundary(str, idx) {
    if (idx === 0) return true;
    const prev = str[idx - 1];
    return prev === ' ' || prev === '-' || prev === '_' || prev === '/' || prev === '.' || prev === ':';
}

/**
 * Computes ordered subsequence score with word-boundary and consecutive bonuses.
 */
export function getFuzzyScore(pattern, str) {
    if (!pattern || !str) return 0;

    let score = 0;
    let pIdx = 0;
    let sIdx = 0;
    let consecutive = 0;

    while (pIdx < pattern.length && sIdx < str.length) {
        if (pattern[pIdx] === str[sIdx]) {
            score += 10;
            if (isWordBoundary(str, sIdx)) score += 8;
            score += consecutive * 6;
            consecutive++;
            pIdx++;
        } else {
            consecutive = 0;
        }
        sIdx++;
    }

    if (pIdx < pattern.length) return 0;

    // Slight preference for tighter matches (shorter target strings)
    const lengthPenalty = Math.min(12, Math.max(0, (str.length - pattern.length) * 0.15));
    return Math.max(1, score - lengthPenalty);
}

/**
 * Bounded Damerau-Levenshtein distance (counts adjacent transpositions like "githbu" -> "github" as cost 1).
 */
export function damerauDistance(a, b, maxDist = 2) {
    if (a === b) return 0;
    const al = a.length;
    const bl = b.length;
    if (Math.abs(al - bl) > maxDist) return maxDist + 1;

    const dp = Array.from({ length: al + 1 }, () => new Array(bl + 1).fill(0));
    for (let i = 0; i <= al; i++) dp[i][0] = i;
    for (let j = 0; j <= bl; j++) dp[0][j] = j;

    for (let i = 1; i <= al; i++) {
        let rowMin = maxDist + 1;
        for (let j = 1; j <= bl; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            let val = Math.min(
                dp[i - 1][j] + 1,
                dp[i][j - 1] + 1,
                dp[i - 1][j - 1] + cost
            );
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
                val = Math.min(val, dp[i - 2][j - 2] + 1);
            }
            dp[i][j] = val;
            if (val < rowMin) rowMin = val;
        }
        if (rowMin > maxDist) return maxDist + 1;
    }
    return dp[al][bl];
}

function scoreTokenAgainstText(token, text) {
    if (!token || !text) return 0;

    // 1. Exact word / substring fast path
    const idx = text.indexOf(token);
    if (idx !== -1) {
        let bonus = 55;
        if (idx === 0) bonus += 30;
        else if (isWordBoundary(text, idx)) bonus += 20;
        return bonus + token.length * 4;
    }

    // 2. Ordered subsequence match (e.g. "gthb" -> "github")
    const fuzzy = getFuzzyScore(token, text);
    if (fuzzy > 0) return fuzzy;

    // 3. Typo / transposition match against individual words (e.g. "githbu" -> "github")
    if (token.length >= 4) {
        const maxDist = token.length >= 7 ? 2 : 1;
        const words = text.split(/[^a-z0-9]+/).filter(Boolean);
        let best = 0;
        for (const word of words) {
            if (word.length < 3) continue;
            // Compare against full word or prefix slice of same length
            const distFull = damerauDistance(token, word, maxDist);
            const distPrefix = word.length > token.length
                ? damerauDistance(token, word.slice(0, token.length), maxDist)
                : maxDist + 1;
            const dist = Math.min(distFull, distPrefix);
            if (dist <= maxDist) {
                const candidate = (maxDist - dist + 1) * 26;
                if (candidate > best) best = candidate;
            }
        }
        return best;
    }

    return 0;
}

/**
 * Multi-token AND scorer combining title & URL relevance with typo tolerance.
 */
export function scoreMatch(rawQuery, title, url) {
    const q = (rawQuery || '').trim().toLowerCase();
    if (!q) return 1;

    const t = (title || '').toLowerCase();
    const u = (url || '').toLowerCase();
    const tokens = q.split(/\s+/).filter(Boolean);

    let total = 0;
    for (const token of tokens) {
        const titleScore = scoreTokenAgainstText(token, t) * 1.35;
        const urlScore = scoreTokenAgainstText(token, u);
        const best = Math.max(titleScore, urlScore);
        if (best <= 0) return 0;
        total += best;
    }

    // Full phrase bonus
    if (t.includes(q)) total += 55;
    if (u.includes(q)) total += 25;

    return Math.round(total);
}

// --- IN-MEMORY HISTORY CACHE ---

let historyCache = null;
let historyCacheTimestamp = 0;
let historyCachePromise = null;
let bookmarksCache = null;
let bookmarksCacheTimestamp = 0;
let bookmarksCachePromise = null;
const HISTORY_CACHE_TTL_MS = 30000;
const BOOKMARKS_CACHE_TTL_MS = 30000;

export function invalidateHistoryCache() {
    historyCache = null;
    historyCacheTimestamp = 0;
    historyCachePromise = null;
    bookmarksCache = null;
    bookmarksCacheTimestamp = 0;
    bookmarksCachePromise = null;
}

async function getWarmHistory(historyDays = 365) {
    const api = getApi();
    if (!api?.history?.search) return [];
    const now = Date.now();
    if (historyCache && now - historyCacheTimestamp < HISTORY_CACHE_TTL_MS) {
        return historyCache;
    }
    if (historyCachePromise) return historyCachePromise;

    const startTime = now - historyDays * 24 * 60 * 60 * 1000;
    historyCachePromise = callApi(api.history.search.bind(api.history), {
        text: '',
        maxResults: 1500,
        startTime,
    })
        .then((items) => {
            historyCache = Array.isArray(items) ? items : [];
            historyCacheTimestamp = Date.now();
            return historyCache;
        })
        .finally(() => {
            historyCachePromise = null;
        });
    return historyCachePromise;
}

async function getWarmBookmarks() {
    const api = getApi();
    if (!api?.bookmarks?.getTree) return [];
    const now = Date.now();
    if (bookmarksCache && now - bookmarksCacheTimestamp < BOOKMARKS_CACHE_TTL_MS) {
        return bookmarksCache;
    }
    if (bookmarksCachePromise) return bookmarksCachePromise;

    bookmarksCachePromise = callApi(api.bookmarks.getTree.bind(api.bookmarks))
        .then((tree) => {
            bookmarksCache = flattenBookmarks(tree);
            bookmarksCacheTimestamp = Date.now();
            return bookmarksCache;
        })
        .finally(() => {
            bookmarksCachePromise = null;
        });
    return bookmarksCachePromise;
}

/**
 * Warms history and bookmark caches asynchronously AFTER initial overlay paint
 * so opening the palette stays instant even on large browser profiles.
 */
export function warmSearchCaches(settings = {}) {
    const sources = settings.sources || { history: true, bookmarks: true };
    const tasks = [];
    if (sources.history) tasks.push(getWarmHistory(settings.historyDays || 365).catch(() => []));
    if (sources.bookmarks) tasks.push(getWarmBookmarks().catch(() => []));
    return Promise.all(tasks);
}

// --- SOURCE SEARCHERS ---

export async function searchHistory(textQuery, filterDomain = null, options = {}) {
    const api = getApi();
    if (!api?.history?.search) return [];

    const {
        maxResults = 20,
        historyDays = 365,
        excludedDomains = [],
    } = options;

    const q = (textQuery || '').trim().toLowerCase();

    // Fast path for empty initial open: fetch only a small recent slice instead of 1500+ rows
    let combined;
    if (!q && !filterDomain && !historyCache) {
        const items = await callApi(api.history.search.bind(api.history), {
            text: '',
            maxResults: Math.max(maxResults * 2, 60),
            startTime: 0,
        });
        combined = Array.isArray(items) ? items : [];
    } else {
        const warm = await getWarmHistory(historyDays);
        combined = warm;
    }

    // Supplement with full-history API search (startTime: 0) when the user types a real query
    // so pages older than the warm window are still discoverable.
    if (q.length >= 2) {
        try {
            const older = await callApi(api.history.search.bind(api.history), {
                text: q,
                maxResults: 200,
                startTime: 0,
            });
            if (Array.isArray(older) && older.length > 0) {
                const seen = new Set(combined.map((i) => i.url));
                const extras = older.filter((i) => i.url && !seen.has(i.url));
                if (extras.length > 0) combined = [...combined, ...extras];
            }
        } catch {
            // Keep warm results if targeted query fails
        }
    }

    const now = Date.now();
    const scored = [];
    for (const item of combined) {
        if (!item?.url) continue;
        if (isExcludedUrl(item.url, excludedDomains)) continue;
        if (filterDomain && !item.url.toLowerCase().includes(filterDomain)) continue;

        let score = scoreMatch(q, item.title || '', item.url);
        if (score <= 0) continue;

        if (item.visitCount) {
            score += Math.min(Math.log2(item.visitCount + 1) * 6, 28);
        }
        const hoursAgo = Math.max(0, (now - (item.lastVisitTime || 0)) / 36e5);
        score += Math.max(0, 48 - hoursAgo * 0.4);

        scored.push({ item, score });
    }

    scored.sort((a, b) => b.score - a.score);

    const seenNorm = new Set();
    const results = [];
    for (const { item, score } of scored) {
        if (results.length >= maxResults) break;
        const norm = normalizeUrl(item.url);
        if (!norm || seenNorm.has(norm)) continue;
        seenNorm.add(norm);
        results.push({
            title: item.title || item.url,
            url: item.url,
            lastVisitTime: item.lastVisitTime,
            visitCount: item.visitCount || 0,
            source: 'history',
            isHistory: true,
            score,
        });
    }
    return results;
}

export async function searchTabs(query = '', options = {}) {
    const api = getApi();
    if (!api?.tabs?.query) return [];
    const { maxResults = 30, excludedDomains = [] } = options;

    const tabs = await callApi(api.tabs.query.bind(api.tabs), {});
    const q = (query || '').trim().toLowerCase();

    return (tabs || [])
        .filter((tab) => tab.url && !isExcludedUrl(tab.url, excludedDomains))
        .map((tab) => {
            const matchScore = scoreMatch(q, tab.title || '', tab.url || '');
            // Slight boost for active/audible/pinned tabs when query is empty
            const stateBoost = !q ? (tab.active ? 5 : 0) + (tab.audible ? 10 : 0) + (tab.pinned ? 3 : 0) : 0;
            return { tab, score: matchScore > 0 ? matchScore + stateBoost : 0 };
        })
        .filter((r) => r.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, maxResults)
        .map(({ tab, score }) => ({
            title: tab.title || tab.url,
            url: tab.url,
            id: tab.id,
            windowId: tab.windowId,
            favIconUrl: tab.favIconUrl,
            pinned: Boolean(tab.pinned),
            audible: Boolean(tab.audible),
            muted: Boolean(tab.mutedInfo?.muted),
            groupId: tab.groupId,
            source: 'tab',
            isTab: true,
            score,
        }));
}

export async function searchRecentlyClosed(query = '', options = {}) {
    const api = getApi();
    if (!api?.sessions?.getRecentlyClosed) return [];
    const { maxResults = 25, excludedDomains = [] } = options;

    const sessions = await callApi(api.sessions.getRecentlyClosed.bind(api.sessions), { maxResults: 25 });
    const q = (query || '').trim().toLowerCase();
    const scored = [];

    for (const session of sessions || []) {
        if (session.tab) {
            const title = session.tab.title || 'Untitled Tab';
            const url = session.tab.url || '';
            if (url && isExcludedUrl(url, excludedDomains)) continue;
            const score = scoreMatch(q, title, url);
            if (score > 0) {
                scored.push({
                    score,
                    lastModified: session.lastModified || 0,
                    result: {
                        title,
                        url,
                        sessionId: session.tab.sessionId,
                        lastModified: session.lastModified,
                        source: 'closed',
                        isClosedTab: true,
                        score,
                    },
                });
            }
        } else if (session.window) {
            const tabCount = session.window.tabs ? session.window.tabs.length : 0;
            const title = `Closed Window (${tabCount} tabs)`;
            const score = scoreMatch(q, title, '');
            if (score > 0) {
                scored.push({
                    score,
                    lastModified: session.lastModified || 0,
                    result: {
                        title,
                        url: 'Restore Window',
                        sessionId: session.window.sessionId,
                        lastModified: session.lastModified,
                        source: 'closed',
                        isClosedTab: true,
                        isClosedWindow: true,
                        score,
                    },
                });
            }
        }
    }

    scored.sort((a, b) => b.score - a.score || b.lastModified - a.lastModified);
    return scored.slice(0, maxResults).map((s) => s.result);
}

export function flattenBookmarks(nodes, out = []) {
    for (const node of nodes || []) {
        if (node.url) out.push(node);
        if (node.children) flattenBookmarks(node.children, out);
    }
    return out;
}

export async function searchBookmarks(query = '', options = {}) {
    const api = getApi();
    if (!api?.bookmarks?.getTree && !api?.bookmarks?.getRecent) return [];
    const { maxResults = 20, excludedDomains = [] } = options;

    const q = (query || '').trim().toLowerCase();

    // Fast path for empty initial open: ask Chrome for only the latest bookmarks
    if (!q && !bookmarksCache && typeof api.bookmarks.getRecent === 'function') {
        const recent = await callApi(api.bookmarks.getRecent.bind(api.bookmarks), Math.max(maxResults * 2, 40));
        return (recent || [])
            .filter((b) => b?.url && !isExcludedUrl(b.url, excludedDomains))
            .slice(0, maxResults)
            .map((b) => ({
                id: b.id,
                title: b.title || b.url,
                url: b.url,
                dateAdded: b.dateAdded,
                source: 'bookmark',
                isBookmark: true,
                score: 1,
            }));
    }

    const all = (await getWarmBookmarks()).filter((b) => !isExcludedUrl(b.url, excludedDomains));

    if (!q) {
        return [...all]
            .sort((a, b) => (b.dateAdded || 0) - (a.dateAdded || 0))
            .slice(0, maxResults)
            .map((b) => ({
                id: b.id,
                title: b.title || b.url,
                url: b.url,
                dateAdded: b.dateAdded,
                source: 'bookmark',
                isBookmark: true,
                score: 1,
            }));
    }

    return all
        .map((b) => ({ b, score: scoreMatch(q, b.title || '', b.url || '') }))
        .filter((r) => r.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, maxResults)
        .map(({ b, score }) => ({
            id: b.id,
            title: b.title || b.url,
            url: b.url,
            dateAdded: b.dateAdded,
            source: 'bookmark',
            isBookmark: true,
            score,
        }));
}

// --- TAB HYGIENE ---

export function detectDuplicateTabs(tabs = []) {
    const groups = new Map();
    for (const tab of tabs) {
        if (!tab?.url) continue;
        const norm = normalizeUrl(tab.url);
        if (!norm) continue;
        if (!groups.has(norm)) groups.set(norm, []);
        groups.get(norm).push(tab);
    }
    const duplicates = [];
    for (const [normalizedUrl, list] of groups.entries()) {
        if (list.length > 1) {
            // Keep the first (or active/pinned) tab and mark the rest as closable dupes
            const sorted = [...list].sort((a, b) => {
                if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
                if (a.active !== b.active) return a.active ? -1 : 1;
                return (a.id || 0) - (b.id || 0);
            });
            duplicates.push({
                normalizedUrl,
                keep: sorted[0],
                extras: sorted.slice(1),
                all: sorted,
            });
        }
    }
    return duplicates;
}

export async function findDuplicateTabs() {
    const api = getApi();
    if (!api?.tabs?.query) return [];
    const tabs = await callApi(api.tabs.query.bind(api.tabs), {});
    return detectDuplicateTabs(tabs || []);
}

export async function searchAudibleTabs() {
    const api = getApi();
    if (!api?.tabs?.query) return [];
    const tabs = await callApi(api.tabs.query.bind(api.tabs), {});
    return (tabs || [])
        .filter((t) => t.audible || t.mutedInfo?.muted)
        .map((tab) => ({
            title: tab.title || tab.url,
            url: tab.url,
            id: tab.id,
            windowId: tab.windowId,
            favIconUrl: tab.favIconUrl,
            audible: Boolean(tab.audible),
            muted: Boolean(tab.mutedInfo?.muted),
            source: 'tab',
            isTab: true,
        }));
}

export async function searchTabGroups(query = '') {
    const api = getApi();
    if (!api?.tabGroups?.query) return [];
    const groups = await callApi(api.tabGroups.query.bind(api.tabGroups), {});
    const q = (query || '').trim().toLowerCase();
    return (groups || [])
        .filter((g) => !q || (g.title || '').toLowerCase().includes(q) || (g.color || '').toLowerCase().includes(q))
        .map((g) => ({
            title: g.title || `Untitled Group (${g.color})`,
            url: g.collapsed ? 'Collapsed group — Enter to expand' : 'Expanded group — Enter to collapse',
            groupId: g.id,
            collapsed: Boolean(g.collapsed),
            color: g.color,
            source: 'group',
            isTabGroup: true,
        }));
}

// --- UNIFIED BLENDED SEARCH ---

/**
 * Merges tabs, bookmarks, history, recently closed, and opt-in recall into one
 * deduplicated, frecency-boosted ranking.
 */
export async function searchUnified(textQuery, filterDomain = null, settings = {}) {
    const q = (textQuery || '').trim();
    const sources = settings.sources || { tabs: true, bookmarks: true, history: true, closed: true, recall: false };
    const maxResults = settings.maxResults || 20;
    const excludedDomains = settings.excludedDomains || [];
    const historyDays = settings.historyDays || 365;

    const tasks = [
        sources.tabs ? searchTabs(q, { maxResults: 30, excludedDomains }) : Promise.resolve([]),
        sources.bookmarks ? searchBookmarks(q, { maxResults: 20, excludedDomains }) : Promise.resolve([]),
        sources.history ? searchHistory(q, filterDomain, { maxResults: 40, historyDays, excludedDomains }) : Promise.resolve([]),
        sources.closed && q ? searchRecentlyClosed(q, { maxResults: 10, excludedDomains }) : Promise.resolve([]),
        sources.recall && settings.recallEnabled && q.length >= 2 ? searchRecallPages(q, 10) : Promise.resolve([]),
        q ? getFrecencyBoostMap(q) : Promise.resolve(new Map()),
    ];

    const [tabs, bookmarks, history, closed, recall, frecencyMap] = await Promise.all(tasks);

    // Track open tabs by normalized URL so history/bookmark matches upgrade to Switch-to-Tab
    const openByNorm = new Map();
    for (const tab of tabs) {
        const norm = normalizeUrl(tab.url);
        if (norm && !openByNorm.has(norm)) openByNorm.set(norm, tab);
    }

    const filterCheck = (url) => !filterDomain || (url || '').toLowerCase().includes(filterDomain);
    const mergedByNorm = new Map();

    const insert = (item, sourceBoost) => {
        if (!item?.url || !filterCheck(item.url)) return;
        const norm = normalizeUrl(item.url);
        if (!norm) return;
        const frecencyBoost = frecencyMap.get(norm) || 0;
        const totalScore = (item.score || 1) + sourceBoost + frecencyBoost;

        const existing = mergedByNorm.get(norm);
        if (!existing) {
            mergedByNorm.set(norm, { ...item, score: totalScore });
            return;
        }
        // Preserve tab metadata so selecting always switches to the open tab
        if (item.isTab && !existing.isTab) {
            mergedByNorm.set(norm, { ...item, score: Math.max(totalScore, existing.score + 15) });
            return;
        }
        if (item.isRecall && item.snippet && !existing.snippet) {
            existing.snippet = item.snippet;
        }
        if (item.isBookmark) existing.isBookmark = true;
        if (totalScore > existing.score) {
            existing.score = totalScore;
        }
    };

    for (const t of tabs) insert(t, q ? 75 : 80);
    for (const b of bookmarks) {
        const openMatch = openByNorm.get(normalizeUrl(b.url));
        if (openMatch) {
            insert({ ...b, isTab: true, id: openMatch.id, windowId: openMatch.windowId, favIconUrl: openMatch.favIconUrl }, 70);
        } else {
            insert(b, q ? 22 : 12);
        }
    }
    for (const h of history) {
        const openMatch = openByNorm.get(normalizeUrl(h.url));
        if (openMatch) {
            insert({ ...h, isTab: true, id: openMatch.id, windowId: openMatch.windowId, favIconUrl: openMatch.favIconUrl }, 65);
        } else {
            insert(h, 0);
        }
    }
    for (const c of closed) {
        if (c.isClosedWindow) {
            mergedByNorm.set(`closed-win-${c.sessionId}`, { ...c, score: (c.score || 1) + 5 });
        } else {
            insert(c, 5);
        }
    }
    for (const r of recall) {
        insert(r, 15);
    }

    return [...mergedByNorm.values()]
        .sort((a, b) => (b.score || 0) - (a.score || 0))
        .slice(0, maxResults);
}
