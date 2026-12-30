// Cross-browser API adapter for Chromium (chrome.*) and Firefox (browser.*).

export function getApi() {
    if (typeof globalThis.browser !== 'undefined' && globalThis.browser?.runtime) {
        return globalThis.browser;
    }
    if (typeof globalThis.chrome !== 'undefined' && globalThis.chrome?.runtime) {
        return globalThis.chrome;
    }
    return null;
}

export function isFirefox() {
    if (typeof navigator !== 'undefined' && /Firefox\//.test(navigator.userAgent)) {
        return true;
    }
    return Boolean(typeof globalThis.browser !== 'undefined' && globalThis.browser?.runtime?.getBrowserInfo);
}

export function isEdge() {
    return typeof navigator !== 'undefined' && /Edg\//.test(navigator.userAgent);
}

export function getShortcutsPageUrl() {
    if (isFirefox()) return 'about:addons';
    if (isEdge()) return 'edge://extensions/shortcuts';
    return 'chrome://extensions/shortcuts';
}

export function supportsChromeFaviconApi() {
    const api = getApi();
    if (!api?.runtime?.getURL || isFirefox()) return false;
    try {
        const manifest = api.runtime.getManifest?.();
        return Array.isArray(manifest?.permissions) && manifest.permissions.includes('favicon');
    } catch {
        return false;
    }
}

export function getFaviconUrl(pageUrl) {
    if (!pageUrl || !/^https?:\/\//.test(pageUrl)) return null;
    const api = getApi();
    if (!api?.runtime?.getURL || !supportsChromeFaviconApi()) return null;
    try {
        const url = new URL(api.runtime.getURL('/_favicon/'));
        url.searchParams.set('pageUrl', pageUrl);
        url.searchParams.set('size', '32');
        return url.toString();
    } catch {
        return null;
    }
}

export function isPromiseApi() {
    return typeof globalThis.browser !== 'undefined' && Boolean(globalThis.browser?.runtime);
}

// Promise wrapper that works with both Promise-only browser.* (Firefox) and callback-based chrome.*
export function callApi(fn, ...args) {
    if (isPromiseApi()) {
        try {
            return Promise.resolve(fn(...args));
        } catch (err) {
            return Promise.reject(err);
        }
    }
    return new Promise((resolve, reject) => {
        try {
            let settled = false;
            const maybePromise = fn(...args, (result) => {
                if (settled) return;
                settled = true;
                const api = getApi();
                const lastError = api?.runtime?.lastError;
                if (lastError) {
                    reject(new Error(lastError.message || String(lastError)));
                } else {
                    resolve(result);
                }
            });
            if (maybePromise && typeof maybePromise.then === 'function') {
                maybePromise.then(
                    (res) => {
                        if (!settled) {
                            settled = true;
                            resolve(res);
                        }
                    },
                    (err) => {
                        if (!settled) {
                            settled = true;
                            reject(err);
                        }
                    }
                );
            }
        } catch (err) {
            reject(err);
        }
    });
}
