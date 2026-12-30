// Synchronously match host color-scheme and glass tone before first paint
// so Chromium keeps the extension-origin overlay iframe genuinely transparent.
(() => {
    const params = new URLSearchParams(window.location.search);
    const mode = params.get('mode') || 'popup';
    const root = document.documentElement;
    root.classList.add(`mode-${mode}`);
    const cs = params.get('cs');
    if (cs === 'dark' || cs === 'light') {
        root.style.colorScheme = cs;
    }
    const tone = params.get('tone');
    if (tone === 'dark' || tone === 'light') {
        root.setAttribute('data-glass-tone', tone);
    }
})();
