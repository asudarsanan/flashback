// Custom bangs & quick links resolver (e.g. "gh react", "mdn grid").

import { DEFAULT_BANGS } from './storage.js';
import { isSafeNavigableUrl } from './utils.js';

export function buildBangUrl(template, query) {
    if (!template || !isSafeNavigableUrl(template)) return null;
    const encoded = encodeURIComponent(query || '');
    if (template.includes('%s')) {
        return template.replaceAll('%s', encoded);
    }
    if (!query) return template;
    return `${template}${template.includes('?') ? '&' : '?'}q=${encoded}`;
}

export function matchBang(rawQuery, bangs = DEFAULT_BANGS) {
    const trimmed = (rawQuery || '').trim();
    if (!trimmed || trimmed.startsWith('/') || trimmed.startsWith('=')) return null;

    const spaceIdx = trimmed.indexOf(' ');
    if (spaceIdx === -1) return null;

    const prefix = trimmed.slice(0, spaceIdx).toLowerCase();
    const rest = trimmed.slice(spaceIdx + 1).trim();
    if (!prefix || !rest) return null;

    const bang = (bangs || []).find((b) => b.prefix.toLowerCase() === prefix);
    if (!bang) return null;

    const targetUrl = buildBangUrl(bang.url, rest);
    if (!targetUrl) return null;

    return {
        title: `${bang.name}: "${rest}"`,
        url: targetUrl,
        source: 'bang',
        bangPrefix: bang.prefix,
        bangName: bang.name,
        isBang: true,
    };
}

export function listBangResults(filter = '', bangs = DEFAULT_BANGS) {
    const q = (filter || '').trim().toLowerCase();
    return (bangs || [])
        .filter((b) => !q || b.prefix.toLowerCase().includes(q) || b.name.toLowerCase().includes(q))
        .map((b) => ({
            title: `${b.prefix} — ${b.name}`,
            url: b.url.replace('%s', '…'),
            source: 'command',
            isCommand: true,
            insertText: `${b.prefix} `,
        }));
}
