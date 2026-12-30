// Pure utility helpers used across popup, overlay, background, and tests.

const TRACKING_PARAMS = new Set([
    'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
    'utm_id', 'fbclid', 'gclid', 'dclid', 'msclkid', 'mc_cid', 'mc_eid',
    'ref', 'ref_src', 'igshid', '_hsenc', '_hsmi',
]);

const RESTRICTED_PREFIXES = [
    'chrome://',
    'chrome-extension://',
    'edge://',
    'brave://',
    'opera://',
    'vivaldi://',
    'arc://',
    'about:',
    'moz-extension://',
    'view-source:',
    'devtools://',
    'data:',
    'file://',
];

const RESTRICTED_HOSTS = [
    'chromewebstore.google.com',
    'chrome.google.com',
    'addons.mozilla.org',
    'microsoftedge.microsoft.com',
];

export function debounce(func, wait) {
    let timeout = null;
    let lastArgs = null;
    let lastThis = null;

    function debounced(...args) {
        lastArgs = args;
        lastThis = this;
        if (timeout !== null) clearTimeout(timeout);
        if (wait <= 0) {
            timeout = null;
            const currentArgs = lastArgs;
            const currentThis = lastThis;
            lastArgs = null;
            lastThis = null;
            func.apply(currentThis, currentArgs);
            return;
        }
        timeout = setTimeout(() => {
            timeout = null;
            const currentArgs = lastArgs;
            const currentThis = lastThis;
            lastArgs = null;
            lastThis = null;
            func.apply(currentThis, currentArgs);
        }, wait);
    }

    debounced.cancel = () => {
        if (timeout !== null) {
            clearTimeout(timeout);
            timeout = null;
        }
        lastArgs = null;
        lastThis = null;
    };

    debounced.flush = () => {
        if (timeout !== null) {
            clearTimeout(timeout);
            timeout = null;
            const currentArgs = lastArgs;
            const currentThis = lastThis;
            lastArgs = null;
            lastThis = null;
            if (currentArgs) func.apply(currentThis, currentArgs);
        }
    };

    debounced.pending = () => timeout !== null;

    return debounced;
}

export function normalizeUrl(rawUrl, { keepHash = false } = {}) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim();
    if (!trimmed) return '';
    try {
        const url = new URL(trimmed);
        // Strip known tracking params while keeping meaningful params sorted
        for (const key of [...url.searchParams.keys()]) {
            if (TRACKING_PARAMS.has(key.toLowerCase())) {
                url.searchParams.delete(key);
            }
        }
        url.searchParams.sort();
        if (!keepHash) url.hash = '';
        url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');
        let path = url.pathname;
        if (path.length > 1 && path.endsWith('/')) {
            path = path.slice(0, -1);
        }
        const search = url.searchParams.toString();
        return `${url.protocol}//${url.host}${path}${search ? `?${search}` : ''}${keepHash ? url.hash : ''}`;
    } catch {
        return trimmed.toLowerCase().replace(/\/+$/, '');
    }
}

export function extractDomain(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    try {
        return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
        return '';
    }
}

export function formatDisplayUrl(rawUrl, maxLen = 48) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    try {
        const url = new URL(rawUrl);
        const host = url.hostname.replace(/^www\./, '');
        const rest = `${url.pathname === '/' ? '' : url.pathname}${url.search}`;
        return truncate(`${host}${rest}`, maxLen);
    } catch {
        return truncate(rawUrl, maxLen);
    }
}

export function truncate(str, maxLen = 60) {
    if (!str || typeof str !== 'string') return '';
    if (str.length <= maxLen) return str;
    return `${str.slice(0, Math.max(0, maxLen - 1))}…`;
}

export function isExcludedUrl(rawUrl, excludedDomains = []) {
    if (!rawUrl || !Array.isArray(excludedDomains) || excludedDomains.length === 0) return false;
    const domain = extractDomain(rawUrl);
    if (!domain) return false;
    return excludedDomains.some((pattern) => {
        const clean = String(pattern || '').trim().toLowerCase().replace(/^www\./, '');
        if (!clean) return false;
        return domain === clean || domain.endsWith(`.${clean}`);
    });
}

export function isRestrictedUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return true;
    const lower = rawUrl.toLowerCase();
    if (RESTRICTED_PREFIXES.some((p) => lower.startsWith(p))) return true;
    try {
        const url = new URL(rawUrl);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;
        if (RESTRICTED_HOSTS.includes(url.hostname.toLowerCase())) {
            // Only chromewebstore and addons.mozilla.org block injection; chrome.google.com/webstore too
            if (url.hostname.toLowerCase() !== 'chrome.google.com' || url.pathname.startsWith('/webstore')) {
                return true;
            }
        }
        if (url.pathname.toLowerCase().endsWith('.pdf')) return true;
        return false;
    } catch {
        return true;
    }
}

export function isSafeNavigableUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    try {
        const url = new URL(rawUrl);
        return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
        return false;
    }
}

export function formatRelativeTime(timestampMs, nowMs = Date.now()) {
    if (!timestampMs || !Number.isFinite(timestampMs)) return '';
    const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
    if (diffSec < 60) return 'just now';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 30) return `${diffDay}d ago`;
    const diffMonth = Math.floor(diffDay / 30);
    if (diffMonth < 12) return `${diffMonth}mo ago`;
    return `${Math.floor(diffMonth / 12)}y ago`;
}

export function generateNonce() {
    if (globalThis.crypto?.randomUUID) {
        return globalThis.crypto.randomUUID();
    }
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function parseDomainFilter(rawQuery) {
    const trimmed = (rawQuery || '').trim();
    const colonIndex = trimmed.indexOf(':');
    if (colonIndex > 0 && colonIndex < trimmed.length - 1) {
        const possiblePrefix = trimmed.slice(0, colonIndex).trim();
        // Avoid treating URLs like https://... as domain filters
        if (
            possiblePrefix.length > 0 &&
            !possiblePrefix.includes(' ') &&
            !possiblePrefix.includes('/') &&
            possiblePrefix.toLowerCase() !== 'http' &&
            possiblePrefix.toLowerCase() !== 'https'
        ) {
            return {
                filterDomain: possiblePrefix.toLowerCase(),
                textQuery: trimmed.slice(colonIndex + 1).trim(),
            };
        }
    }
    return { filterDomain: null, textQuery: trimmed };
}
