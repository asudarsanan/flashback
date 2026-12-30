// Local query -> URL frecency store (kept strictly on-device in storage.local).

import { storageGet, storageSet } from './storage.js';
import { normalizeUrl } from './utils.js';

const STORAGE_KEY = 'frecency';
const MAX_ENTRIES = 400;
const MAX_URLS_PER_QUERY = 8;

let cache = null;

async function ensureCache() {
    if (cache !== null) return cache;
    const data = await storageGet('local', [STORAGE_KEY]);
    cache = data[STORAGE_KEY] && typeof data[STORAGE_KEY] === 'object' ? data[STORAGE_KEY] : {};
    return cache;
}

export function resetFrecencyCache() {
    cache = null;
}

export function computeFrecencyBoost(entry, nowMs = Date.now()) {
    if (!entry || !entry.count) return 0;
    const hoursAgo = Math.max(0, (nowMs - (entry.lastUsed || 0)) / 36e5);
    let recencyMultiplier = 0.25;
    if (hoursAgo < 4) recencyMultiplier = 1.6;
    else if (hoursAgo < 24) recencyMultiplier = 1.3;
    else if (hoursAgo < 168) recencyMultiplier = 1.0;
    else if (hoursAgo < 720) recencyMultiplier = 0.6;
    return Math.min(80, Math.round(Math.log2(entry.count + 1) * 28 * recencyMultiplier));
}

export async function recordSelection(rawQuery, rawUrl, nowMs = Date.now()) {
    const query = (rawQuery || '').trim().toLowerCase();
    const urlKey = normalizeUrl(rawUrl);
    if (!query || !urlKey) return;

    const store = await ensureCache();
    const bucket = store[query] && typeof store[query] === 'object' ? store[query] : {};
    const prev = bucket[urlKey] || { count: 0, lastUsed: 0 };
    bucket[urlKey] = {
        count: prev.count + 1,
        lastUsed: nowMs,
    };

    // Trim URLs inside bucket
    const urls = Object.entries(bucket)
        .sort((a, b) => (b[1].lastUsed || 0) - (a[1].lastUsed || 0))
        .slice(0, MAX_URLS_PER_QUERY);
    store[query] = Object.fromEntries(urls);

    // Trim total queries
    const queries = Object.entries(store);
    if (queries.length > MAX_ENTRIES) {
        queries.sort((a, b) => {
            const aMax = Math.max(...Object.values(a[1]).map((v) => v.lastUsed || 0));
            const bMax = Math.max(...Object.values(b[1]).map((v) => v.lastUsed || 0));
            return bMax - aMax;
        });
        cache = Object.fromEntries(queries.slice(0, MAX_ENTRIES));
    }

    await storageSet('local', { [STORAGE_KEY]: cache });
}

export async function getFrecencyBoostMap(rawQuery, nowMs = Date.now()) {
    const query = (rawQuery || '').trim().toLowerCase();
    if (!query) return new Map();

    const store = await ensureCache();
    const map = new Map();

    // Exact query match gets full boost; prefix matches get partial boost
    for (const [storedQuery, bucket] of Object.entries(store)) {
        if (!bucket || typeof bucket !== 'object') continue;
        let weight = 0;
        if (storedQuery === query) weight = 1;
        else if (storedQuery.startsWith(query) || (query.length >= 2 && query.startsWith(storedQuery))) weight = 0.45;
        if (weight === 0) continue;

        for (const [urlKey, entry] of Object.entries(bucket)) {
            const boost = computeFrecencyBoost(entry, nowMs) * weight;
            const prev = map.get(urlKey) || 0;
            if (boost > prev) map.set(urlKey, boost);
        }
    }
    return map;
}

export async function clearFrecency() {
    cache = {};
    await storageSet('local', { [STORAGE_KEY]: {} });
}
