import { getApi, getShortcutsPageUrl, isFirefox } from './js/browser.js';
import { loadSettings, saveSettings } from './js/storage.js';
import { BUILTIN_THEMES, THEME_LABELS, applyTheme, setTheme } from './js/theme.js';

const api = getApi();
const shortcutEl = document.getElementById('shortcut-display');
const rebindBtn = document.getElementById('rebind-btn');
const themeGrid = document.getElementById('theme-grid');
const doneBtn = document.getElementById('done-btn');
const optionsBtn = document.getElementById('options-btn');
const banner = document.getElementById('status-banner');

function toast(msg) {
    banner.textContent = msg;
    banner.classList.add('visible');
    clearTimeout(banner.__timer);
    banner.__timer = setTimeout(() => banner.classList.remove('visible'), 1600);
}

function getDefaultShortcutLabel() {
    const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
    if (isFirefox()) return isMac ? 'MacCtrl+Shift+K' : 'Alt+K';
    return isMac ? '⌘ + Shift + K' : 'Ctrl + Shift + K';
}

function renderThemes(activeTheme) {
    themeGrid.textContent = '';
    for (const id of BUILTIN_THEMES) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `theme-chip${id === activeTheme ? ' active' : ''}`;
        btn.textContent = THEME_LABELS[id] || id;
        btn.addEventListener('click', async () => {
            await setTheme(id, document.documentElement);
            renderThemes(id);
            toast(`Theme: ${THEME_LABELS[id] || id}`);
        });
        themeGrid.appendChild(btn);
    }
}

async function init() {
    shortcutEl.textContent = getDefaultShortcutLabel();
    const settings = await loadSettings();
    applyTheme(document.documentElement, settings.theme, settings.customTheme);
    renderThemes(settings.theme);

    rebindBtn.addEventListener('click', () => {
        if (api?.tabs?.create) api.tabs.create({ url: getShortcutsPageUrl() });
    });

    doneBtn.addEventListener('click', async () => {
        await saveSettings({ onboarded: true });
        toast('All set! Try pressing your shortcut.');
        setTimeout(() => {
            if (window.close) window.close();
        }, 450);
    });

    optionsBtn.addEventListener('click', async () => {
        await saveSettings({ onboarded: true });
        window.location.href = api?.runtime?.getURL ? api.runtime.getURL('options.html') : 'options.html';
    });
}

document.addEventListener('DOMContentLoaded', init);
