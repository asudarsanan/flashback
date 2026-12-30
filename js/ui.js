import { getFaviconUrl } from './browser.js';
import { formatDisplayUrl, formatRelativeTime } from './utils.js';

const SOURCE_LABELS = {
    tab: 'Tab',
    bookmark: 'Bookmark',
    history: 'History',
    closed: 'Closed',
    recall: 'Recall',
    bang: 'Bang',
    workspace: 'Workspace',
    group: 'Group',
    calc: 'Calc',
    action: 'Action',
    command: 'Command',
};

export function renderResults(results, resultsList, activateCallback, updateSelectionCallback, { mode = 'results' } = {}) {
    resultsList.textContent = '';

    if (!results || results.length === 0) {
        const li = document.createElement('li');
        li.textContent = mode === 'actions' ? 'No actions available' : 'No results found';
        li.className = 'flashback-no-results';
        resultsList.appendChild(li);
        return;
    }

    results.forEach((item, index) => {
        const li = document.createElement('li');
        li.id = `flashback-opt-${index}`;
        li.setAttribute('role', 'option');
        li.setAttribute('aria-selected', 'false');
        li.dataset.index = String(index);
        li.className = 'flashback-result-item';
        if (item.danger) li.classList.add('danger');

        if (item.swatchColor) {
            const swatch = document.createElement('span');
            swatch.className = 'flashback-swatch';
            swatch.style.background = item.swatchColor;
            li.appendChild(swatch);
        } else if (typeof item.url === 'string' && /^https?:\/\//.test(item.url) && mode !== 'actions') {
            // Avoid mixed-content warnings from insecure http:// favIconUrl values (e.g. localhost dev servers)
            const rawFav = typeof item.favIconUrl === 'string' ? item.favIconUrl : '';
            const safeFav = /^(?:https:|data:|chrome-extension:|moz-extension:)/i.test(rawFav) ? rawFav : null;
            const src = safeFav || getFaviconUrl(item.url);
            if (src) {
                const favicon = document.createElement('img');
                favicon.className = 'flashback-result-favicon';
                favicon.src = src;
                favicon.alt = '';
                favicon.onerror = () => { favicon.style.visibility = 'hidden'; };
                li.appendChild(favicon);
            }
        }

        const body = document.createElement('div');
        body.className = 'flashback-result-body';

        const top = document.createElement('div');
        top.className = 'flashback-result-top';

        const title = document.createElement('div');
        title.className = 'flashback-result-title';
        title.textContent = item.title || item.url || 'Untitled';
        top.appendChild(title);
        body.appendChild(top);

        if (item.snippet) {
            const snippet = document.createElement('div');
            snippet.className = 'flashback-result-snippet';
            snippet.textContent = item.snippet;
            body.appendChild(snippet);
        }

        li.appendChild(body);

        const meta = document.createElement('div');
        meta.className = 'flashback-result-meta';

        if (mode === 'actions') {
            if (item.hint) {
                const hint = document.createElement('span');
                hint.className = 'flashback-action-hint';
                hint.textContent = item.hint;
                meta.appendChild(hint);
            }
        } else {
            const urlText = document.createElement('div');
            urlText.className = 'flashback-result-url';
            if (item.action || item.isCommand || item.isCalc || item.isTabGroup || item.isClosedWindow || item.isWorkspace) {
                urlText.textContent = item.url || '';
                meta.appendChild(urlText);
            } else if (item.lastVisitTime && !item.isTab && !item.snippet) {
                urlText.textContent = formatDisplayUrl(item.url, 32);
                meta.appendChild(urlText);
                const rel = formatRelativeTime(item.lastVisitTime);
                if (rel) {
                    const timeEl = document.createElement('span');
                    timeEl.className = 'flashback-result-time';
                    timeEl.textContent = `· ${rel}`;
                    meta.appendChild(timeEl);
                }
            } else {
                urlText.textContent = formatDisplayUrl(item.url, 42);
                meta.appendChild(urlText);
            }

            const sourceKey = item.isTab ? 'tab' : item.source;
            if (sourceKey && SOURCE_LABELS[sourceKey] && sourceKey !== 'command') {
                const badge = document.createElement('span');
                badge.className = 'flashback-badge';
                if (sourceKey === 'tab') badge.classList.add('flashback-badge-tab');
                badge.textContent = item.audible && !item.muted ? 'Audio' : item.pinned ? 'Pinned' : SOURCE_LABELS[sourceKey];
                meta.appendChild(badge);
            }
        }

        li.appendChild(meta);

        li.addEventListener('click', (e) => activateCallback(item, {
            ctrlOrMeta: e.ctrlKey || e.metaKey,
            shift: e.shiftKey,
        }));
        li.addEventListener('mouseenter', () => updateSelectionCallback(index));
        resultsList.appendChild(li);
    });
}

export function updateSelectionDOM(index, resultsList, inputEl = null) {
    const previous = resultsList.querySelector('.selected');
    if (previous) {
        previous.classList.remove('selected');
        previous.setAttribute('aria-selected', 'false');
    }

    if (index >= 0 && resultsList.children[index]) {
        const curr = resultsList.children[index];
        curr.classList.add('selected');
        curr.setAttribute('aria-selected', 'true');
        curr.scrollIntoView({ block: 'nearest' });
        if (inputEl && curr.id) {
            inputEl.setAttribute('aria-activedescendant', curr.id);
        }
    } else if (inputEl) {
        inputEl.removeAttribute('aria-activedescendant');
    }
}

export function showToast(toastEl, message, durationMs = 1500) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.classList.add('visible');
    clearTimeout(toastEl.__fbTimer);
    toastEl.__fbTimer = setTimeout(() => {
        toastEl.classList.remove('visible');
    }, durationMs);
}
