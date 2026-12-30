import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    DEFAULT_WORKFLOWS,
    sanitizeTrigger,
    makeUniqueTrigger,
    sanitizeStep,
    sanitizeWorkflow,
    sanitizeWorkflowList,
    planWorkflow,
    describeAction,
    executeWorkflowPlan,
    findWorkflows,
    matchWorkflowsForUnifiedSearch,
    getEffectiveWorkflows,
} from '../js/workflows.js';
import {
    saveSettings,
    loadSettings,
    exportAllSettings,
    importAllSettings,
    resetMemoryStorageForTests,
} from '../js/storage.js';

const MOCK_TABS = [
    { id: 1, windowId: 1, index: 0, title: 'GitHub — flashback', url: 'https://github.com/asudarsanan/flashback', pinned: true, active: false, audible: false, groupId: 10, _currentWindow: true },
    { id: 2, windowId: 1, index: 1, title: 'GitHub — PR #42', url: 'https://github.com/asudarsanan/flashback/pull/42', pinned: false, active: true, audible: false, groupId: 10, _currentWindow: true },
    { id: 3, windowId: 1, index: 2, title: 'MDN backdrop-filter', url: 'https://developer.mozilla.org/en-US/docs/Web/CSS/backdrop-filter', pinned: false, active: false, audible: false, groupId: -1, _currentWindow: true },
    { id: 4, windowId: 1, index: 3, title: 'Lo-Fi Radio — YouTube', url: 'https://www.youtube.com/watch?v=abc', pinned: false, active: false, audible: true, mutedInfo: { muted: false }, groupId: 20, _currentWindow: true },
    { id: 5, windowId: 1, index: 4, title: 'Reddit r/programming', url: 'https://www.reddit.com/r/programming/', pinned: false, active: false, audible: false, groupId: -1, _currentWindow: true },
    { id: 6, windowId: 1, index: 5, title: 'GitHub — flashback dupe', url: 'https://www.github.com/asudarsanan/flashback/?utm_source=slack', pinned: false, active: false, audible: false, groupId: -1, _currentWindow: true },
    { id: 7, windowId: 2, index: 0, title: 'Google Meet', url: 'https://meet.google.com/abc-def', pinned: false, active: false, audible: true, mutedInfo: { muted: false }, groupId: -1 },
];

const MOCK_GROUPS = [
    { id: 10, title: 'Dev', color: 'blue', collapsed: false },
    { id: 20, title: 'Media', color: 'red', collapsed: true },
];

describe('workflow sanitization & presets', () => {
    it('ships valid, enabled default workflows covering core scenarios', () => {
        const ids = DEFAULT_WORKFLOWS.map((w) => w.id);
        assert.ok(ids.includes('group-by-domain'));
        assert.ok(ids.includes('close-all-groups'));
        assert.ok(ids.includes('ungroup-all'));
        assert.ok(ids.includes('collapse-groups'));
        assert.ok(ids.includes('expand-groups'));
        assert.ok(ids.includes('focus-mode'));
        assert.ok(ids.includes('clean-dupes'));
        assert.ok(ids.includes('end-of-day'));
        for (const wf of DEFAULT_WORKFLOWS) {
            const clean = sanitizeWorkflow(wf);
            assert.ok(clean, `Preset ${wf.id} must sanitize cleanly`);
            assert.equal(clean.steps.length, wf.steps.length);
        }
    });

    it('drops invalid step types, sanitizes triggers, and enforces defaults', () => {
        assert.equal(sanitizeTrigger('/Focus Mode!'), 'focusmode');
        assert.equal(sanitizeStep({ type: 'eval_js' }), null);
        const step = sanitizeStep({ type: 'close_matching', domains: ['WWW.YouTube.COM', 'youtube.com', 'reddit.com'] });
        assert.deepEqual(step.domains, ['youtube.com', 'reddit.com']);
        assert.equal(step.protectPinned, true);
        assert.equal(step.protectActive, true);
        assert.equal(sanitizeWorkflow({ name: 'Empty', steps: [{ type: 'bad' }] }), null);
        const cleanList = sanitizeWorkflowList([
            { id: 'dup', name: 'One', steps: [{ type: 'ungroup_all' }] },
            { id: 'dup', name: 'Two', steps: [{ type: 'ungroup_all' }] },
        ]);
        assert.notEqual(cleanList[0].id, cleanList[1].id);
    });
});

describe('workflow planner', () => {
    it('plans Group by Domain, Close All Groups, Ungroup All, and Collapse/Expand', () => {
        const byDomain = planWorkflow(DEFAULT_WORKFLOWS.find((w) => w.id === 'group-by-domain'), MOCK_TABS, MOCK_GROUPS);
        assert.equal(byDomain.actions.length, 1);
        assert.equal(byDomain.actions[0].type, 'group_tabs');
        assert.equal(byDomain.actions[0].title, 'Github');
        assert.deepEqual(byDomain.actions[0].tabIds, [1, 2, 6]);

        const closeGroups = planWorkflow(DEFAULT_WORKFLOWS.find((w) => w.id === 'close-all-groups'), MOCK_TABS, MOCK_GROUPS);
        assert.equal(closeGroups.actions[0].type, 'close_tabs');
        assert.deepEqual(closeGroups.actions[0].tabIds, [4]); // 1 pinned & 2 active protected!
        assert.ok(closeGroups.warnings.some((w) => w.includes('Protected 2')));

        const ungroup = planWorkflow(DEFAULT_WORKFLOWS.find((w) => w.id === 'ungroup-all'), MOCK_TABS, MOCK_GROUPS);
        assert.equal(ungroup.actions[0].type, 'ungroup_tabs');
        assert.deepEqual(ungroup.actions[0].tabIds, [1, 2, 4]);

        const collapse = planWorkflow(DEFAULT_WORKFLOWS.find((w) => w.id === 'collapse-groups'), MOCK_TABS, MOCK_GROUPS);
        assert.deepEqual(collapse.actions[0].groupIds, [10]);

        const expand = planWorkflow(DEFAULT_WORKFLOWS.find((w) => w.id === 'expand-groups'), MOCK_TABS, MOCK_GROUPS);
        assert.deepEqual(expand.actions[0].groupIds, [20]);
    });

    it('plans Focus Mode with meeting audio exemption, closes distractions BEFORE grouping', () => {
        const focus = planWorkflow(DEFAULT_WORKFLOWS.find((w) => w.id === 'focus-mode'), MOCK_TABS, MOCK_GROUPS);
        const mute = focus.actions.find((a) => a.type === 'mute_tabs');
        assert.deepEqual(mute?.tabIds, [4]); // Meet tab #7 exempted!
        const close = focus.actions.find((a) => a.type === 'close_tabs');
        assert.deepEqual(close?.tabIds, [4, 5]);
        assert.ok(focus.actions.some((a) => a.type === 'group_tabs'));
        // Closed tab #4 must NOT be grouped after close_matching runs first
        const groupTabs = focus.actions.filter((a) => a.type === 'group_tabs').flatMap((a) => a.tabIds);
        assert.ok(!groupTabs.includes(4));
    });

    it('covers close_left, unmute_all, pin_matching, unpin_all, move_matching, empty guards, and missing tabGroups', async () => {
        assert.equal(makeUniqueTrigger('focus', DEFAULT_WORKFLOWS), 'focus2');
        assert.equal(makeUniqueTrigger('focus', [...DEFAULT_WORKFLOWS, { trigger: 'focus2' }]), 'focus3');

        // Empty filter guards skip instead of matching every tab
        const emptyGuards = planWorkflow(
            sanitizeWorkflow({
                name: 'Empty',
                steps: [
                    { type: 'pin_matching', domains: [], keywords: [] },
                    { type: 'move_matching_to_window', domains: [], keywords: [] },
                    { type: 'group_matching', domains: [], keywords: [], title: 'All' },
                ],
            }),
            MOCK_TABS,
            MOCK_GROUPS
        );
        assert.equal(emptyGuards.actions.length, 0);
        assert.equal(emptyGuards.warnings.length, 3);

        // close_left, unmute_all, pin_matching, unpin_all, move_matching_to_window
        const mutedTabs = MOCK_TABS.map((t) => (t.id === 4 ? { ...t, mutedInfo: { muted: true } } : t));
        const multi = planWorkflow(
            sanitizeWorkflow({
                name: 'Multi',
                steps: [
                    { type: 'close_left', protectPinned: true },
                    { type: 'unmute_all', scope: 'current_window' },
                    { type: 'pin_matching', domains: ['reddit.com'], scope: 'current_window' },
                    { type: 'unpin_all', scope: 'current_window' },
                    { type: 'move_matching_to_window', keywords: ['mdn'], scope: 'current_window' },
                ],
            }),
            mutedTabs,
            MOCK_GROUPS
        );
        assert.ok(multi.warnings.some((w) => w.includes('Protected 1')));
        assert.ok(multi.actions.some((a) => a.type === 'unmute_tabs' && a.tabIds[0] === 4));
        assert.ok(multi.actions.some((a) => a.type === 'pin_tabs' && a.tabIds[0] === 5));
        assert.ok(multi.actions.some((a) => a.type === 'unpin_tabs' && a.tabIds[0] === 1));
        assert.ok(multi.actions.some((a) => a.type === 'move_to_window' && a.tabIds[0] === 3));

        // Non-http close omits "(saves undo snapshot)" label
        const nonHttpDesc = describeAction({ type: 'close_tabs', tabIds: [99] }, [{ id: 99, url: 'chrome://settings' }]);
        assert.ok(!nonHttpDesc.title.includes('undo snapshot'));

        // Missing tabGroups reports unavailability cleanly
        const prevChrome = globalThis.chrome;
        globalThis.chrome = { runtime: {} };
        try {
            const res = await executeWorkflowPlan([{ type: 'collapse_groups', groupIds: [10] }], MOCK_TABS, 'Collapse');
            assert.ok(res.summary.includes('unavailable'));
        } finally {
            globalThis.chrome = prevChrome;
        }
    });

    it('plans Close Right, Close Others, End of Day, and custom keyword groups', () => {
        const right = planWorkflow(DEFAULT_WORKFLOWS.find((w) => w.id === 'close-right'), MOCK_TABS, MOCK_GROUPS);
        assert.deepEqual(right.actions[0].tabIds, [3, 4, 5, 6]);

        const eod = planWorkflow(DEFAULT_WORKFLOWS.find((w) => w.id === 'end-of-day'), MOCK_TABS, MOCK_GROUPS);
        assert.ok(eod.actions.some((a) => a.type === 'save_workspace'));
        assert.ok(eod.actions.filter((a) => a.type === 'close_tabs').length >= 1);
        // Ensure no duplicate tabId appears across multiple close_tabs steps
        const closedIds = eod.actions.filter((a) => a.type === 'close_tabs').flatMap((a) => a.tabIds);
        assert.equal(new Set(closedIds).size, closedIds.length);

        const custom = sanitizeWorkflow({
            name: 'Docs Bundle',
            trigger: 'docs',
            steps: [{ type: 'group_matching', keywords: ['mdn'], title: 'Docs', color: 'purple', scope: 'current_window' }],
        });
        const docsPlan = planWorkflow(custom, MOCK_TABS, MOCK_GROUPS);
        assert.deepEqual(docsPlan.actions[0].tabIds, [3]);
        assert.equal(docsPlan.actions[0].title, 'Docs');
        assert.equal(describeAction(docsPlan.actions[0], MOCK_TABS).title, 'Group 1 tab as "Docs" (purple)');
    });
});

describe('workflow execution & storage', () => {
    it('saves a single undo snapshot before closing tabs and groups per window', async () => {
        resetMemoryStorageForTests();
        const prevChrome = globalThis.chrome;
        const log = [];
        globalThis.chrome = {
            runtime: { lastError: null },
            tabs: {
                group: (opts, cb) => { log.push(['group', opts]); cb(99); },
                ungroup: (ids, cb) => { log.push(['ungroup', ids]); cb(); },
                remove: (ids, cb) => { log.push(['remove', ids]); cb(); },
                update: (id, props, cb) => { log.push(['update', id, props]); cb(); },
            },
            tabGroups: {
                update: (id, props, cb) => { log.push(['groupUpdate', id, props]); cb(); },
            },
        };
        try {
            const crossTabs = [
                { id: 1, windowId: 1, title: 'A', url: 'https://github.com/a' },
                { id: 2, windowId: 2, title: 'B', url: 'https://github.com/b' },
                { id: 3, windowId: 1, title: 'C', url: 'https://youtube.com/c' },
            ];
            const res = await executeWorkflowPlan([
                { type: 'group_tabs', tabIds: [1, 2], title: 'GH', color: 'blue' },
                { type: 'close_tabs', tabIds: [3], reason: 'Distraction' },
                { type: 'collapse_groups', groupIds: [10] },
            ], crossTabs, 'Focus');
            assert.equal(log.filter((l) => l[0] === 'group').length, 2); // grouped per window!
            assert.ok(log.some((l) => l[0] === 'remove' && l[1][0] === 3));
            assert.ok(log.some((l) => l[0] === 'groupUpdate' && l[1] === 10 && l[2].collapsed === true));
            assert.ok(res.undoWorkspace?.name.startsWith('Undo Focus'));
        } finally {
            globalThis.chrome = prevChrome;
        }
    });

    it('persists workflows in settings backup and matches triggers in search', async () => {
        resetMemoryStorageForTests();
        const custom = [sanitizeWorkflow({ id: 'w1', name: 'Morning Prep', trigger: 'morning', steps: [{ type: 'expand_all_groups' }] })];
        await saveSettings({ workflows: custom });
        const loaded = await loadSettings();
        assert.equal(getEffectiveWorkflows(loaded).length, 1);

        const backup = await exportAllSettings();
        resetMemoryStorageForTests();
        await importAllSettings(backup);
        const restored = await loadSettings();
        assert.equal(restored.workflows[0].trigger, 'morning');

        assert.equal(findWorkflows(DEFAULT_WORKFLOWS, 'focus').length, 1);
        assert.equal(matchWorkflowsForUnifiedSearch(DEFAULT_WORKFLOWS, 'eod')[0]?.id, 'end-of-day');
        assert.equal(matchWorkflowsForUnifiedSearch(DEFAULT_WORKFLOWS, '/eod').length, 0);
        assert.equal(matchWorkflowsForUnifiedSearch(DEFAULT_WORKFLOWS, '= 1+1').length, 0);
    });
});
