const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '../../public/heresy.html'), 'utf8');
function block(name) {
    const m = html.match(new RegExp(`// <${name}>([\\s\\S]*?)// </${name}>`));
    assert.ok(m, `missing ${name} block`);
    return m[1];
}
const api = new Function(`${block('date-helpers')}\n${block('history-pure')}
return { neededSpan, missingRanges, shouldRefetch };`)();

const TODAY = '2026-12-16'; // Wednesday
const at = (iso, h = 12) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d, h).getTime(); };
const stock = o => Object.assign({ type: 'stock', ticker: 'X', entry_date: '2026-03-02', exit_date: null }, o);
const entry = o => Object.assign({ prices: {}, from: '2026-03-02', to: '2026-03-10', fetchedAt: at('2026-03-10'), complete: false }, o);

test('neededSpan: entry to min(effective exit, today)', () => {
    assert.deepStrictEqual(api.neededSpan(stock(), TODAY), { from: '2026-03-02', to: TODAY });
    assert.deepStrictEqual(api.neededSpan(stock({ exit_date: '2026-04-01' }), TODAY), { from: '2026-03-02', to: '2026-04-01' });
    assert.deepStrictEqual(api.neededSpan(stock({ entry_date: '03/02/2026', exit_date: '2027-01-01' }), TODAY), { from: '2026-03-02', to: TODAY });
    const opt = { type: 'option', entry_date: '2026-03-02', expiration: '2026-06-19', exit_date: null };
    assert.deepStrictEqual(api.neededSpan(opt, TODAY), { from: '2026-03-02', to: '2026-06-19' });
    assert.deepStrictEqual(api.neededSpan({ ...opt, expiration: '2027-01-15' }, TODAY), { from: '2026-03-02', to: TODAY });
    assert.strictEqual(api.neededSpan(stock({ entry_date: '2027-01-01' }), TODAY), null);
    assert.strictEqual(api.neededSpan(stock({ entry_date: '' }), TODAY), null);
});

test('missingRanges: everything when uncached, head and tail when partly covered, nothing when covered', () => {
    const span = { from: '2026-03-02', to: '2026-03-20' };
    assert.deepStrictEqual(api.missingRanges(undefined, span, TODAY), [span]);
    assert.deepStrictEqual(api.missingRanges(entry({ noData: true, from: null, to: null }), span, TODAY), [span]);
    assert.deepStrictEqual(api.missingRanges(entry({ to: '2026-03-20' }), span, TODAY), []);
    assert.deepStrictEqual(api.missingRanges(entry({ from: '2026-03-10', to: '2026-03-12', fetchedAt: at('2026-03-13') }), span, TODAY),
        [{ from: '2026-03-02', to: '2026-03-09' }, { from: '2026-03-13', to: '2026-03-20' }]);
    // span end is clamped to today
    assert.deepStrictEqual(api.missingRanges(undefined, { from: '2026-12-01', to: '2027-02-01' }, TODAY), [{ from: '2026-12-01', to: TODAY }]);
});

test('missingRanges: a tail fetched on its own last day is re-requested from that day; weekend-only gaps are skipped', () => {
    const open = { from: '2026-03-02', to: TODAY };
    assert.deepStrictEqual(api.missingRanges(entry({ to: '2026-12-15', fetchedAt: at('2026-12-15') }), open, TODAY), [{ from: '2026-12-15', to: TODAY }]);
    assert.deepStrictEqual(api.missingRanges(entry({ to: '2026-12-15', fetchedAt: at('2026-12-16') }), open, TODAY), [{ from: TODAY, to: TODAY }]);
    // Friday covered, today is Sunday: nothing new has traded
    assert.deepStrictEqual(api.missingRanges(entry({ to: '2026-12-11', fetchedAt: at('2026-12-14') }), { from: '2026-03-02', to: '2026-12-13' }, '2026-12-13'), []);
});

test('shouldRefetch: closed spans never again, open once a day, negative entries after 7 days', () => {
    const now = at(TODAY, 15);
    const closed = { from: '2026-03-02', to: '2026-04-01' };
    assert.strictEqual(api.shouldRefetch(undefined, closed, TODAY, now), true);
    assert.strictEqual(api.shouldRefetch(entry({ to: '2026-04-01', complete: true, fetchedAt: at('2026-04-02') }), closed, TODAY, now), false);

    const open = { from: '2026-03-02', to: TODAY };
    assert.strictEqual(api.shouldRefetch(entry({ to: '2026-12-15', fetchedAt: at('2026-12-15') }), open, TODAY, now), true);
    assert.strictEqual(api.shouldRefetch(entry({ to: TODAY, fetchedAt: at(TODAY, 9) }), open, TODAY, now), false);
    // gap left from an earlier fetch on the same day: not asked again today
    assert.strictEqual(api.shouldRefetch(entry({ to: '2026-12-10', fetchedAt: at(TODAY, 9) }), open, TODAY, now), false);
    // an earlier entry date (head gap) is always requested
    assert.strictEqual(api.shouldRefetch(entry({ from: '2026-03-10', to: TODAY, fetchedAt: at(TODAY, 9) }), open, TODAY, now), true);

    const miss = entry({ noData: true, from: null, to: null, fetchedAt: at('2026-12-12') });
    assert.strictEqual(api.shouldRefetch(miss, open, TODAY, now), false);
    assert.strictEqual(api.shouldRefetch({ ...miss, fetchedAt: at('2026-12-08') }, open, TODAY, now), true);
});
