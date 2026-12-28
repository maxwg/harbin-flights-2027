import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const E = new Function(read('src/engine.js') + ';return {buildPlans,trim,rank,swaps,covered,together,shown,ptoDays,southDays,wordBase,LAST_ICE,ticketUrl,legUrl,night,day,iso,bits,DEFAULTS,GOOD,suggest,way,flown,area,fareInfo,pairs,legSwaps,hopSwaps,narrow,SORTS,score}')();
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
test('New York gets one of Jan 18 and Jan 22 off, not both; Seattle gets Jan 18', () => {
  assert.equal(E.ptoDays('2027-01-16T06:00', '2027-01-24T19:20', 'NYC'), 4); // both days away, one free
  assert.equal(E.ptoDays('2027-01-22T12:00', '2027-02-01T21:00', 'NYC'), 6); // Jan 22 free
  assert.equal(E.ptoDays('2027-01-22T17:00', '2027-02-01T21:00', 'NYC'), 6); // leaves after work, so nothing to give back
  assert.equal(E.ptoDays('2027-01-16T06:00', '2027-01-22T08:00', 'NYC'), 3); // Jan 18 free, home before work on Jan 22
  assert.equal(E.ptoDays('2027-02-14T00:30', '2027-02-21T21:00', 'NYC'), 4); // Presidents' Day is still free
  assert.equal(E.ptoDays('2027-01-21T10:25', '2027-02-01T08:45', 'SEA'), 7); // Jan 22 costs a day
  assert.equal(E.ptoDays('2027-01-16T06:00', '2027-01-24T19:20', 'SEA'), 4); // Jan 18 free
});
test('PTO for every New York and Seattle plan matches a recount by calendar', () => {
  let either = 0;
  for (const who of ['NYC', 'SEA']) for (const p of full[who]) {
    const dep = p.t.legs[0].dep, arr = p.t.legs.at(-1).arr, work = [];
    for (const d = new Date(dep.slice(0, 10) + 'T12:00Z'); d.toISOString().slice(0, 10) <= arr.slice(0, 10); d.setUTCDate(d.getUTCDate() + 1)) {
      const s = d.toISOString().slice(0, 10), name = d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
      if (name === 'Sat' || name === 'Sun' || s === '2027-01-01' || s === '2027-02-15') continue;
      if (dep >= s + 'T17:00' || arr < s + 'T09:00') continue; // left after work, or back before it
      work.push(s);
    }
    const mlk = work.includes('2027-01-18'), fri = work.includes('2027-01-22');
    if (who === 'NYC' && fri) either++;
    assert.equal(p.pto, work.length - (who === 'NYC' ? mlk || fri : mlk), p.id);
  }
  assert.ok(either > 0);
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
  for (const r of routes) assert.ok(Math.max(r.n.longest, r.s.longest) <= 26 && r.y.longest <= 23, r.id);
  for (const r of E.rank(plans, { ...E.DEFAULTS, leg: 22, limit: 1e6 })) assert.ok(Math.max(r.n.longest, r.s.longest) <= 22);
});
test('every traveller plan is physically possible and adds up', () => {
  for (const p of Object.values(full).flat()) {
    const [inn, home] = p.t.legs.slice(-2), chain = (p.rev ? [inn, p.m, p.k, home] : [inn, p.k, p.m, home]).filter(Boolean);
    for (let i = 1; i < chain.length; i++) assert.ok(chain[i - 1].arr < chain[i].dep, p.id);
    for (const s of p.stays) assert.ok(s[2] > s[1], p.id);
    const x = p.rev ? db.exits.train.usd * (p.m.from === p.t.enter ? 2 : 1) : db.exits[p.t.exit].usd + db.exits.train.usd * (p.m.to === p.t.exit ? 2 : 1);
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
  const quick = full.NYC.filter(p => p.k && !p.rev && !p.stays.some(s => s[0] === p.t.enter));
  assert.ok(quick.length > 0);
  for (const p of Object.values(full).flat().filter(p => p.k && !p.rev)) {
    const land = p.t.legs[p.t.legs.length - 2].arr, stay = p.stays.find(s => s[0] === p.t.enter), gap = (Date.parse(p.k.dep + 'Z') - Date.parse(land + 'Z')) / 36e5;
    assert.ok(gap >= 3, p.id);
    assert.equal(!stay, E.night(land) === E.night(p.k.dep) || gap < 6, p.id); assert.equal(!!p.own, !stay, p.id);
    if (!stay) assert.ok(p.hrs > (p.t.legs.reduce((a, l) => a + l.min, 0) + p.m.min + p.k.min) / 60 + gap - .01, p.id); // the wait counts as travel
  }
});
const hours = (a, b) => (Date.parse(b + 'Z') - Date.parse(a + 'Z')) / 36e5, city = c => c === 'CAN' ? 'SZX' : c;
test('flights inside China connect the right cities in the right order', () => {
  for (const p of Object.values(full).flat()) {
    const [m, k, t] = [p.m, p.k, p.t];
    if (p.rev) { assert.deepEqual([city(t.enter), city(m.from), m.to, k ? k.from : 'HRB', k ? k.to : 'HRB'], ['SZX', 'SZX', 'HRB', 'HRB', t.exit], p.id); }
    else assert.deepEqual([k ? k.from : 'HRB', k ? k.to : 'HRB', m.from, city(m.to)], [t.enter, 'HRB', 'HRB', 'SZX'], p.id);
  }
});
test('Harbin last: stays, daytime and the change on the way home', () => {
  const rev = Object.values(full).flat().filter(p => p.rev);
  for (const w of ['NYC', 'SEA', 'SYD']) assert.ok(rev.some(p => p.who === w), w);
  for (const p of rev) {
    const [inn, home] = p.t.legs.slice(-2), beijing = p.k && E.night(p.k.arr) !== E.night(home.dep);
    assert.deepEqual(p.stays.slice(-(beijing ? 3 : 2)).map(s => s[0]), ['SZX', 'HRB', ...(beijing ? [p.t.exit] : [])], p.id);
    assert.equal(p.south, E.southDays(inn.arr, p.m.dep, 0), p.id);
    if (p.k) assert.ok(hours(p.k.arr, home.dep) >= 4, p.id);
  }
  // A flight home less than 4 hours after landing in Beijing is refused.
  const t = structuredClone(db.tickets.find(t => t.id === 'Rn24p')), tight = { ...db, tickets: [t] };
  assert.ok(E.buildPlans(tight).NYC.length > 0);
  t.legs[1].dep = '2027-01-24T14:30';
  assert.equal(E.buildPlans(tight).NYC.length, 0);
});
test('everyone visits the cities in the same order, and the order filter holds', () => {
  const get = order => E.rank(plans, { ...E.DEFAULTS, pto: 9, order, limit: 1e6 }), south = get('south'), harbin = get('harbin');
  assert.ok(south.length > 0 && south.every(r => r.all.every(p => p.rev)));
  assert.ok(harbin.length > 0 && harbin.every(r => r.all.every(p => !p.rev)));
  assert.deepEqual(routes.map(r => r.id).sort(), [...south, ...harbin].map(r => r.id).sort());
  const a = south[0], b = harbin[0];
  assert.ok(!E.covered(a.n, b.s, a.y) && !E.covered(a.n, a.s, b.y) && !E.covered(b.n, a.s, b.y));
  for (const r of south) if (r.n.k && ![r.s, r.y].some(p => p.k === r.n.k)) assert.equal(r.n.k.dep.slice(0, 10), r.n.t.legs.at(-1).dep.slice(0, 10), r.id);
  for (const w of ['NYC', 'SEA', 'SYD']) for (const x of E.swaps(a, w, full, E.DEFAULTS)) assert.ok(x.all.every(p => p.rev), x.id);
  assert.ok(E.rank(plans, { ...E.DEFAULTS, order: 'south', extra: 'PEK', limit: 1e6 }).every(r => [...r.extraS, ...r.extraY].includes('PEK')));
});
test('Harbin last is one extra suggestion, and the pick is still Harbin first', () => {
  const s = E.suggest(plans, E.DEFAULTS.rate), pick = s.picks[0][1], south = s.picks.find(([k]) => k === 'south')[1];
  assert.equal(s.picks[0][0], 'best');
  assert.ok(!pick.n.rev && south.all.every(p => p.rev));
  assert.ok(south.together >= 6 && south.n.south >= 2.5 && south.n.south <= 4.5 && south.cash < 5100, south.id);
  assert.equal(south.n.stays.filter(([c]) => c === 'HRB').reduce((a, q) => a + q[2] - q[1], 0), 3);
  assert.ok(s.days.every(r => !r.n.rev) && s.picks.every(([k, r]) => r.n.rev === (k === 'south')));
});
test('ticket swaps keep both rules', () => {
  const r = routes[0];
  for (const w of ['NYC', 'SEA', 'SYD']) for (const x of E.swaps(r, w, full, E.DEFAULTS)) assert.ok(E.covered(x.n, x.s, x.y) && x.together >= 2);
});
const wide = E.buildPlans({ ...db, tickets: [...db.tickets, ...E.pairs(db)] });
const byId = Object.fromEntries(Object.entries(wide).map(([k, v]) => [k, new Map(v.map(p => [p.id, p]))])), sample = E.suggest(plans, E.DEFAULTS.rate).days;
test('changing one flight of a pair of one-ways leaves the rest alone', () => {
  let found = 0;
  for (const r of sample) for (const w of ['NYC', 'SEA', 'SYD']) for (const dir of [0, 1]) for (const x of E.legSwaps(r, w, dir, wide, E.DEFAULTS)) {
    const p = r.all.find(q => q.who === w), q = x.all.find(z => z.who === w), end = dir ? 'exit' : 'enter'; found++;
    assert.ok(p.t.split && q.t.split && E.covered(x.n, x.s, x.y) && x.together >= Math.min(E.DEFAULTS.together, r.together), x.id);
    assert.equal(E.flown(E.way(q.t, 1 - dir)), E.flown(E.way(p.t, 1 - dir)));
    assert.notEqual(E.flown(E.way(q.t, dir)), E.flown(E.way(p.t, dir)));
    assert.ok(q.m === p.m && (q.k === p.k || q.t[end] !== p.t[end]), x.id);
    for (const z of x.all) if (z.who !== w) assert.ok(r.all.includes(z), x.id);
  }
  assert.ok(found > 20);
  const one = sample.find(r => !r.s.t.split);
  assert.deepEqual(E.legSwaps(one, 'SEA', 0, wide, E.DEFAULTS), []);
});
test('changing a flight inside China moves everyone on it and nothing else', () => {
  let found = 0;
  for (const r of sample) for (const hop of new Set(r.all.flatMap(p => [p.k, p.m]).filter(Boolean))) for (const { hop: h, r: x } of E.hopSwaps(r, hop, db.hops, byId, E.DEFAULTS)) {
    found++;
    assert.ok(E.covered(x.n, x.s, x.y) && x.together >= Math.min(E.DEFAULTS.together, r.together), x.id);
    assert.ok(h !== hop && E.area(h.from) === E.area(hop.from) && E.area(h.to) === E.area(hop.to));
    r.all.forEach((p, i) => { const q = x.all[i], to = l => l === hop ? h : l; assert.ok(q.t === p.t && q.k === to(p.k) && q.m === to(p.m), x.id); });
  }
  assert.ok(found > 20);
});
test('a saving is only claimed when every one-way price is on file', () => {
  const get = id => E.fareInfo(db.tickets.find(t => t.id === id), db.oneways);
  assert.deepEqual(get('Sm24k'), { kind: 'one', apart: 1214, saves: 330 });
  assert.deepEqual(get('Ym0127'), { kind: 'one', apart: 2724, saves: 1148 });
  assert.equal(get('Nm16u').kind, 'two');
  const t = db.tickets.find(t => t.id === 'Sm24k'), { [`SEA:${E.flown([t.legs[1]])}`]: _, ...less } = db.oneways;
  assert.deepEqual(E.fareInfo(t, less), { kind: 'one' });
  assert.equal(E.fareInfo({ ...t, price: 1300 }, db.oneways).saves, 0);
  for (const t of db.tickets) {
    const f = E.fareInfo(t, db.oneways), air = d => E.way(t, d).flatMap(l => l.segs.map(s => s[2].slice(0, 2)));
    if (f.kind === 'one') assert.ok(!t.split && air(0).some(c => air(1).includes(c)), t.id);
    if (f.kind === 'mixed') assert.ok(f.saves === undefined && !air(0).some(c => air(1).includes(c)), t.id);
  }
});
test('extra pairs of one-ways add up, have their own ids and stay out of the ranking', () => {
  const l = E.pairs(db), ids = new Set(db.tickets.map(t => t.id));
  assert.ok(l.length > 0);
  for (const t of l) { assert.ok(!ids.has(t.id) && !/[~_]/.test(t.id), t.id); ids.add(t.id); assert.equal(t.split[0] + t.split[1], t.price); t.legs.forEach((x, i) => assert.equal(db.oneways[`${t.who}:${E.flown([x])}`], t.split[i], t.id)); }
  assert.deepEqual(E.pairs({ ...db, tickets: [...db.tickets].reverse() }).map(t => t.id).sort(), l.map(t => t.id).sort());
  assert.ok(Object.values(plans).flat().every(p => db.tickets.includes(p.t)));
});
test('the Shanghai trip leaves the US at a sensible hour, keeps New York under 46 hours, and has everyone in Harbin together', () => {
  const s = E.suggest(plans, E.DEFAULTS.rate).picks, r = s.find(([k]) => k === 'stop')[1], w = s.find(([k]) => k === 'short')[1];
  assert.equal(r.cash, 5019); assert.deepEqual(r.all.map(p => p.t.id), ['Sd22k', 'Nc22m', 'Y97']);
  for (const p of [r.n, r.s]) { const t = p.t.legs[0].dep.slice(11); assert.ok(t >= '05:00' && t < '22:00'); assert.equal(p.k, r.n.k); }
  assert.ok(r.n.hrs <= 46 && r.together >= 8 && r.y.t.legs[0].arr < r.n.k.arr);
  assert.ok(w.n.t.legs[0].dep < '2027-01-18' && w.pto <= 4 && w.cash < r.cash);
});
test('in the pick all four take one train from Beijing, and Seattle and New York leave by day', () => {
  const s = E.suggest(plans, E.DEFAULTS.rate).picks, r = s[0][1];
  assert.equal(s[0][0], 'best'); assert.equal(r.cash, 4223); assert.deepEqual(r.all.map(p => p.t.id), ['Sk21b', 'Nk21b', 'Yb01210203']); assert.ok(r.together >= 10 && r.pto <= 7);
  for (const p of r.all) { assert.ok(p.k.rail && p.k === r.n.k); assert.deepEqual(p.stays.map(q => [q[0], q[2] - q[1]]).slice(0, 2), [['PEK', 1], ['HRB', 4]]); }
  for (const p of [r.n, r.s]) { const at = p.t.legs[0].dep.slice(11); assert.ok(at >= '05:00' && at < '22:00'); assert.equal(p.t.legs[0].segs.at(-1)[2], 'KE863'); }
});
test('the straight there trip has no night on the way for Seattle or New York', () => {
  const s = E.suggest(plans, E.DEFAULTS.rate).picks, r = s[1][1];
  assert.equal(s[1][0], 'straight'); assert.equal(r.cash, 4374); assert.deepEqual(r.all.map(p => p.t.id), ['Sk22g', 'Nk21g', 'Yh01210203']); assert.ok(r.together >= 9 && r.pto <= 7);
  for (const p of r.all) { const h = p.stays.find(q => q[0] === 'HRB'); assert.ok(h[2] - h[1] >= 4); }
  for (const p of [r.n, r.s]) {
    const legs = p.t.legs, land = p.k ? p.k.arr : legs[legs.length - 2].arr, zone = p === r.n ? 13 : 16;
    assert.equal(p.stays[0][0], 'HRB'); assert.ok((Date.parse(land) - Date.parse(legs[0].dep)) / 36e5 - zone <= 30);
  }
});
test('the pick is the cheapest suggestion, and no trip uses the flight out that is gone', () => {
  const s = E.suggest(plans, E.DEFAULTS.rate).picks;
  assert.ok(s.every(([k, r]) => k !== 'cash' && r.cash >= s[0][1].cash));
  assert.ok(!db.tickets.some(t => t.legs[0].dep.startsWith('2027-01-22') && t.legs[0].segs.some(x => x[2] === 'HU730')));
});
test('the train counts as two hours shorter in the ranking, and the hours shown stay real', () => {
  const r = E.suggest(plans, E.DEFAULTS.rate).picks.find(([k]) => k === 'together')[1], riders = r.all.filter(p => p.k?.rail);
  assert.ok(riders.length > 0);
  for (const p of riders) assert.ok(p.hrs + 1e-6 >= (p.t.legs.reduce((a, l) => a + l.min, 0) + p.k.min + p.m.min) / 60);
  assert.equal(r.hours, r.all.reduce((a, p) => a + p.hrs * p.pax, 0));
  const people = riders.reduce((a, p) => a + (p.who === 'SYD' ? E.DEFAULTS.syd * p.pax : 1), 0), gap = E.score(r, { ...E.DEFAULTS, ease: 0 }) - E.score(r, E.DEFAULTS);
  assert.ok(Math.abs(gap - E.DEFAULTS.rate * 2 * people) < 1e-6);
});
test('the ticket list ranks and filters as it says', () => {
  const r = E.suggest(plans, E.DEFAULTS.rate).picks[0][1];
  for (const who of ['NYC', 'SEA', 'SYD']) {
    const items = E.swaps(r, who, full, E.DEFAULTS).map(r => ({ r })), mine = x => x.r.all.find(p => p.who === who), go = f => E.narrow(items, who, f, db.oneways);
    assert.ok(items.length > 10); assert.deepEqual(go({ sort: 'best' }), items); assert.deepEqual(go({}), items);
    for (const k of Object.keys(E.SORTS)) {
      const l = go({ sort: k }), v = l.map(x => E.SORTS[k](x.r, mine(x))); assert.equal(l.length, items.length);
      l.forEach((x, i) => { if (i) assert.ok(v[i - 1] < v[i] || v[i - 1] === v[i] && items.indexOf(l[i - 1]) < items.indexOf(x), k); });
    }
    const checks = { max: ['22', q => Math.max(...q.t.legs.map(l => l.min)) <= 1320 || q.longest <= 22], stops: ['0', q => q.t.legs.some(l => l.segs.length === 1)], route: ['one', q => (q.t.enter === 'HRB' || q.t.exit === 'HRB')], sold: ['one', q => E.fareInfo(q.t, db.oneways).kind === 'one'],
      leave: ['day', q => { const t = q.t.legs[0].dep.slice(11); return t >= '05:00' && t < '22:00'; }] };
    for (const [k, [v, ok]] of Object.entries(checks)) assert.deepEqual(go({ [k]: v }), items.filter(x => ok(mine(x))), who + k);
    const both = go({ leave: 'day', stops: '1', sort: 'price' }); assert.ok(both.every(x => checks.leave[1](mine(x)) && mine(x).t.legs.every(l => l.segs.length <= 2)));
  }
  const q = dep => ({ who: 'NYC', longest: 1, t: { legs: [{ dep, segs: [1] }] } }), n = (dep, v) => E.narrow([{ r: { all: [q(dep)] } }], 'NYC', { leave: v }, {}).length;
  assert.deepEqual(['2027-01-22T00:10', '2027-01-21T23:00', '2027-01-22T05:00', '2027-01-22T21:59'].map(d => n(d, 'day')), [0, 0, 1, 1]);
  assert.deepEqual(['2027-01-22T16:59', '2027-01-22T17:00', '2027-01-23T06:00', '2027-01-24T12:00', '2027-01-25T18:00'].map(d => n(d, 'off')), [0, 1, 1, 1, 0]);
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

test('the JSON trips match the site, add up and show the same data on the page', () => {
  const j = JSON.parse(read('json/trips.json')), s = E.suggest(plans, E.DEFAULTS.rate);
  assert.deepEqual(j.trips.filter(t => t.suggested).map(t => [t.key, t.url.split('#')[1], t.listed_total_usd]), s.picks.map(([k, r]) => [k, r.id, Math.round(r.cash)]));
  for (const t of j.trips) {
    const parts = [...t.flights_inside_china, ...t.travellers.map(x => x.ticket)], sum = f => parts.reduce((a, x) => a + f(x), t.airport_transfers_and_city_trains_usd);
    assert.ok(Math.abs(sum(x => x.listed_usd) - t.listed_total_usd) <= 1, t.key);
    assert.ok(Math.abs(sum(x => x.latest_check.confirmed ? x.latest_check.usd : x.listed_usd) - t.total_at_latest_check_usd) <= 1, t.key);
    for (const x of t.travellers) for (const [i, st] of x.stays.entries()) if (i) assert.ok(st.first_night >= x.stays[i - 1].leaves);
  }
  const page = read('json/index.html').match(/<pre>(.*)<\/pre>/s)[1].replace(/&lt;/g, '<').replace(/&amp;/g, '&');
  assert.deepEqual(JSON.parse(page), j);
});
