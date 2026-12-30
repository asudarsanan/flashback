// Opt-in local full-text page recall backed by IndexedDB.
// Zero network requests, zero cloud sync, zero AI APIs.
// Host permissions are requested ONLY if the user explicitly turns this feature on.

import { getApi, callApi } from './browser.js';
import { normalizeUrl, isExcludedUrl, isRestrictedUrl, truncate } from './utils.js';

const DB_NAME = 'flashback-recall';
const DB_VERSION = 1;
const STORE_NAME = 'pages';
const MAX_TEXT_LENGTH = 12000;
const MAX_PAGES = 1500;

export const RECALL_HOST_ORIGINS = ['http://*/*', 'https://*/*'];

const STOP_WORDS = new Set([
    'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'of', 'to', 'in', 'on', 'at', 'by', 'for', 'with',
    'is', 'are', 'was', 'were', 'be', 'been', 'being', 'as', 'it', 'this', 'that', 'from', 'not', 'you',
]);

export function cleanExtractedText(rawText) {
    if (!rawText || typeof rawText !== 'string') return '';
    return rawText
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_TEXT_LENGTH);
}

export function extractSearchableTerms(text, limit = 180) {
    if (!text || typeof text !== 'string') return [];
    const tokens = text
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
    const unique = [];
    const seen = new Set();
    for (const token of tokens) {
        if (!seen.has(token)) {
            seen.add(token);
            unique.push(token);
            if (unique.length >= limit) break;
        }
    }
    return unique;
}

export function buildSnippet(text, query, radius = 64) {
    if (!text) return '';
    const q = (query || '').trim().toLowerCase();
    if (!q) return truncate(text, radius * 2);

    const lower = text.toLowerCase();
    const tokens = q.split(/\s+/).filter(Boolean);
    let idx = lower.indexOf(q);
    if (idx === -1) {
        for (const token of tokens) {
            idx = lower.indexOf(token);
            if (idx !== -1) break;
        }
    }
    if (idx === -1) return truncate(text, radius * 2);

    const start = Math.max(0, idx - radius);
    const end = Math.min(text.length, idx + q.length + radius);
    const prefix = start > 0 ? '…' : '';
    const suffix = end < text.length ? '…' : '';
    return `${prefix}${text.slice(start, end).trim()}${suffix}`;
}

export function scoreRecallEntry(entry, rawQuery) {
    if (!entry) return 0;
    const q = (rawQuery || '').trim().toLowerCase();
    if (!q) return 1;

    const tokens = q.split(/\s+/).filter(Boolean);
    const title = (entry.title || '').toLowerCase();
    const url = (entry.url || '').toLowerCase();
    const text = (entry.text || '').toLowerCase();
    const terms = new Set(entry.terms || []);

    let score = 0;
    if (title.includes(q)) score += 90;
    if (text.includes(q)) score += 60;
    if (url.includes(q)) score += 35;

    let matched = 0;
    for (const token of tokens) {
        let hit = false;
        if (title.includes(token)) { score += 30; hit = true; }
        if (terms.has(token) || text.includes(token)) { score += 20; hit = true; }
        if (url.includes(token)) { score += 10; hit = true; }
        if (hit) matched++;
    }

    if (matched === 0) return 0;
    if (matched < tokens.length) return 0;

    // Gentle recency boost
    const hoursAgo = Math.max(0, (Date.now() - (entry.indexedAt || 0)) / 36e5);
    score += Math.max(0, 20 - hoursAgo * 0.1);
    return score;
}

export async function hasRecallHostPermission() {
    const api = getApi();
    if (!api?.permissions?.contains) return false;
    try {
        return await callApi(api.permissions.contains.bind(api.permissions), {
            origins: RECALL_HOST_ORIGINS,
        });
    } catch {
        return false;
    }
}

export async function requestRecallHostPermission() {
    const api = getApi();
    if (!api?.permissions?.request) return false;
    return await callApi(api.permissions.request.bind(api.permissions), {
        origins: RECALL_HOST_ORIGINS,
    });
}

export async function removeRecallHostPermission() {
    const api = getApi();
    if (!api?.permissions?.remove) return false;
    try {
        return await callApi(api.permissions.remove.bind(api.permissions), {
            origins: RECALL_HOST_ORIGINS,
        });
    } catch {
        return false;
    }
}

function openDb() {
    return new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') {
            reject(new Error('IndexedDB unavailable'));
            return;
        }
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
                store.createIndex('indexedAt', 'indexedAt');
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error('Failed to open recall database'));
    });
}

export async function indexRecallPage({ url, title, text }, excludedDomains = []) {
    if (!url || isRestrictedUrl(url) || isExcludedUrl(url, excludedDomains)) return false;
    const cleaned = cleanExtractedText(text);
    if (cleaned.length < 40) return false;

    const id = normalizeUrl(url);
    if (!id) return false;

    const db = await openDb();
    try {
        const record = {
            id,
            url,
            title: title || url,
            text: cleaned,
            terms: extractSearchableTerms(`${title || ''} ${cleaned}`),
            indexedAt: Date.now(),
        };

        await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).put(record);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });

        await pruneRecallDb(db);
        return true;
    } finally {
        db.close();
    }
}

async function pruneRecallDb(db) {
    return new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const countReq = store.count();
        countReq.onsuccess = () => {
            const excess = countReq.result - MAX_PAGES;
            if (excess <= 0) return;
            const index = store.index('indexedAt');
            let removed = 0;
            const cursorReq = index.openCursor();
            cursorReq.onsuccess = () => {
                const cursor = cursorReq.result;
                if (cursor && removed < excess) {
                    cursor.delete();
                    removed++;
                    cursor.continue();
                }
            };
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
    });
}

export async function searchRecallPages(query, limit = 15) {
    const q = (query || '').trim();
    if (!q) return [];
    let db;
    try {
        db = await openDb();
        const all = await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const req = tx.objectStore(STORE_NAME).getAll();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => reject(req.error);
        });

        return all
            .map((entry) => ({ entry, score: scoreRecallEntry(entry, q) }))
            .filter((r) => r.score > 0)
            .sort((a, b) => b.score - a.score)
            .slice(0, limit)
            .map(({ entry, score }) => ({
                title: entry.title,
                url: entry.url,
                snippet: buildSnippet(entry.text, q),
                source: 'recall',
                isRecall: true,
                score,
                indexedAt: entry.indexedAt,
            }));
    } catch {
        return [];
    } finally {
        db?.close();
    }
}

export async function getRecallStats() {
    let db;
    try {
        db = await openDb();
        return await new Promise((resolve) => {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const req = tx.objectStore(STORE_NAME).count();
            req.onsuccess = () => resolve({ count: req.result || 0 });
            req.onerror = () => resolve({ count: 0 });
        });
    } catch {
        return { count: 0 };
    } finally {
        db?.close();
    }
}

export async function clearRecallIndex() {
    let db;
    try {
        db = await openDb();
        await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).clear();
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
    } finally {
        db?.close();
    }
}
