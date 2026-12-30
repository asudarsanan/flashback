import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
    mergeSettings,
    saveSettings,
    loadSettings,
    storageGet,
    storageSet,
    importAllSettings,
    resetMemoryStorageForTests,
} from '../js/storage.js';
import { callApi, isPromiseApi } from '../js/browser.js';
import { applyTheme } from '../js/theme.js';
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

        // Non-allowlisted CSS variable must be dropped so applyTheme never throws on load
        const nonAllowlisted = mergeSettings({
            theme: 'custom',
            customTheme: { name: 'Foo', variables: { '--foo-not-allowed': 'red' } },
        });
        assert.equal(nonAllowlisted.customTheme, null);
        const fakeEl = { dataset: {}, style: { setProperty: () => {}, removeProperty: () => {} } };
        assert.equal(applyTheme(fakeEl, 'custom', { name: 'Foo', variables: { '--foo-not-allowed': 'red' } }), 'glass');
    });

    it('keeps workflows in storage.local (not sync) and migrates legacy sync workflows', async () => {
        resetMemoryStorageForTests();
        const sample = [{ id: 'w1', name: 'Test', trigger: 'test', steps: [{ type: 'ungroup_all' }] }];
        await saveSettings({ workflows: sample });
        const syncRaw = await storageGet('sync', ['settings']);
        assert.equal('workflows' in (syncRaw.settings || {}), false);
        const localRaw = await storageGet('local', ['workflows']);
        assert.equal(localRaw.workflows.length, 1);

        // Legacy sync migration
        resetMemoryStorageForTests();
        await storageSet('sync', { settings: { theme: 'nord', workflows: sample } });
        const migrated = await loadSettings();
        assert.equal(migrated.theme, 'nord');
        assert.equal(migrated.workflows.length, 1);
        const postSync = await storageGet('sync', ['settings']);
        assert.equal('workflows' in (postSync.settings || {}), false);

        // Workflows-only import preserves theme/settings & drops malformed workspaces
        await importAllSettings({
            version: 2,
            workflows: [{ id: 'w2', name: 'Two', trigger: 'two', steps: [{ type: 'expand_all_groups' }] }],
            workspaces: [{ bad: true }, { name: 'Valid', tabs: [] }],
        });
        const after = await loadSettings();
        assert.equal(after.theme, 'nord');
        assert.equal(after.workflows[0].id, 'w2');
        const ws = await storageGet('local', ['workspaces']);
        assert.equal(ws.workspaces.length, 1);
        assert.equal(ws.workspaces[0].name, 'Valid');
    });

    it('uses Promise-only browser.* without appending trailing callbacks (Firefox MV3)', async () => {
        const prevBrowser = globalThis.browser;
        const prevChrome = globalThis.chrome;
        let receivedArgs = -1;
        globalThis.chrome = undefined;
        globalThis.browser = {
            runtime: {},
            storage: {
                sync: {
                    get: (...args) => {
                        receivedArgs = args.length;
                        if (args.some((a) => typeof a === 'function')) {
                            throw new TypeError('Unexpected callback passed to Promise-only browser.* API');
                        }
                        return Promise.resolve({ settings: { theme: 'dracula' } });
                    },
                },
            },
        };
        try {
            assert.equal(isPromiseApi(), true);
            const res = await callApi(globalThis.browser.storage.sync.get, ['settings']);
            assert.equal(receivedArgs, 1);
            assert.equal(res.settings.theme, 'dracula');
        } finally {
            globalThis.browser = prevBrowser;
            globalThis.chrome = prevChrome;
        }
    });

    it('deduplicates concurrent in-flight warm history & bookmark calls', async () => {
        invalidateHistoryCache();
        const prevChrome = globalThis.chrome;
        let warmHistoryCalls = 0;
        let targetedHistoryCalls = 0;
        let bookmarkCalls = 0;
        globalThis.chrome = {
            runtime: {},
            history: {
                search: (opts, cb) => {
                    if (opts.text) targetedHistoryCalls++;
                    else warmHistoryCalls++;
                    setTimeout(() => cb([{ id: '1', title: 'Docs', url: 'https://example.com', lastVisitTime: Date.now() }]), 10);
                },
            },
            bookmarks: {
                getTree: (cb) => {
                    bookmarkCalls++;
                    setTimeout(() => cb([]), 10);
                },
            },
        };
        try {
            await Promise.all([
                searchHistory('d', null, { maxResults: 5 }),
                searchHistory('do', null, { maxResults: 5 }),
                searchBookmarks('a'),
                searchBookmarks('ab'),
            ]);
            assert.equal(warmHistoryCalls, 1);
            assert.equal(targetedHistoryCalls, 1);
            assert.equal(bookmarkCalls, 1);
        } finally {
            globalThis.chrome = prevChrome;
            invalidateHistoryCache();
        }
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

    it('has clean, valid Chrome and Firefox packaged manifest outputs', () => {
        const chromeManifestPath = path.join(ROOT, 'dist', 'chrome', 'manifest.json');
        const firefoxManifestPath = path.join(ROOT, 'dist', 'firefox', 'manifest.json');
        if (!fs.existsSync(chromeManifestPath) || !fs.existsSync(firefoxManifestPath)) {
            assert.ok(!process.env.CI, 'dist/ manifests must exist in CI (build before test)');
            return;
        }

        const chromeManifest = JSON.parse(fs.readFileSync(chromeManifestPath, 'utf8'));
        const ffManifest = JSON.parse(fs.readFileSync(firefoxManifestPath, 'utf8'));

        assert.equal(chromeManifest.manifest_version, 3);
        assert.equal(ffManifest.manifest_version, 3);
        assert.equal(chromeManifest.version, ffManifest.version);
        assert.ok((chromeManifest.permissions || []).includes('tabGroups'));
        assert.ok((ffManifest.permissions || []).includes('tabGroups'));
        assert.ok(parseFloat(ffManifest.browser_specific_settings?.gecko?.strict_min_version) >= 139);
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
