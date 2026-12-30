import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    debounce,
    normalizeUrl,
    extractDomain,
    isExcludedUrl,
    isRestrictedUrl,
    isSafeNavigableUrl,
    parseDomainFilter,
    formatRelativeTime,
    formatDisplayUrl,
} from '../js/utils.js';

describe('normalizeUrl', () => {
    it('strips www, trailing slash, hash, and tracking params while preserving real params', () => {
        assert.equal(
            normalizeUrl('https://www.GitHub.com/asudarsanan/flashback/?utm_source=x&fbclid=123&tab=code#readme'),
            'https://github.com/asudarsanan/flashback?tab=code'
        );
    });

    it('sorts query params for deterministic deduplication', () => {
        assert.equal(
            normalizeUrl('https://example.com/search?b=2&a=1'),
            normalizeUrl('https://example.com/search/?a=1&b=2')
        );
    });
});

describe('domain & URL safety helpers', () => {
    it('extracts normalized domain and checks exclusions including subdomains', () => {
        assert.equal(extractDomain('https://www.docs.example.com/a'), 'docs.example.com');
        assert.equal(isExcludedUrl('https://app.bank.com/login', ['bank.com']), true);
        assert.equal(isExcludedUrl('https://notbank.com/', ['bank.com']), false);
    });

    it('detects restricted pages where script injection is blocked', () => {
        assert.equal(isRestrictedUrl('chrome://extensions'), true);
        assert.equal(isRestrictedUrl('about:addons'), true);
        assert.equal(isRestrictedUrl('https://chromewebstore.google.com/detail/foo'), true);
        assert.equal(isRestrictedUrl('https://example.com/file.pdf'), true);
        assert.equal(isRestrictedUrl('https://github.com/asudarsanan/flashback'), false);
    });

    it('allows only http/https as navigable URLs', () => {
        assert.equal(isSafeNavigableUrl('https://example.com'), true);
        assert.equal(isSafeNavigableUrl('http://localhost:3000'), true);
        assert.equal(isSafeNavigableUrl('javascript:alert(1)'), false);
        assert.equal(isSafeNavigableUrl('data:text/html,hi'), false);
    });

    it('parses domain prefix filters without breaking full URLs', () => {
        assert.deepEqual(parseDomainFilter('github: router'), { filterDomain: 'github', textQuery: 'router' });
        assert.deepEqual(parseDomainFilter('https://example.com'), { filterDomain: null, textQuery: 'https://example.com' });
        assert.deepEqual(parseDomainFilter('plain query'), { filterDomain: null, textQuery: 'plain query' });
    });

    it('formats relative time and display URLs', () => {
        const now = 1_700_000_000_000;
        assert.equal(formatRelativeTime(now - 20_000, now), 'just now');
        assert.equal(formatRelativeTime(now - 5 * 60_000, now), '5m ago');
        assert.equal(formatRelativeTime(now - 3 * 3600_000, now), '3h ago');
        assert.equal(formatRelativeTime(now - 4 * 86400_000, now), '4d ago');
        assert.equal(formatDisplayUrl('https://www.github.com/asudarsanan/flashback'), 'github.com/asudarsanan/flashback');
    });
});

describe('debounce', () => {
    it('supports pending(), cancel(), and flush()', async () => {
        const calls = [];
        const fn = debounce((x) => calls.push(x), 40);

        fn('a');
        fn('b');
        assert.equal(fn.pending(), true);
        fn.flush();
        assert.equal(fn.pending(), false);
        assert.deepEqual(calls, ['b']);

        fn('c');
        fn.cancel();
        assert.equal(fn.pending(), false);
        await new Promise((r) => setTimeout(r, 60));
        assert.deepEqual(calls, ['b']);
    });
});
