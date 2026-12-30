// Local AI provider adapters: Chrome Built-in AI (Gemini Nano),
// Ollama (localhost), and OpenAI-compatible local servers (LM Studio / llama.cpp).
// Strictly opt-in and local-only by default.

import { getApi, callApi } from './browser.js';
import {
    ACTION_PLAN_SCHEMA,
    ALLOWED_GROUP_COLORS,
    planDeterministic,
    sanitizeTabsForModel,
    validateActionPlan,
} from './ai-planner.js';

export const LOCAL_AI_ORIGINS = ['http://localhost/*', 'http://127.0.0.1/*'];

export const DEFAULT_AI_SETTINGS = {
    provider: 'off', // 'off' | 'builtin' | 'ollama' | 'openai-compatible'
    endpoint: 'http://127.0.0.1:11434',
    model: 'qwen2.5:3b',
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

export async function hasLocalAiHostPermission() {
    const api = getApi();
    if (!api?.permissions?.contains) return false;
    try {
        return await callApi(api.permissions.contains.bind(api.permissions), { origins: LOCAL_AI_ORIGINS });
    } catch {
        return false;
    }
}

export async function requestLocalAiHostPermission() {
    const api = getApi();
    if (!api?.permissions?.request) return false;
    return await callApi(api.permissions.request.bind(api.permissions), { origins: LOCAL_AI_ORIGINS });
}

export async function removeLocalAiHostPermission() {
    const api = getApi();
    if (!api?.permissions?.remove) return false;
    try {
        return await callApi(api.permissions.remove.bind(api.permissions), { origins: LOCAL_AI_ORIGINS });
    } catch {
        return false;
    }
}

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

async function runBuiltinModel(instruction, liveTabs) {
    const sys = buildSystemPrompt();
    const user = buildUserPrompt(instruction, liveTabs);
    let session = null;
    try {
        if (typeof globalThis.LanguageModel?.create === 'function') {
            session = await globalThis.LanguageModel.create({
                initialPrompts: [{ role: 'system', content: sys }],
            });
            return await session.prompt(user, { responseConstraint: ACTION_PLAN_SCHEMA });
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
    const base = (aiSettings.endpoint || DEFAULT_AI_SETTINGS.endpoint).replace(/\/+$/, '');
    if (!isLocalEndpoint(base)) {
        throw new Error('Only local endpoints (localhost / 127.0.0.1) are permitted for Ollama');
    }
    const resp = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            model: aiSettings.model || DEFAULT_AI_SETTINGS.model,
            stream: false,
            format: ACTION_PLAN_SCHEMA,
            options: { temperature: 0.1 },
            messages: [
                { role: 'system', content: buildSystemPrompt() },
                { role: 'user', content: buildUserPrompt(instruction, liveTabs) },
            ],
        }),
    });
    if (!resp.ok) {
        throw new Error(`Ollama returned HTTP ${resp.status}`);
    }
    const data = await resp.json();
    return data?.message?.content || '';
}

async function runOpenAiCompatible(instruction, liveTabs, aiSettings) {
    const base = (aiSettings.endpoint || 'http://127.0.0.1:1234').replace(/\/+$/, '');
    if (!isLocalEndpoint(base)) {
        throw new Error('Only local endpoints (localhost / 127.0.0.1) are permitted');
    }
    const url = base.endsWith('/v1') ? `${base}/chat/completions` : `${base}/v1/chat/completions`;
    const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            model: aiSettings.model || 'local-model',
            temperature: 0.1,
            messages: [
                { role: 'system', content: buildSystemPrompt() },
                { role: 'user', content: buildUserPrompt(instruction, liveTabs) },
            ],
        }),
    });
    if (!resp.ok) {
        throw new Error(`Local LLM server returned HTTP ${resp.status}`);
    }
    const data = await resp.json();
    return data?.choices?.[0]?.message?.content || '';
}

/**
 * Generates a validated, preview-ready action plan for `/ai <instruction>`.
 * Always tries the zero-LLM deterministic fast-path first.
 */
export async function generateActionPlan(rawInstruction, liveTabs, aiSettings = DEFAULT_AI_SETTINGS) {
    const instruction = (rawInstruction || '').trim();
    if (!instruction) {
        return {
            source: 'rules',
            summary: 'Type a tab command',
            actions: [],
            warnings: [],
        };
    }

    // 1. Instant deterministic fast-path (works even with AI set to 'off')
    const fastPlan = planDeterministic(instruction, liveTabs);
    if (fastPlan) return fastPlan;

    const provider = aiSettings?.provider || 'off';
    if (provider === 'off') {
        return {
            source: 'off',
            summary: 'Enable a local AI backend in Settings for fuzzy commands',
            actions: [],
            warnings: ['Direct commands like "group github tabs as Dev", "close youtube tabs", "mute audible tabs", and "close dupes" already work without AI.'],
        };
    }

    const allowProtected = /\b(including|even|also)\s+(pinned|active)|--force\b/i.test(instruction);
    let rawOutput = '';
    if (provider === 'builtin') {
        rawOutput = await runBuiltinModel(instruction, liveTabs);
    } else if (provider === 'ollama') {
        rawOutput = await runOllama(instruction, liveTabs, aiSettings);
    } else if (provider === 'openai-compatible') {
        rawOutput = await runOpenAiCompatible(instruction, liveTabs, aiSettings);
    } else {
        throw new Error(`Unknown AI provider: ${provider}`);
    }

    return validateActionPlan(rawOutput, liveTabs, { allowProtected, source: provider });
}

export async function testAiConnection(aiSettings = DEFAULT_AI_SETTINGS) {
    const provider = aiSettings?.provider || 'off';
    if (provider === 'off') return { ok: false, message: 'AI Actions are turned off' };
    if (provider === 'builtin') {
        const status = await checkBuiltinAiAvailability();
        const ok = status === 'available' || status === 'readily' || status === 'downloadable';
        return { ok, message: `Chrome Built-in AI: ${status}` };
    }
    const base = (aiSettings.endpoint || DEFAULT_AI_SETTINGS.endpoint).replace(/\/+$/, '');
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
        const url = base.endsWith('/v1') ? `${base}/models` : `${base}/v1/models`;
        const resp = await fetch(url);
        if (!resp.ok) return { ok: false, message: `Server HTTP ${resp.status}` };
        return { ok: true, message: 'Connected to local OpenAI-compatible server' };
    } catch (err) {
        return { ok: false, message: err.message || 'Connection failed (check server & CORS)' };
    }
}
