import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { buildBangUrl, matchBang, listBangResults } from '../js/bangs.js';
import { handleCalculator, getHelpCommands, autocompleteCommand } from '../js/commands.js';
import { getActionsForItem } from '../js/actions.js';
import { sanitizeCustomTheme, getAvailableThemes } from '../js/theme.js';
import {
    loadSettings,
    saveSettings,
    exportAllSettings,
    importAllSettings,
    resetMemoryStorageForTests,
} from '../js/storage.js';
import {
    recordSelection,
    getFrecencyBoostMap,
    clearFrecency,
    resetFrecencyCache,
} from '../js/frecency.js';
import {
    saveWorkspace,
    listWorkspaces,
    findWorkspace,
    deleteWorkspace,
} from '../js/workspaces.js';

describe('bangs', () => {
    it('builds encoded bang URLs and rejects unsafe schemes', () => {
        assert.equal(buildBangUrl('https://github.com/search?q=%s', 'react router'), 'https://github.com/search?q=react%20router');
        assert.equal(buildBangUrl('javascript:alert(%s)', 'x'), null);
    });

    it('matches configured bangs and lists filtered help entries', () => {
        const hit = matchBang('gh flashback');
        assert.equal(hit?.url, 'https://github.com/search?q=flashback');
        assert.equal(matchBang('/tabs foo'), null);
        assert.equal(matchBang('= 1+1'), null);
        assert.ok(listBangResults('git').some((r) => r.title.startsWith('gh')));
    });
});

describe('commands', () => {
    it('exposes safe calculator command result with swatch color', () => {
        const res = handleCalculator('#0a84ff');
        assert.equal(res.ok, true);
        assert.equal(res.swatchColor, '#0a84ff');
        assert.equal(res.copyValue, 'rgb(10, 132, 255)');
    });

    it('filters help commands and autocompletes prefixes', () => {
        const dupes = getHelpCommands('/dup');
        assert.ok(dupes.some((c) => c.title.startsWith('/dupes')));
        assert.equal(autocompleteCommand('/dup'), '/dupes');
        assert.equal(autocompleteCommand('/bo'), '/bookmarks ');
        assert.equal(autocompleteCommand('plain'), null);

        // When AI is disabled, /ai is hidden from help and autocomplete
        assert.ok(getHelpCommands('/', { aiEnabled: true }).some((c) => c.title.startsWith('/ai')));
        assert.ok(!getHelpCommands('/', { aiEnabled: false }).some((c) => c.title.startsWith('/ai')));
        assert.ok(!getHelpCommands('/ai', { aiEnabled: false }).some((c) => c.title.startsWith('/ai')));
        assert.equal(autocompleteCommand('/a', { aiEnabled: false }), '/audible');
    });

    it('attaches single-key shortcuts matching visible Quick Action hints', () => {
        const tabActions = getActionsForItem({ id: 1, windowId: 1, title: 'Docs', url: 'https://example.com', isTab: true });
        assert.equal(tabActions.find((a) => a.id === 'toggle-pin')?.shortcut, 'p');
        assert.equal(tabActions.find((a) => a.id === 'toggle-mute')?.shortcut, 'm');
        assert.equal(tabActions.find((a) => a.id === 'close-tab')?.shortcut, 'w');
        assert.equal(tabActions.find((a) => a.id === 'copy-url')?.shortcut, 'c');
        assert.equal(tabActions.find((a) => a.id === 'copy-md')?.shortcut, 'k');
        assert.equal(tabActions.find((a) => a.id === 'open-incognito')?.shortcut, 'i');
    });
});

describe('theme sanitization', () => {
    it('accepts safe CSS variables and strips injection attempts', () => {
        const safe = sanitizeCustomTheme({
            name: 'Ocean',
            variables: {
                '--bg-overlay': 'rgba(10, 35, 66, 0.85)',
                '--input-color': '#ffffff',
                '--bad-prop': 'red',
                '--title-color': 'red; background: url(https://evil.test)',
                '--url-color': 'expression(alert(1))',
            },
        });
        assert.equal(safe.name, 'Ocean');
        assert.deepEqual(safe.variables, {
            '--bg-overlay': 'rgba(10, 35, 66, 0.85)',
            '--input-color': '#ffffff',
        });
        assert.ok(getAvailableThemes(safe).includes('custom'));
    });

    it('rejects theme objects with zero valid variables', () => {
        assert.throws(() => sanitizeCustomTheme({ '--unknown': 'red' }));
    });
});

describe('storage, frecency, and workspaces', () => {
    beforeEach(async () => {
        resetMemoryStorageForTests();
        resetFrecencyCache();
    });

    it('persists, merges, exports, and imports settings', async () => {
        await saveSettings({ theme: 'nord', keybindingMode: 'vim', maxResults: 30, excludedDomains: ['Bank.com', 'bank.com'] });
        const loaded = await loadSettings();
        assert.equal(loaded.theme, 'nord');
        assert.equal(loaded.keybindingMode, 'vim');
        assert.equal(loaded.maxResults, 30);
        assert.deepEqual(loaded.excludedDomains, ['bank.com']);

        const backup = await exportAllSettings();
        resetMemoryStorageForTests();
        const restored = await importAllSettings(backup);
        assert.equal(restored.theme, 'nord');
        assert.equal(restored.keybindingMode, 'vim');
    });

    it('records and boosts frecency for selected URLs', async () => {
        await recordSelection('gh', 'https://www.github.com/asudarsanan/flashback/');
        await recordSelection('gh', 'https://github.com/asudarsanan/flashback');
        const map = await getFrecencyBoostMap('gh');
        assert.ok((map.get('https://github.com/asudarsanan/flashback') || 0) > 20);
        await clearFrecency();
        const afterClear = await getFrecencyBoostMap('gh');
        assert.equal(afterClear.size, 0);
    });

    it('saves, finds, updates, and deletes workspaces', async () => {
        const ws = await saveWorkspace('Deep Work', [
            { title: 'GitHub', url: 'https://github.com', pinned: true },
            { title: 'Internal', url: 'chrome://settings' },
        ]);
        assert.equal(ws.tabs.length, 1);
        assert.equal(ws.tabs[0].pinned, true);

        const found = await findWorkspace('deep');
        assert.equal(found.length, 1);

        assert.equal(await deleteWorkspace(ws.id), true);
        assert.equal((await listWorkspaces()).length, 0);
    });
});
