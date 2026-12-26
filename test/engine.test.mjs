import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const E = new Function(read('src/engine.js') + ';return {buildPlans,trim,rank,swaps,covered,together,shown,ptoDays,period,iceYears,ICE,ticketUrl,legUrl,night,day,iso,bits,DEFAULTS}')();
const db = JSON.parse(read('reconciled-data.json')), full = E.buildPlans(db);
const plans = Object.fromEntries(Object.entries(full).map(([k, v]) => [k, E.trim(v)]));
const routes = E.rank(plans, { ...E.DEFAULTS, pto: 9, limit: 1e6 });

test('PTO counts local weekdays, honours evening departures and holidays', () => {
  assert.equal(E.ptoDays('2027-01-21T00:10', '2027-01-31T12:00'), 7);
  assert.equal(E.ptoDays('2027-01-22T23:00', '2027-01-31T21:00'), 5);
  assert.equal(E.ptoDays('2027-01-15T23:00', '2027-01-24T21:00'), 4); // MLK Day is free
  assert.equal(E.ptoDays('2027-01-15T10:30', '2027-01-25T07:00'), 5); // lands before work Monday
  assert.equal(E.ptoDays('2027-02-14T00:30', '2027-02-21T21:00'), 4); // Presidents' Day is free
  assert.equal(E.ptoDays('2027-02-17T00:30', '2027-02-27T19:40'), 8);
});
test('flights after midnight belong to the night before', () => {
  assert.equal(E.night('2027-01-31T02:25'), E.night('2027-01-30T22:00'));
  assert.equal(E.night('2027-01-31T06:00') - E.night('2027-01-31T02:25'), 1);
});
test('ice park evenings are counted against each past closing date', () => {
  for (const p of Object.values(full).flat()) for (const [y, last] of Object.entries(E.ICE)) {
    let n = 0; const h = p.stays.find(s => s[0] === 'HRB');
    for (let d = h[1]; d < h[2]; d++) if (E.iso(d) <= last) n++;
    assert.equal(p.ice[y], n, p.id);
  }
});
test('January and February trips are never mixed', () => {
  for (const r of routes) { const m = r.all.map(p => p.season); assert.ok(m[0] === m[1] && m[1] === m[2], r.id); }
});
test('no long journeys for Seattle or New York', () => {
  for (const r of routes) assert.ok(Math.max(r.n.longest, r.s.longest) <= 26 && r.y.longest <= 20, r.id);
  for (const r of E.rank(plans, { ...E.DEFAULTS, leg: 22, limit: 1e6 })) assert.ok(Math.max(r.n.longest, r.s.longest) <= 22);
});
test('every traveller plan is physically possible and adds up', () => {
  for (const p of Object.values(full).flat()) {
    const [inn, home] = p.t.legs.slice(-2), chain = [inn, p.k, p.m, home].filter(Boolean);
    for (let i = 1; i < chain.length; i++) assert.ok(chain[i - 1].arr < chain[i].dep, p.id);
    for (const s of p.stays) assert.ok(s[2] > s[1], p.id);
    const x = db.exits[p.t.exit].usd + (p.m.to === 'CAN' ? db.exits.CAN.usd : 0);
    assert.equal(p.cash, p.t.price + p.pax * (p.m.pp + (p.k?.pp || 0) + x), p.id);
  }
});
test('New York always has Seattle or Sydney in the same city and on the same flights', () => {
  assert.ok(routes.length > 20);
  for (const r of routes) {
    for (const [c, a, b] of r.n.stays) for (let d = a; d < b; d++)
      assert.ok([r.s, r.y].some(p => p.stays.some(s => s[0] === c && s[1] <= d && d < s[2])), `${r.id} alone in ${c} on ${E.iso(d)}`);
    assert.ok(r.s.m === r.n.m || r.y.m === r.n.m, r.id);
    assert.ok(r.together >= 2 && r.pto <= 9);
    assert.equal(r.cash, r.n.cash + r.s.cash + r.y.cash);
  }
});
test('filters hold and cash sort is ordered', () => {
  const o = { ...E.DEFAULTS, limit: 1e6 };
  for (const r of E.rank(plans, { ...o, extra: 'both' })) assert.ok(r.extraS.length && r.extraY.length);
  for (const r of E.rank(plans, { ...o, ice: true })) assert.equal(E.iceYears(r.n), 3);
  for (const r of E.rank(plans, { ...o, when: 'mid' })) assert.ok(E.iso(r.n.start) >= '2027-02-13' && E.iso(r.n.start) <= '2027-02-15');
  const cash = E.rank(plans, { ...o, rate: 0, wTog: 0 });
  cash.forEach((r, i) => i && assert.ok(cash[i - 1].cash <= r.cash));
});
test('ticket swaps keep both rules', () => {
  const r = routes[0];
  for (const w of ['NYC', 'SEA', 'SYD']) for (const x of E.swaps(r, w, full, E.DEFAULTS)) assert.ok(E.covered(x.n, x.s, x.y) && x.together >= 2);
});
test('stated durations match the clocks', () => {
  const tz = { SEA: -8, JFK: -5, EWR: -5, LGA: -5, SYD: 11, ICN: 9 }, z = a => tz[a] ?? 8, t = s => Date.parse(s + ':00Z') / 6e4;
  for (const l of [...db.tickets.flatMap(t => t.legs), ...db.hops])
    assert.equal(t(l.arr) - t(l.dep) - (z(l.rail ? l.to : l.segs.at(-1)[1]) - z(l.rail ? l.from : l.segs[0][0])) * 60, l.min, JSON.stringify(l));
});
test('booking links carry the same dates and airports as the ticket', () => {
  const raw = u => Buffer.from(new URL(u).searchParams.get('tfs'), 'base64url').toString('latin1');
  for (const t of db.tickets) for (const l of t.legs) { const s = raw(E.ticketUrl(t)); assert.ok(s.includes(l.dep.slice(0, 10)) && s.includes(l.segs[0][0]) && s.includes(l.segs.at(-1)[1]), t.id); }
  for (const l of db.hops) if (!l.rail) assert.ok(raw(E.legUrl(l, 3)).includes(l.dep.slice(0, 10)));
});
