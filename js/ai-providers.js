// AI provider adapters for Flashback /ai actions:
// - Chrome Built-in AI (Gemini Nano, on-device)
// - Ollama (localhost)
// - OpenAI-compatible local servers (LM Studio / llama.cpp on localhost)
// - Claude (Anthropic Messages API, BYO key stored only in storage.local)
// - Gemini (Google Gemini REST API, BYO key stored only in storage.local)
// - Antigravity (local bridge script backed by google-antigravity Python SDK)
//
// All providers are strictly opt-in and off by default.

import { getApi, callApi } from './browser.js';
import {
    ACTION_PLAN_SCHEMA,
    ALLOWED_GROUP_COLORS,
    planDeterministic,
    sanitizeTabsForModel,
    validateActionPlan,
} from './ai-planner.js';

export const LOCAL_AI_ORIGINS = ['http://localhost/*', 'http://127.0.0.1/*'];
export const ANTHROPIC_ORIGINS = ['https://api.anthropic.com/*'];
export const GEMINI_ORIGINS = ['https://generativelanguage.googleapis.com/*'];

export const PROVIDER_DEFAULTS = {
    off: { endpoint: '', model: '' },
    builtin: { endpoint: '', model: 'gemini-nano' },
    ollama: { endpoint: 'http://127.0.0.1:11434', model: 'qwen2.5:3b' },
    'openai-compatible': { endpoint: 'http://127.0.0.1:1234', model: 'local-model' },
    claude: { endpoint: 'https://api.anthropic.com', model: 'claude-haiku-4-5-20251001' },
    gemini: { endpoint: 'https://generativelanguage.googleapis.com', model: 'gemini-2.5-flash' },
    antigravity: { endpoint: 'http://127.0.0.1:17420', model: 'antigravity-sdk' },
};

export const PROVIDER_LABELS = {
    off: 'Off (AI & /ai disabled)',
    builtin: 'Chrome Built-in AI (Gemini Nano)',
    ollama: 'Ollama (localhost)',
    'openai-compatible': 'OpenAI-compatible (LM Studio / llama.cpp)',
    claude: 'Claude (Anthropic API)',
    gemini: 'Gemini (Google AI API)',
    antigravity: 'Antigravity (Local SDK Bridge)',
};

export const DEFAULT_AI_SETTINGS = {
    provider: 'off',
    endpoint: PROVIDER_DEFAULTS.ollama.endpoint,
    model: PROVIDER_DEFAULTS.ollama.model,
};

export function isLocalEndpoint(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    try {
        const url = new URL(rawUrl.trim());
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
        const host = url.hostname.toLowerCase();
        return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
    } catch {
        return false;
    }
}

export function getRequiredOriginsForProvider(provider) {
    if (provider === 'ollama' || provider === 'openai-compatible' || provider === 'antigravity') {
        return LOCAL_AI_ORIGINS;
    }
    if (provider === 'claude') return ANTHROPIC_ORIGINS;
    if (provider === 'gemini') return GEMINI_ORIGINS;
    return [];
}

export async function hasProviderHostPermission(provider) {
    const origins = getRequiredOriginsForProvider(provider);
    if (origins.length === 0) return true;
    const api = getApi();
    if (!api?.permissions?.contains) return false;
    try {
        return await callApi(api.permissions.contains.bind(api.permissions), { origins });
    } catch {
        return false;
    }
}

export async function requestProviderHostPermission(provider) {
    const origins = getRequiredOriginsForProvider(provider);
    if (origins.length === 0) return true;
    const api = getApi();
    if (!api?.permissions?.request) return false;
    return await callApi(api.permissions.request.bind(api.permissions), { origins });
}

export async function removeProviderHostPermission(provider) {
    const origins = getRequiredOriginsForProvider(provider);
    if (origins.length === 0) return true;
    const api = getApi();
    if (!api?.permissions?.remove) return false;
    try {
        return await callApi(api.permissions.remove.bind(api.permissions), { origins });
    } catch {
        return false;
    }
}

// Backwards-compatible aliases
export const hasLocalAiHostPermission = () => hasProviderHostPermission('ollama');
export const requestLocalAiHostPermission = () => requestProviderHostPermission('ollama');
export const removeLocalAiHostPermission = () => removeProviderHostPermission('ollama');

export async function checkBuiltinAiAvailability() {
    try {
        if (typeof globalThis.LanguageModel?.availability === 'function') {
            return await globalThis.LanguageModel.availability();
        }
        if (typeof globalThis.ai?.languageModel?.capabilities === 'function') {
            const caps = await globalThis.ai.languageModel.capabilities();
            return caps?.available || 'unavailable';
        }
    } catch {
        return 'unavailable';
    }
    return 'unavailable';
}

export function buildSystemPrompt() {
    return [
        'You are a browser tab organizer inside Flashback.',
        'Return ONLY valid JSON matching {"summary": string, "actions": [...]}.',
        'Allowed action types:',
        '- {"type":"group_tabs","tabIds":[int],"title":string,"color":"' + ALLOWED_GROUP_COLORS.join('|') + '"}',
        '- {"type":"close_tabs","tabIds":[int],"reason":string}',
        '- {"type":"mute_tabs"|"unmute_tabs"|"pin_tabs"|"unpin_tabs"|"move_to_window","tabIds":[int]}',
        '- {"type":"save_workspace","tabIds":[int],"name":string}',
        '- {"type":"dedupe_tabs"}',
        'Only use tab IDs present in the provided tab list. Never invent IDs.',
        'Never include pinned or active tabs in close_tabs unless the user explicitly asks.',
    ].join('\n');
}

export function buildUserPrompt(instruction, liveTabs) {
    const safeTabs = sanitizeTabsForModel(liveTabs);
    return `Instruction: ${instruction}\n\nOpen tabs (JSON):\n${JSON.stringify(safeTabs)}`;
}

async function extractHttpErrorMessage(resp, label) {
    const raw = await resp.text().catch(() => '');
    if (raw) {
        try {
            const parsed = JSON.parse(raw);
            const msg = typeof parsed?.error === 'string'
                ? parsed.error
                : parsed?.error?.message || parsed?.message || '';
            if (msg) return `${label}: ${String(msg).slice(0, 140)}`;
        } catch {
            return `${label} (HTTP ${resp.status}): ${raw.slice(0, 120)}`;
        }
    }
    return `${label} returned HTTP ${resp.status}`;
}

async function runBuiltinModel(instruction, liveTabs) {
    const sys = buildSystemPrompt();
    const user = buildUserPrompt(instruction, liveTabs);
    let session = null;
    try {
        if (typeof globalThis.LanguageModel?.create === 'function') {
            if (typeof globalThis.LanguageModel.availability === 'function') {
                const status = await globalThis.LanguageModel.availability();
                if (status === 'unavailable' || status === 'no') {
                    throw new Error('Chrome Built-in AI is unavailable on this device/browser');
                }
            }
            try {
                session = await globalThis.LanguageModel.create({
                    initialPrompts: [{ role: 'system', content: sys }],
                });
            } catch {
                session = await globalThis.LanguageModel.create({ systemPrompt: sys });
            }
            try {
                return await session.prompt(user, { responseConstraint: ACTION_PLAN_SCHEMA });
            } catch {
                return await session.prompt(user);
            }
        }
        if (typeof globalThis.ai?.languageModel?.create === 'function') {
            session = await globalThis.ai.languageModel.create({ systemPrompt: sys });
            return await session.prompt(user);
        }
        throw new Error('Chrome Built-in AI is not available in this browser');
    } finally {
        session?.destroy?.();
    }
}

async function runOllama(instruction, liveTabs, aiSettings) {
    const base = (aiSettings.endpoint || PROVIDER_DEFAULTS.ollama.endpoint).replace(/\/+$/, '');
    if (!isLocalEndpoint(base)) {
        throw new Error('Only local endpoints (localhost / 127.0.0.1) are permitted for Ollama');
    }
    const payloadBase = {
        model: aiSettings.model || PROVIDER_DEFAULTS.ollama.model,
        stream: false,
        options: { temperature: 0.1 },
        messages: [
            { role: 'system', content: buildSystemPrompt() },
            { role: 'user', content: buildUserPrompt(instruction, liveTabs) },
        ],
    };
    const send = (format) => fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payloadBase, format }),
    });
    let resp = await send(ACTION_PLAN_SCHEMA);
    // Older Ollama builds or certain models return HTTP 400 on strict JSON schema objects
    if (resp.status === 400) {
        resp = await send('json');
    }
    if (!resp.ok) {
        throw new Error(await extractHttpErrorMessage(resp, 'Ollama'));
    }
    const data = await resp.json();
    return data?.message?.content || '';
}

async function runOpenAiCompatible(instruction, liveTabs, aiSettings) {
    const base = (aiSettings.endpoint || PROVIDER_DEFAULTS['openai-compatible'].endpoint).replace(/\/+$/, '');
    if (!isLocalEndpoint(base)) {
        throw new Error('Only local endpoints (localhost / 127.0.0.1) are permitted');
    }
    const url = base.endsWith('/v1') ? `${base}/chat/completions` : `${base}/v1/chat/completions`;
    const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            model: aiSettings.model || PROVIDER_DEFAULTS['openai-compatible'].model,
            temperature: 0.1,
            messages: [
                { role: 'system', content: buildSystemPrompt() },
                { role: 'user', content: buildUserPrompt(instruction, liveTabs) },
            ],
        }),
    });
    if (!resp.ok) {
        throw new Error(await extractHttpErrorMessage(resp, 'Local LLM server'));
    }
    const data = await resp.json();
    return data?.choices?.[0]?.message?.content || '';
}

export function buildClaudeRequest(instruction, liveTabs, aiSettings, apiKey) {
    if (!apiKey) throw new Error('Add your Anthropic API key in Settings');
    const model = aiSettings?.model || PROVIDER_DEFAULTS.claude.model;
    return {
        url: 'https://api.anthropic.com/v1/messages',
        init: {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': apiKey,
                'anthropic-version': '2023-06-01',
                'anthropic-dangerous-direct-browser-access': 'true',
            },
            body: JSON.stringify({
                model,
                max_tokens: 1024,
                temperature: 0,
                system: buildSystemPrompt(),
                messages: [
                    { role: 'user', content: buildUserPrompt(instruction, liveTabs) },
                ],
            }),
        },
    };
}

async function runClaude(instruction, liveTabs, aiSettings, apiKeys) {
    const { url, init } = buildClaudeRequest(instruction, liveTabs, aiSettings, apiKeys?.claude);
    const resp = await fetch(url, init);
    if (!resp.ok) {
        throw new Error(await extractHttpErrorMessage(resp, 'Claude API'));
    }
    const data = await resp.json();
    const block = (data?.content || []).find((b) => b.type === 'text');
    return block?.text || '';
}

export function buildGeminiRequest(instruction, liveTabs, aiSettings, apiKey) {
    if (!apiKey) throw new Error('Add your Google Gemini API key in Settings');
    const model = encodeURIComponent(aiSettings?.model || PROVIDER_DEFAULTS.gemini.model);
    return {
        url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        init: {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': apiKey,
            },
            body: JSON.stringify({
                system_instruction: { parts: [{ text: buildSystemPrompt() }] },
                contents: [
                    { role: 'user', parts: [{ text: buildUserPrompt(instruction, liveTabs) }] },
                ],
                generationConfig: {
                    temperature: 0,
                    responseMimeType: 'application/json',
                },
            }),
        },
    };
}

async function runGemini(instruction, liveTabs, aiSettings, apiKeys) {
    const { url, init } = buildGeminiRequest(instruction, liveTabs, aiSettings, apiKeys?.gemini);
    const resp = await fetch(url, init);
    if (!resp.ok) {
        throw new Error(await extractHttpErrorMessage(resp, 'Gemini API'));
    }
    const data = await resp.json();
    return data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
}

async function runAntigravityBridge(instruction, liveTabs, aiSettings) {
    const base = (aiSettings.endpoint || PROVIDER_DEFAULTS.antigravity.endpoint).replace(/\/+$/, '');
    if (!isLocalEndpoint(base)) {
        throw new Error('Antigravity bridge must run locally (localhost / 127.0.0.1)');
    }
    const resp = await fetch(`${base}/v1/plan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            instruction,
            system: buildSystemPrompt(),
            tabs: sanitizeTabsForModel(liveTabs),
        }),
    });
    if (!resp.ok) {
        throw new Error(await extractHttpErrorMessage(resp, 'Antigravity bridge'));
    }
    const data = await resp.json();
    return typeof data?.plan === 'string' ? data.plan : (data?.plan || data);
}

/**
 * Generates a validated, preview-ready action plan for `/ai <instruction>`.
 * Always tries the zero-LLM deterministic fast-path first.
 */
export async function generateActionPlan(rawInstruction, liveTabs, aiSettings = DEFAULT_AI_SETTINGS, apiKeys = {}) {
    const instruction = (rawInstruction || '').trim();
    if (!instruction) {
        return { source: 'rules', summary: 'Type a tab command', actions: [], warnings: [] };
    }

    // 1. Instant deterministic fast-path (works even with AI set to 'off')
    const fastPlan = planDeterministic(instruction, liveTabs);
    if (fastPlan) return fastPlan;

    const provider = aiSettings?.provider || 'off';
    if (provider === 'off') {
        return {
            source: 'off',
            summary: 'Enable an AI backend in Settings for fuzzy commands',
            actions: [],
            warnings: ['Direct commands like "close tab", "group github tabs as Dev", "group tabs by domain", "mute audible tabs", and "close dupes" already work without AI.'],
        };
    }

    if (getRequiredOriginsForProvider(provider).length > 0 && getApi()?.permissions?.contains) {
        const permitted = await hasProviderHostPermission(provider);
        if (!permitted) {
            throw new Error(`Permission missing for ${PROVIDER_LABELS[provider] || provider}. Open Settings and click Save to grant access.`);
        }
    }

    const allowProtected = /\b(including|even|also)\s+(pinned|active)|--force\b/i.test(instruction);
    let rawOutput = '';
    if (provider === 'builtin') {
        rawOutput = await runBuiltinModel(instruction, liveTabs);
    } else if (provider === 'ollama') {
        rawOutput = await runOllama(instruction, liveTabs, aiSettings);
    } else if (provider === 'openai-compatible') {
        rawOutput = await runOpenAiCompatible(instruction, liveTabs, aiSettings);
    } else if (provider === 'claude') {
        rawOutput = await runClaude(instruction, liveTabs, aiSettings, apiKeys);
    } else if (provider === 'gemini') {
        rawOutput = await runGemini(instruction, liveTabs, aiSettings, apiKeys);
    } else if (provider === 'antigravity') {
        rawOutput = await runAntigravityBridge(instruction, liveTabs, aiSettings);
    } else {
        throw new Error(`Unknown AI provider: ${provider}`);
    }

    try {
        return validateActionPlan(rawOutput, liveTabs, { allowProtected, source: provider });
    } catch {
        return {
            source: provider,
            summary: 'Model did not return a valid tab plan',
            actions: [],
            warnings: ['Try rephrasing (e.g. "group tabs by domain") or switch to a larger model in Settings.'],
        };
    }
}

export async function testAiConnection(aiSettings = DEFAULT_AI_SETTINGS, apiKeys = {}) {
    const provider = aiSettings?.provider || 'off';
    if (provider === 'off') return { ok: false, message: 'AI Actions are turned off' };

    if (provider === 'builtin') {
        const status = await checkBuiltinAiAvailability();
        const ok = status === 'available' || status === 'readily' || status === 'downloadable';
        return { ok, message: `Chrome Built-in AI: ${status}` };
    }

    if (provider === 'claude') {
        if (!apiKeys?.claude) return { ok: false, message: 'Enter your Anthropic API key first' };
        try {
            const resp = await fetch('https://api.anthropic.com/v1/models', {
                headers: {
                    'x-api-key': apiKeys.claude,
                    'anthropic-version': '2023-06-01',
                    'anthropic-dangerous-direct-browser-access': 'true',
                },
            });
            if (!resp.ok) return { ok: false, message: `Claude API HTTP ${resp.status}` };
            return { ok: true, message: 'Connected to Claude (Anthropic API)' };
        } catch (err) {
            return { ok: false, message: err.message || 'Claude connection failed' };
        }
    }

    if (provider === 'gemini') {
        if (!apiKeys?.gemini) return { ok: false, message: 'Enter your Google Gemini API key first' };
        try {
            const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
                headers: { 'x-goog-api-key': apiKeys.gemini },
            });
            if (!resp.ok) return { ok: false, message: `Gemini API HTTP ${resp.status}` };
            return { ok: true, message: 'Connected to Gemini (Google AI API)' };
        } catch (err) {
            return { ok: false, message: err.message || 'Gemini connection failed' };
        }
    }

    const base = (aiSettings.endpoint || PROVIDER_DEFAULTS[provider]?.endpoint || '').replace(/\/+$/, '');
    if (!isLocalEndpoint(base)) {
        return { ok: false, message: 'Only localhost / 127.0.0.1 endpoints are allowed' };
    }

    try {
        if (provider === 'ollama') {
            const resp = await fetch(`${base}/api/tags`);
            if (!resp.ok) return { ok: false, message: `Ollama HTTP ${resp.status}` };
            const data = await resp.json();
            const count = Array.isArray(data?.models) ? data.models.length : 0;
            return { ok: true, message: `Connected to Ollama (${count} model${count === 1 ? '' : 's'})` };
        }
        if (provider === 'antigravity') {
            const resp = await fetch(`${base}/health`);
            if (!resp.ok) return { ok: false, message: `Antigravity bridge HTTP ${resp.status}` };
            return { ok: true, message: 'Connected to Antigravity local bridge' };
        }
        const url = base.endsWith('/v1') ? `${base}/models` : `${base}/v1/models`;
        const resp = await fetch(url);
        if (!resp.ok) return { ok: false, message: `Server HTTP ${resp.status}` };
        return { ok: true, message: 'Connected to local OpenAI-compatible server' };
    } catch (err) {
        return { ok: false, message: err.message || 'Connection failed (check server & CORS)' };
    }
}
