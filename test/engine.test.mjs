import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const E = new Function(read('src/engine.js') + ';return {buildRoutes,rank,ptoDays,transitOk,DEFAULTS,day}')();
const db = JSON.parse(read('reconciled-data.json')), all = E.buildRoutes(db);

test('PTO counts local weekdays, honours evening departures and MLK Day', () => {
  assert.equal(E.ptoDays('2027-01-21T00:10', '2027-01-31'), 7); // leaves just after midnight Thursday
  assert.equal(E.ptoDays('2027-01-21T23:00', '2027-01-31'), 6);
  assert.equal(E.ptoDays('2027-01-24T00:30', '2027-01-31'), 5);
  assert.equal(E.ptoDays('2027-01-15T23:00', '2027-01-24'), 4); // MLK Day is free
});
test('visa-free transit needs two different places', () => {
  assert.equal(E.transitOk({ from_region: 'KR', to_region: 'KR' }), false);
  assert.equal(E.transitOk({ from_region: 'KR', to_region: 'HK' }), true);
});
test('every route is physically possible and adds up', () => {
  assert.ok(all.length);
  assert.equal(new Set(all.map(r => r.id)).size, all.length);
  for (const r of all) {
    const T = [r.s, r.n, r.y], lead = r.k || r.m;
    for (const f of T) { assert.ok(E.day(f.out.arr) <= E.day(lead.dep), r.id); assert.ok(f.home.dep.slice(0, 10) > r.m.dep.slice(0, 10), r.id); }
    const sum = T.reduce((a, f) => a + f.price + db.exits[f.exit].usd * f.pax, 0) + r.m.price + (r.k?.price || 0);
    assert.equal(r.cash, sum, r.id);
    assert.ok(r.harbin >= 1 && r.shenzhen >= 1);
  }
});
test('ranking is ordered and respects the PTO cap', () => {
  for (const pto of [5, 6, 7, 8]) {
    const l = E.rank(all, { ...E.DEFAULTS, sort: 'cash', pto });
    l.forEach((r, i) => { assert.ok(r.pto <= pto); if (i) assert.ok(l[i - 1].cash <= r.cash); });
  }
});
test('clock arithmetic on known flights matches the stated duration', () => {
  const tz = { SEA: -8, NYC: -5, SYD: 11 };
  const t = (s, z) => Date.parse(s + ':00Z') / 36e5 - z;
  for (const f of db.fares) if (f.out.dep.length > 10 && f.out.arr.length > 10)
    assert.ok(Math.abs(t(f.out.arr, 8) - t(f.out.dep, tz[f.who]) - f.out.hrs) < 0.1, f.id);
});
test('every fare has a dated price and a link for the same dates', () => {
  for (const f of db.fares) {
    assert.ok(f.price > 0 && f.quoted, f.id);
    const tfs = new URL(f.url).searchParams.get('tfs');
    if (!tfs) continue;
    const raw = Buffer.from(tfs, 'base64url').toString('latin1');
    for (const d of [f.out.dep, f.home.dep]) assert.ok(raw.includes(d.slice(0, 10)), `${f.id} link is for other dates`);
    for (const a of [f.enter, f.exit]) assert.ok(raw.includes(a), `${f.id} link is for other airports`);
  }
});
