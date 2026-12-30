import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
    mergeSettings,
    importAllSettings,
    resetMemoryStorageForTests,
} from '../js/storage.js';
import {
    searchHistory,
    searchBookmarks,
    searchUnified,
    invalidateHistoryCache,
} from '../js/search.js';
import { getActionsForItem } from '../js/actions.js';

const ROOT = path.resolve(import.meta.dirname, '..');

describe('ship-readiness & regression tests', () => {
    it('strips unsafe customTheme variables at the storage merge/import boundary', async () => {
        resetMemoryStorageForTests();
        const merged = mergeSettings({
            theme: 'custom',
            customTheme: {
                name: 'Evil',
                variables: {
                    '--bg-overlay': 'rgba(0,0,0,0.9)',
                    '--bad': 'red; background: url(https://evil.test)',
                    '--expr': 'expression(alert(1))',
                    'not-a-var': 'blue',
                },
            },
        });
        assert.deepEqual(merged.customTheme.variables, {
            '--bg-overlay': 'rgba(0,0,0,0.9)',
        });

        await importAllSettings({
            settings: {
                theme: 'custom',
                customTheme: { name: 'BadOnly', variables: { '--x': 'url(http://bad)' } },
            },
        });
        const bad = mergeSettings({
            customTheme: { name: 'BadOnly', variables: { '--x': 'url(http://bad)' } },
        });
        assert.equal(bad.customTheme, null);
    });

    it('uses fast small slices on empty initial open (history + bookmarks.getRecent)', async () => {
        invalidateHistoryCache();
        const prevChrome = globalThis.chrome;
        const calls = [];
        globalThis.chrome = {
            runtime: {},
            history: {
                search: (opts, cb) => {
                    calls.push({ api: 'history.search', ...opts });
                    cb([{ id: '1', title: 'Docs', url: 'https://example.com/docs', lastVisitTime: Date.now(), visitCount: 3 }]);
                },
            },
            bookmarks: {
                getRecent: (count, cb) => {
                    calls.push({ api: 'bookmarks.getRecent', count });
                    cb([{ id: 'b1', title: 'GitHub', url: 'https://github.com/', dateAdded: Date.now() }]);
                },
                getTree: (cb) => {
                    calls.push({ api: 'bookmarks.getTree' });
                    cb([]);
                },
            },
            tabs: {
                query: (_q, cb) => cb([{ id: 1, windowId: 1, title: 'Active', url: 'https://example.com/', active: true }]),
            },
        };
        try {
            const emptyRes = await searchUnified('', null, {
                sources: { tabs: true, bookmarks: true, history: true, closed: true },
                maxResults: 20,
            });
            assert.ok(emptyRes.length >= 2);
            const hCall = calls.find((c) => c.api === 'history.search');
            assert.ok(hCall && hCall.maxResults <= 80, `Expected small initial history slice, got ${hCall?.maxResults}`);
            assert.ok(calls.some((c) => c.api === 'bookmarks.getRecent'));
            assert.ok(!calls.some((c) => c.api === 'bookmarks.getTree'));

            // Typing a query uses full warm cache + targeted startTime:0 search
            calls.length = 0;
            await searchHistory('docs', null, { maxResults: 10 });
            assert.ok(calls.some((c) => c.api === 'history.search' && c.text === 'docs' && c.startTime === 0));

            await searchBookmarks('git');
            assert.ok(calls.some((c) => c.api === 'bookmarks.getTree'));
            calls.length = 0;
            await searchBookmarks('github');
            // Cached tree — should NOT re-query getTree within TTL
            assert.ok(!calls.some((c) => c.api === 'bookmarks.getTree'));
        } finally {
            globalThis.chrome = prevChrome;
            invalidateHistoryCache();
        }
    });

    it('catches tab API failures inside Quick Actions and surfaces a toast', async () => {
        const prevChrome = globalThis.chrome;
        const toasts = [];
        globalThis.chrome = {
            runtime: { lastError: null },
            tabs: {
                remove: (_id, cb) => {
                    globalThis.chrome.runtime.lastError = { message: 'No tab with id: 999' };
                    cb();
                    globalThis.chrome.runtime.lastError = null;
                },
            },
        };
        try {
            const actions = getActionsForItem(
                { id: 999, windowId: 1, title: 'Gone', url: 'https://example.com', isTab: true },
                { onToast: (msg) => toasts.push(msg) }
            );
            const closeAction = actions.find((a) => a.id === 'close-tab');
            assert.ok(closeAction);
            await closeAction.run();
            assert.ok(toasts.some((m) => m.includes('999') || m.includes('closed')));
        } finally {
            globalThis.chrome = prevChrome;
        }
    });

    it('has clean, valid Chrome and Firefox packaged manifest outputs (when dist exists)', () => {
        const chromeManifestPath = path.join(ROOT, 'dist', 'chrome', 'manifest.json');
        const firefoxManifestPath = path.join(ROOT, 'dist', 'firefox', 'manifest.json');
        if (!fs.existsSync(chromeManifestPath) || !fs.existsSync(firefoxManifestPath)) {
            return; // Build hasn't run yet
        }

        const chromeManifest = JSON.parse(fs.readFileSync(chromeManifestPath, 'utf8'));
        const ffManifest = JSON.parse(fs.readFileSync(firefoxManifestPath, 'utf8'));

        assert.equal(chromeManifest.manifest_version, 3);
        assert.equal(ffManifest.manifest_version, 3);
        assert.equal(chromeManifest.version, ffManifest.version);
        assert.ok(!(chromeManifest.permissions || []).includes('<all_urls>'));
        assert.ok(!(ffManifest.permissions || []).includes('<all_urls>'));
        assert.ok(!(ffManifest.permissions || []).includes('favicon'));
        assert.ok(ffManifest.browser_specific_settings?.gecko?.id);
        assert.ok(fs.existsSync(path.join(ROOT, 'dist', 'chrome', 'js', 'boot.js')));
        assert.ok(fs.existsSync(path.join(ROOT, 'dist', 'firefox', 'js', 'boot.js')));
        assert.ok(!fs.existsSync(path.join(ROOT, 'dist', 'chrome', 'tests')));
        assert.ok(!fs.existsSync(path.join(ROOT, 'dist', 'chrome', 'scripts')));
        assert.ok(!fs.existsSync(path.join(ROOT, 'dist', 'chrome', 'icons', 'readme_logo.png')));
        assert.ok(!chromeManifest.web_accessible_resources?.some((w) => w.use_dynamic_url));
    });
});
