import { loadSettings, saveSettings } from './storage.js';

export const BUILTIN_THEMES = [
    'glass',
    'retro',
    'catppuccin',
    'dracula',
    'alienblood',
    'nord',
    'gruvbox',
    'tokyonight',
    'solarized',
    'rosepine',
];

export const THEMES = BUILTIN_THEMES.filter((t) => t !== 'glass');

export const THEME_LABELS = {
    glass: 'Glass',
    retro: 'Retro',
    catppuccin: 'Catppuccin',
    dracula: 'Dracula',
    alienblood: 'Alien Blood',
    nord: 'Nord',
    gruvbox: 'Gruvbox',
    tokyonight: 'Tokyo Night',
    solarized: 'Solarized',
    rosepine: 'Rosé Pine',
    custom: 'Custom',
};

export const THEME_SWATCHES = {
    glass: 'linear-gradient(135deg, #5eb0ff, #0a84ff)',
    retro: '#1eff6e',
    catppuccin: '#cba6f7',
    dracula: '#ff79c6',
    alienblood: '#00d2b4',
    nord: '#88c0d0',
    gruvbox: '#fe8019',
    tokyonight: '#7aa2f7',
    solarized: '#2aa198',
    rosepine: '#ebbcba',
    custom: 'linear-gradient(135deg, #f472b6, #60a5fa)',
};

// Allowlist of CSS custom properties permitted inside user-imported custom theme JSON.
const ALLOWED_CSS_VARS = new Set([
    '--font-family',
    '--bg-overlay',
    '--bg-backdrop-filter',
    '--bg-webkit-backdrop-filter',
    '--container-radius',
    '--container-border',
    '--container-shadow',
    '--glass-sheen',
    '--glass-shine',
    '--glass-shine-opacity',
    '--glass-rim',
    '--focus-glow',
    '--input-color',
    '--input-placeholder',
    '--input-font-weight',
    '--input-text-shadow',
    '--input-caret',
    '--separator-color',
    '--scrollbar-width',
    '--scrollbar-track',
    '--scrollbar-thumb',
    '--scrollbar-thumb-radius',
    '--item-border-bottom',
    '--item-radius',
    '--item-inline-margin',
    '--item-hover-scale',
    '--item-hover-bg',
    '--item-hover-color',
    '--item-hover-shadow',
    '--title-color',
    '--title-weight',
    '--url-color',
    '--url-hover-color',
    '--tab-badge-color',
    '--tab-badge-bg',
    '--badge-bg',
    '--badge-color',
    '--footer-color',
    '--scanline-display',
    '--no-results-color',
]);

export function sanitizeCustomTheme(raw) {
    if (!raw || typeof raw !== 'object') {
        throw new Error('Custom theme must be a JSON object');
    }
    const varsInput = raw.variables && typeof raw.variables === 'object' ? raw.variables : raw;
    const variables = {};
    for (const [key, value] of Object.entries(varsInput)) {
        if (!ALLOWED_CSS_VARS.has(key)) continue;
        if (typeof value !== 'string') continue;
        const cleaned = value.trim();
        // Block url() / expression() / semicolons / braces to prevent CSS injection
        if (!cleaned || /[;{}<>]/.test(cleaned) || /url\s*\(|expression\s*\(|@import/i.test(cleaned)) {
            continue;
        }
        variables[key] = cleaned;
    }
    if (Object.keys(variables).length === 0) {
        throw new Error('No valid theme CSS variables found');
    }
    return {
        name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 40) : 'Custom Theme',
        variables,
    };
}

export function clearCustomThemeVars(targetEl) {
    if (!targetEl?.style) return;
    for (const key of ALLOWED_CSS_VARS) {
        targetEl.style.removeProperty(key);
    }
}

export function applyTheme(targetEl, themeName, customTheme = null) {
    const el = targetEl || (typeof document !== 'undefined' ? document.documentElement : null);
    if (!el) return 'glass';

    clearCustomThemeVars(el);
    // Remove legacy body classes if present
    if (el.classList) {
        THEMES.forEach((t) => el.classList.remove(`theme-${t}`));
    }

    const normalized = (themeName || 'glass').toLowerCase();
    if (normalized === 'custom' && customTheme) {
        el.dataset.theme = 'custom';
        const safe = sanitizeCustomTheme(customTheme);
        for (const [key, value] of Object.entries(safe.variables)) {
            el.style.setProperty(key, value);
        }
        return 'custom';
    }

    const finalTheme = BUILTIN_THEMES.includes(normalized) ? normalized : 'glass';
    el.dataset.theme = finalTheme;
    return finalTheme;
}

export async function initTheme(targetEl) {
    const settings = await loadSettings();
    applyTheme(targetEl, settings.theme, settings.customTheme);
    return settings.theme;
}

export async function setTheme(themeName, targetEl, customTheme = null) {
    const normalized = (themeName || 'glass').toLowerCase();
    const settings = await loadSettings();
    const effectiveCustom = normalized === 'custom' ? (customTheme || settings.customTheme) : settings.customTheme;
    const applied = applyTheme(targetEl, normalized, effectiveCustom);
    await saveSettings({
        theme: applied,
        ...(normalized === 'custom' && customTheme ? { customTheme: sanitizeCustomTheme(customTheme) } : {}),
    });
    return applied;
}

export function getAvailableThemes(customTheme = null) {
    return customTheme ? [...BUILTIN_THEMES, 'custom'] : [...BUILTIN_THEMES];
}
