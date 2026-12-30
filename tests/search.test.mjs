import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    getFuzzyScore,
    damerauDistance,
    scoreMatch,
    flattenBookmarks,
    detectDuplicateTabs,
} from '../js/search.js';
import { extractSearchableTerms, buildSnippet, scoreRecallEntry } from '../js/recall.js';

describe('search & typo-tolerant ranking', () => {
    it('scores exact and word-boundary matches higher than scattered subsequences', () => {
        const exact = scoreMatch('github', 'GitHub', 'https://github.com');
        const scattered = scoreMatch('gthb', 'GitHub', 'https://github.com');
        assert.ok(exact > scattered);
        assert.ok(scattered > 0);
        assert.ok(getFuzzyScore('gthb', 'github') > 0);
    });

    it('matches transposed typos via Damerau-Levenshtein distance', () => {
        assert.equal(damerauDistance('githbu', 'github', 2), 1);
        const typoScore = scoreMatch('githbu', 'GitHub Dashboard', 'https://github.com');
        assert.ok(typoScore > 0, 'expected transposed typo "githbu" to match GitHub');
    });

    it('supports multi-token out-of-order AND matching', () => {
        const hit = scoreMatch('locks postgres', 'Advisory Locks in PostgreSQL', 'https://example.com/pg');
        const miss = scoreMatch('locks mysql', 'Advisory Locks in PostgreSQL', 'https://example.com/pg');
        assert.ok(hit > 0);
        assert.equal(miss, 0);
    });

    it('flattens nested bookmark trees', () => {
        const tree = [
            {
                title: 'Root',
                children: [
                    { title: 'A', url: 'https://a.com' },
                    { title: 'Folder', children: [{ title: 'B', url: 'https://b.com' }] },
                ],
            },
        ];
        assert.deepEqual(
            flattenBookmarks(tree).map((b) => b.url),
            ['https://a.com', 'https://b.com']
        );
    });

    it('detects duplicate tabs by normalized URL while keeping pinned/active tab', () => {
        const tabs = [
            { id: 1, title: 'Docs', url: 'https://example.com/docs/?utm_source=a' },
            { id: 2, title: 'Docs', url: 'https://www.example.com/docs#top', active: true },
            { id: 3, title: 'Docs', url: 'https://example.com/docs' },
            { id: 4, title: 'Other', url: 'https://other.com' },
        ];
        const dupes = detectDuplicateTabs(tabs);
        assert.equal(dupes.length, 1);
        assert.equal(dupes[0].keep.id, 2);
        assert.deepEqual(dupes[0].extras.map((t) => t.id), [1, 3]);
    });
});

describe('local page recall helpers', () => {
    it('extracts deduplicated searchable terms without stop words', () => {
        const terms = extractSearchableTerms('The quick brown fox and the PostgreSQL advisory locks!');
        assert.ok(terms.includes('postgresql'));
        assert.ok(terms.includes('advisory'));
        assert.ok(terms.includes('locks'));
        assert.ok(!terms.includes('the'));
        assert.ok(!terms.includes('and'));
    });

    it('builds centered snippet around query match and scores entries', () => {
        const text = 'Intro text here. '.repeat(6) + 'PostgreSQL advisory locks prevent race conditions cleanly.' + ' More text.'.repeat(6);
        const snippet = buildSnippet(text, 'advisory locks', 24);
        assert.ok(snippet.includes('advisory locks'));
        const entry = {
            title: 'Database Concurrency',
            url: 'https://example.com/db',
            text,
            terms: extractSearchableTerms(text),
            indexedAt: Date.now(),
        };
        assert.ok(scoreRecallEntry(entry, 'advisory locks') > 0);
        assert.equal(scoreRecallEntry(entry, 'nonexistentword'), 0);
    });
});
