import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    sanitizeTabsForModel,
    planDeterministic,
    parseModelJson,
    validateActionPlan,
    describeAction,
} from '../js/ai-planner.js';
import {
    isLocalEndpoint,
    getRequiredOriginsForProvider,
    buildClaudeRequest,
    buildGeminiRequest,
} from '../js/ai-providers.js';
import {
    loadAiKeys,
    saveAiKeys,
    exportAllSettings,
    resetMemoryStorageForTests,
} from '../js/storage.js';

const MOCK_TABS = [
    { id: 1, title: 'GitHub — flashback', url: 'https://github.com/asudarsanan/flashback?token=secret123', pinned: true, active: true, audible: false, groupId: -1 },
    { id: 2, title: 'MDN backdrop-filter', url: 'https://developer.mozilla.org/en-US/docs/Web/CSS/backdrop-filter', pinned: false, active: false, audible: false, groupId: -1 },
    { id: 3, title: 'Lo-Fi Radio — YouTube', url: 'https://www.youtube.com/watch?v=abc', pinned: false, active: false, audible: true, mutedInfo: { muted: false }, groupId: -1 },
    { id: 4, title: 'Funny Cats — YouTube', url: 'https://www.youtube.com/watch?v=xyz', pinned: false, active: false, audible: false, mutedInfo: { muted: false }, groupId: -1 },
    { id: 5, title: 'GitHub — flashback dupe', url: 'https://www.github.com/asudarsanan/flashback/?token=secret123&utm_source=slack', pinned: false, active: false, audible: false, groupId: -1 },
];

describe('AI planner safety & sanitization', () => {
    it('strips full URLs, paths, and query tokens before sending to any model', () => {
        const safe = sanitizeTabsForModel(MOCK_TABS);
        assert.equal(safe[0].domain, 'github.com');
        assert.ok(!('url' in safe[0]));
        assert.ok(!JSON.stringify(safe).includes('secret123'));
    });

    it('restricts local LLM endpoints strictly to localhost / 127.0.0.1 / [::1]', () => {
        assert.equal(isLocalEndpoint('http://127.0.0.1:11434'), true);
        assert.equal(isLocalEndpoint('http://localhost:1234/v1'), true);
        assert.equal(isLocalEndpoint('http://[::1]:8080'), true);
        assert.equal(isLocalEndpoint('https://api.openai.com/v1'), false);
        assert.equal(isLocalEndpoint('http://evil.example.com:11434'), false);
    });

    it('parses fenced JSON blocks from smaller local models', () => {
        const raw = 'Sure! Here is the plan:\n```json\n{"summary":"Group Dev","actions":[{"type":"group_tabs","tabIds":[1,2],"title":"Dev","color":"blue"}]}\n```';
        const parsed = parseModelJson(raw);
        assert.equal(parsed.summary, 'Group Dev');
        assert.equal(parsed.actions.length, 1);
    });

    it('drops hallucinated IDs, unsupported actions, and protects pinned/active tabs on close', () => {
        const validated = validateActionPlan(
            {
                summary: 'Cleanup',
                actions: [
                    { type: 'eval_script', tabIds: [1] },
                    { type: 'close_tabs', tabIds: [1, 3, 999], reason: 'Distracting' },
                    { type: 'group_tabs', tabIds: [1, 2, 2, 888], title: 'Dev', color: 'invalid' },
                ],
            },
            MOCK_TABS
        );
        assert.equal(validated.actions.length, 2);
        assert.deepEqual(validated.actions[0].tabIds, [3]); // 1 protected, 999 dropped
        assert.deepEqual(validated.actions[1].tabIds, [1, 2]); // deduped, 888 dropped
        assert.equal(validated.actions[1].color, 'blue'); // defaulted safely
        assert.ok(validated.warnings.some((w) => w.includes('eval_script')));
        assert.ok(validated.warnings.some((w) => w.includes('Protected 1 pinned/active')));
    });

    it('allows closing pinned tabs only when explicitly requested', () => {
        const validated = validateActionPlan(
            { actions: [{ type: 'close_tabs', tabIds: [1, 3] }] },
            MOCK_TABS,
            { allowProtected: true }
        );
        assert.deepEqual(validated.actions[0].tabIds, [1, 3]);
    });
});

describe('deterministic fast-path planner', () => {
    it('plans group_tabs, close_tabs with except, mute audible, and dedupe without an LLM', () => {
        const groupPlan = planDeterministic('group github and mdn tabs as Dev green', MOCK_TABS);
        assert.equal(groupPlan?.source, 'rules');
        assert.equal(groupPlan?.actions[0].type, 'group_tabs');
        assert.equal(groupPlan?.actions[0].title, 'Dev');
        assert.equal(groupPlan?.actions[0].color, 'green');
        assert.deepEqual(groupPlan?.actions[0].tabIds, [1, 2, 5]);

        const closePlan = planDeterministic('close youtube tabs except lofi', MOCK_TABS);
        assert.equal(closePlan?.actions[0].type, 'close_tabs');
        assert.deepEqual(closePlan?.actions[0].tabIds, [4]);

        const mutePlan = planDeterministic('mute audible tabs', MOCK_TABS);
        assert.equal(mutePlan?.actions[0].type, 'mute_tabs');
        assert.deepEqual(mutePlan?.actions[0].tabIds, [3]);

        const dupePlan = planDeterministic('close dupes', MOCK_TABS);
        assert.equal(dupePlan?.actions[0].type, 'dedupe_tabs');
    });

    it('returns null on semantic prompts so the configured local LLM handles them', () => {
        assert.equal(planDeterministic('organize all my tabs by topic', MOCK_TABS), null);
        assert.equal(planDeterministic('close distracting tabs', MOCK_TABS), null);
    });

    it('formats crisp preview descriptions for actions', () => {
        const desc = describeAction({ type: 'group_tabs', tabIds: [1, 2], title: 'Dev', color: 'blue' }, MOCK_TABS);
        assert.equal(desc.title, 'Group 2 tabs as "Dev" (blue)');
        assert.ok(desc.subtitle.includes('github.com'));
        assert.equal(desc.danger, false);
    });
});

describe('Claude, Gemini, and Antigravity providers', () => {
    it('maps minimal optional host permissions per provider', () => {
        assert.deepEqual(getRequiredOriginsForProvider('off'), []);
        assert.deepEqual(getRequiredOriginsForProvider('builtin'), []);
        assert.deepEqual(getRequiredOriginsForProvider('claude'), ['https://api.anthropic.com/*']);
        assert.deepEqual(getRequiredOriginsForProvider('gemini'), ['https://generativelanguage.googleapis.com/*']);
        assert.deepEqual(getRequiredOriginsForProvider('antigravity'), ['http://localhost/*', 'http://127.0.0.1/*']);
    });

    it('builds valid Claude and Gemini requests without leaking full URL query tokens', () => {
        const claude = buildClaudeRequest('organize tabs', MOCK_TABS, { model: 'claude-haiku-4-5-20251001' }, 'sk-ant-test');
        assert.equal(claude.url, 'https://api.anthropic.com/v1/messages');
        assert.equal(claude.init.headers['x-api-key'], 'sk-ant-test');
        assert.equal(claude.init.headers['anthropic-dangerous-direct-browser-access'], 'true');
        assert.ok(!claude.init.body.includes('secret123'));

        const gemini = buildGeminiRequest('organize tabs', MOCK_TABS, { model: 'gemini-2.5-flash' }, 'AIza-test');
        assert.equal(gemini.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
        assert.equal(gemini.init.headers['x-goog-api-key'], 'AIza-test');
        assert.ok(!gemini.init.body.includes('secret123'));

        assert.throws(() => buildClaudeRequest('x', MOCK_TABS, {}, ''), /API key/);
        assert.throws(() => buildGeminiRequest('x', MOCK_TABS, {}, ''), /API key/);
    });

    it('keeps API keys strictly in local storage and excludes them from JSON backups', async () => {
        resetMemoryStorageForTests();
        await saveAiKeys({ claude: 'sk-ant-secret', gemini: 'AIza-secret' });
        const loaded = await loadAiKeys();
        assert.equal(loaded.claude, 'sk-ant-secret');
        assert.equal(loaded.gemini, 'AIza-secret');

        const backup = await exportAllSettings();
        assert.ok(!JSON.stringify(backup).includes('sk-ant-secret'));
        assert.ok(!JSON.stringify(backup).includes('AIza-secret'));
    });
});
