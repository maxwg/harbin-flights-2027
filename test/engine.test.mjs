import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const E = new Function(read('src/engine.js') + ';return {buildPlans,trim,rank,swaps,covered,together,shown,ptoDays,southDays,wordBase,LAST_ICE,ticketUrl,legUrl,night,day,iso,bits,DEFAULTS,GOOD,suggest}')();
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
test('Shenzhen and Guangzhou are one stop, measured in daytime', () => {
  assert.equal(E.southDays('2027-01-29T23:45', '2027-02-02T23:30', 0), 3 + 11.5 / 12);
  assert.equal(E.southDays('2027-01-29T23:45', '2027-02-02T11:00', 1), 3);
  assert.equal(E.southDays('2027-01-29T07:30', '2027-01-31T00:00', 0), 2);
  for (const p of Object.values(full).flat()) assert.ok(p.stays.every(s => s[0] !== 'CAN'), p.id);
  const near = E.rank(plans, { ...E.DEFAULTS, south: 4, southMax: 4, limit: 1e6 });
  assert.ok(near.length > 20);
  for (const r of near) assert.ok(r.n.south >= 3.5 && r.n.south <= 4.5, r.id);
});
test('nobody is in Harbin after the ice park cutoff', () => {
  for (const p of Object.values(full).flat()) for (const [c, , b] of p.stays) if (c === 'HRB') assert.ok(E.iso(b - 1) <= E.LAST_ICE, p.id);
});
test('night bits match the calendar in every city, across the month change', () => {
  for (const p of Object.values(full).flat()) {
    const got = Object.entries(p.mask).flatMap(([k, m]) => [...Array(31).keys()].filter(i => m >> i & 1).map(i => k.replace('+', '') + E.iso(E.wordBase(k) + i))).sort();
    const want = [...new Set(p.stays.flatMap(([c, a, b]) => Array.from({ length: b - a }, (_, i) => c + E.iso(a + i))))].sort();
    assert.deepEqual(got, want, p.id);
  }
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
    const x = db.exits[p.t.exit].usd + db.exits.train.usd * (p.m.to === p.t.exit ? 2 : 1);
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
  for (const r of E.rank(plans, { ...o, from: '2027-01-22', to: '2027-01-24' })) assert.ok(E.iso(r.n.start) >= '2027-01-22' && E.iso(r.n.start) <= '2027-01-24');
  const cash = E.rank(plans, { ...o, rate: 0, fees: false, wTog: 0, wPto: 0, wSouth: 0, wNight: 0, wSplit: 0 });
  cash.forEach((r, i) => i && assert.ok(cash[i - 1].cash <= r.cash));
});
test('each traveller can fly home from a different airport, Macau included', () => {
  assert.ok(full.NYC.some(p => p.t.exit === 'MFM'));
  assert.ok(routes.some(r => new Set(r.all.map(p => p.t.exit)).size > 1));
  const m = E.rank(plans, { ...E.DEFAULTS, extra: 'MFM', limit: 1e6 });
  assert.ok(m.length > 0);
  for (const r of m) assert.ok(r.all.some(p => p.t.exit === 'MFM'), r.id);
});
test('pairs of one-way tickets add up and use two flights', () => {
  const split = db.tickets.filter(t => t.split);
  assert.ok(split.length > 0);
  for (const t of split) { assert.equal(t.legs.length, 2, t.id); assert.equal(t.split.length, 2, t.id); assert.equal(t.split[0] + t.split[1], t.price, t.id); }
  assert.equal(new Set(db.tickets.map(t => t.id)).size, db.tickets.length);
});
test('bag fees count in the ranking but not in the price', () => {
  const p = full.SEA.find(p => p.t.fee), t = { ...p.t }; delete t.fee;
  assert.ok(E.trim([p, { ...p, id: p.id + '-free', t }]).every(q => !q.t.fee));
  for (const r of routes.slice(0, 20)) assert.equal(r.cash, r.all.reduce((a, p) => a + p.cash, 0));
});
test('the opening suggestions stored by the build are current', () => {
  const page = JSON.parse(read('index.html').match(/<script id="data" type="application\/json">(.*?)<\/script>/s)[1]).start, s = E.suggest(plans, E.DEFAULTS.rate);
  assert.deepEqual(page.picks, s.picks.map(([k, r]) => [k, r.id]));
  assert.deepEqual(page.days, s.days.map(r => r.id));
  const all = E.rank(plans, { ...E.DEFAULTS, ...E.GOOD, limit: 1e6 });
  assert.equal(page.count, all.length);
  assert.deepEqual(page.rows, all.slice(0, page.rows.length).map(r => r.id));
});
test('a same-day change on arrival needs three hours and adds no night there', () => {
  const quick = full.NYC.filter(p => p.k && !p.stays.some(s => s[0] === p.t.enter));
  assert.ok(quick.length > 0);
  for (const p of Object.values(full).flat().filter(p => p.k)) {
    const land = p.t.legs[p.t.legs.length - 2].arr, stay = p.stays.find(s => s[0] === p.t.enter);
    assert.ok((Date.parse(p.k.dep + 'Z') - Date.parse(land + 'Z')) / 36e5 >= 3, p.id);
    assert.equal(!stay, E.night(land) === E.night(p.k.dep), p.id);
  }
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
