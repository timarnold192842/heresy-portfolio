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
const api = new Function(`${block('date-helpers')}\n${block('sync-pure')}
return { parseLocalDate, toIsoDate, optionYYMMDD, buildOptionMarketKey, upgradeState, decideSync, isValidState };`)();

test('parseLocalDate reads both formats as local midnight', () => {
    for (const s of ['2026-11-25', '11/25/2026']) {
        const d = api.parseLocalDate(s);
        assert.deepStrictEqual([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()], [2026, 10, 25, 0]);
        assert.strictEqual(api.toIsoDate(d), '2026-11-25');
    }
});

test('option market key date part is stable', () => {
    assert.strictEqual(api.optionYYMMDD('01/05/2027'), '270105');
    assert.strictEqual(api.optionYYMMDD('2027-01-05'), '270105');
});

test('upgradeState fills defaults and round-trips unknown fields', () => {
    const up = api.upgradeState({ trades: [{ ticker: 'X', signal_entry: 1 }], extra: { a: 1 } });
    assert.deepStrictEqual([up.funding, up.snapshots, up.signalSheets, up.schema], [[], [], {}, 'heresy/1']);
    assert.deepStrictEqual(up.extra, { a: 1 });
    assert.strictEqual(up.trades[0].signal_entry, 1);
    assert.ok(api.isValidState({ trades: [] }) && !api.isValidState({}));
});

test('decideSync', () => {
    const base = { serverRev: 5, serverHasState: true, localRev: 5, localDirty: false, localIsDemo: false, localHasState: true };
    assert.strictEqual(api.decideSync(base), 'adopt-server');
    assert.strictEqual(api.decideSync({ ...base, localDirty: true }), 'push');
    assert.strictEqual(api.decideSync({ ...base, localDirty: true, localRev: 3 }), 'conflict');
    assert.strictEqual(api.decideSync({ ...base, localDirty: true, localIsDemo: true }), 'adopt-server');
    assert.strictEqual(api.decideSync({ ...base, serverRev: 0, serverHasState: false }), 'seed-server');
    assert.strictEqual(api.decideSync({ ...base, serverRev: 0, serverHasState: false, localIsDemo: true }), 'start-empty');
});
