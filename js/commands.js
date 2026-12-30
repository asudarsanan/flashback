// Command registry, help items, and calculator/converter command adapter.

import { evaluateExpression } from './calc.js';

export const COMMAND_DEFINITIONS = [
    { command: '/ai', description: 'Plan safe tab actions (group, close, mute, pin) via rules or local LLM', args: '<instruction>' },
    { command: '/tabs', description: 'Search open tabs only', args: '<query>' },
    { command: '/bookmarks', description: 'Search within your bookmarks', args: '<query>' },
    { command: '/closed', description: 'List and restore recently closed tabs', args: '<query>' },
    { command: '/history', description: 'Search browsing history only', args: '<query>' },
    { command: '/dupes', description: 'Find and close duplicate tabs across windows', args: '' },
    { command: '/audible', description: 'Jump to or mute tabs playing audio', args: '' },
    { command: '/groups', description: 'Search and collapse/expand tab groups', args: '<query>' },
    { command: '/save', description: 'Save current window tabs as a workspace', args: '<name>' },
    { command: '/restore', description: 'Restore a saved workspace', args: '<name>' },
    { command: '/workspaces', description: 'List and manage saved workspaces', args: '' },
    { command: '/bangs', description: 'List custom search shortcuts (e.g. gh react)', args: '' },
    { command: '/recall', description: 'Search opt-in local full-text page recall', args: '<query>' },
    { command: '/theme', description: 'Preview and switch palette theme', args: '[name]' },
    { command: '/settings', description: 'Open Flashback settings page', args: '' },
    { command: '/shortcut', description: 'Change the keyboard shortcut that opens Flashback', args: '' },
    { command: '/clear', description: 'Clear all browser history (with confirmation)', args: '' },
];

export function handleCalculator(expression) {
    const res = evaluateExpression(expression);
    return {
        title: res.ok ? `${res.label}: ${res.display}` : res.label,
        url: res.ok ? 'Press Enter to copy result' : res.display,
        source: 'calc',
        isCalc: true,
        copyValue: res.copyValue,
        swatchColor: res.color || null,
        ok: res.ok,
    };
}

export function getHelpCommands(filter = '', { aiEnabled = true } = {}) {
    const q = (filter || '').trim().toLowerCase();
    const list = COMMAND_DEFINITIONS.filter(
        (c) =>
            (aiEnabled || c.command !== '/ai') &&
            (!q ||
                q === '/' ||
                q === '/help' ||
                c.command.includes(q) ||
                c.description.toLowerCase().includes(q))
    );

    const items = list.map((c) => ({
        title: c.args ? `${c.command} ${c.args}` : c.command,
        url: c.description,
        source: 'command',
        isCommand: true,
        insertText: c.args ? `${c.command} ` : c.command,
    }));

    if (!q || q === '/' || q === '/help' || 'calc'.includes(q)) {
        items.push({
            title: '= <expression>',
            url: 'Calculator, unit/duration converter, Unix timestamp, or hex/rgb color',
            source: 'command',
            isCommand: true,
            insertText: '= ',
        });
    }

    return items;
}

export function autocompleteCommand(rawQuery, { aiEnabled = true } = {}) {
    const q = (rawQuery || '').trim().toLowerCase();
    if (!q.startsWith('/') || q.includes(' ')) return null;
    const match = COMMAND_DEFINITIONS.find(
        (c) => (aiEnabled || c.command !== '/ai') && c.command.startsWith(q) && c.command !== q
    );
    if (!match) return null;
    return match.args ? `${match.command} ` : match.command;
}
