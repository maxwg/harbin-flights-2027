// Route engine. Each traveller gets their own schedule; the group only has to satisfy two rules:
// New York is never alone (Seattle or Sydney is in the same city every night, and on the same
// domestic flights), and all four share at least a chosen number of nights.
// Runs unchanged in the browser and in Node (see test/engine.test.mjs).
const HOLIDAYS = ['2027-01-01', '2027-01-18', '2027-02-15']; // US federal holidays in range (MLK Day, Presidents' Day)
// Harbin's ice park closed between Feb 15 and Mar 10 in the ten winters with a known date (2015-19, 2022-26).
// A 95% lower bound on those dates is about Feb 10 to 12, so nobody's last Harbin evening may be later than this.
const LAST_ICE = '2027-02-10';
const DAY0 = Date.UTC(2027, 0, 1) / 864e5;
const parsed = new Map(); // the same few hundred times come up again and again
const mins = s => { let v = parsed.get(s); if (v === undefined) parsed.set(s, v = readMins(s)); return v; };
const readMins = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), +s.slice(11, 13) || 0, +s.slice(14, 16) || 0) / 6e4;
const day = s => Math.floor(mins(s) / 1440);
const night = s => Math.floor((mins(s) - 300) / 1440); // before 05:00 still belongs to the night before
const iso = n => new Date(n * 864e5).toISOString().slice(0, 10);
const dow = n => (n + 4) % 7; // 0 = Sunday
const bits = n => { n -= n >>> 1 & 0x55555555; n = (n & 0x33333333) + (n >>> 2 & 0x33333333); return Math.imul(n + (n >>> 4) & 0x0f0f0f0f, 0x01010101) >>> 24; };
// Nights are kept as bits from Jan 10. A city has two words of 31 nights: 'HRB' then 'HRB+' (from Feb 10).
const BIT0 = DAY0 + 9, wordBase = k => BIT0 + (k.endsWith('+') ? 31 : 0);
const addNights = (mask, c, a, b) => { for (let d = a; d < b; d++) { const i = d - BIT0, k = i < 31 ? c : c + '+'; if (i >= 0 && i < 62) mask[k] = (mask[k] || 0) | 1 << (i % 31); } };

// US weekdays away. Leaving at or after 17:00, or landing before 09:00, costs no leave that day.
function ptoDays(dep, arr) {
  let a = day(dep), b = day(arr), n = 0;
  if (+dep.slice(11, 13) >= 17) a++;
  if (+arr.slice(11, 13) < 9) b--;
  for (let d = a; d <= b; d++) if (dow(d) % 6 && !HOLIDAYS.includes(iso(d))) n++;
  return n;
}

// Shenzhen and Guangzhou are 30 to 50 minutes apart by train and count as one stop, stored as 'SZX'.
// Days there are daytime hours (09:00 to 21:00) between landing and leaving for the airport, in 12-hour days.
function southDays(arr, dep, away) {
  const a = mins(arr) + 90, b = mins(dep) - 180 - away * 60;
  let n = 0;
  for (let d = day(arr); d <= day(dep); d++) n += Math.max(0, Math.min(b, d * 1440 + 1260) - Math.max(a, d * 1440 + 540));
  return n / 720;
}
// Trains to see both cities: one if you land in one and leave from the other, otherwise there and back.
const cityTrains = (land, exit) => land !== exit ? 1 : 2;

// One traveller: ticket, optional hop to Harbin, then the flight south.
function plan(t, k, m, exits) {
  const inn = t.legs[t.legs.length - 2], home = t.legs[t.legs.length - 1], stays = [];
  const fits = (a, b, h) => mins(b) - mins(a) >= h * 60;
  if (t.legs.length === 3) stays.push([t.stop, night(t.legs[0].arr), night(inn.dep)]);
  let at = night(inn.arr);
  if (k) {
    if (!fits(inn.arr, k.dep, 3)) return null;
    if (night(k.dep) !== at) stays.push([t.enter, at, night(k.dep)]); // no night there when the change is the same day
    at = night(k.arr);
  }
  if (!fits((k || inn).arr, m.dep, 3) || !fits(m.arr, home.dep, 5)) return null;
  stays.push(['HRB', at, night(m.dep)], ['SZX', night(m.arr), night(home.dep)]);
  if (stays.some(s => s[2] <= s[1])) return null;
  const hrb = stays.find(s => s[0] === 'HRB');
  if (hrb[2] - 1 > day(LAST_ICE)) return null;
  const x = exits[t.exit], mask = {};
  for (const [c, a, b] of stays) addNights(mask, c, a, b);
  const hop = m.pp + (k ? k.pp : 0), ground = x.usd + exits.train.usd * cityTrains(m.to, t.exit);
  const first = t.legs[0];
  return {
    id: [t.id, k && k.id, m.id].filter(Boolean).join('~'), t, k, m, stays, mask, who: t.who, pax: t.pax,
    cash: t.price + (hop + ground) * t.pax, ground: ground * t.pax,
    hrs: t.legs.reduce((a, l) => a + l.min, 0) / 60 + m.min / 60 + (k ? k.min / 60 : 0) + x.hrs + exits.train.hrs * (cityTrains(m.to, t.exit) - 1),
    pto: ptoDays(first.dep, home.arr), longest: Math.max(...t.legs.map(l => l.min)) / 60, start: day(first.dep), end: day(home.arr),
    south: southDays(m.arr, home.dep, x.hrs), in: stays[0][1], out: night(home.dep), dates: first.dep.slice(5, 10) + '/' + home.dep.slice(5, 10),
  };
}

function buildPlans(db) {
  const plans = { NYC: [], SEA: [], SYD: [] };
  const south = db.hops.filter(l => l.from === 'HRB'), north = db.hops.filter(l => l.to === 'HRB');
  for (const t of db.tickets) for (const k of t.enter === 'HRB' ? [null] : north.filter(l => l.from === t.enter))
    for (const m of south) { const p = plan(t, k, m, db.exits); if (p) plans[t.who].push(p); }
  return plans;
}

// Known checked bag fees count when comparing plans, but not in the price shown.
const cost = p => p.cash + (p.t.fee || 0);
// Drop plans that another plan beats on both cash and hours with the same nights and flights.
function trim(list) {
  const by = new Map();
  for (const p of list) {
    const key = [p.m.id, p.k ? p.k.id : '', p.t.exit, p.pto, JSON.stringify(p.mask)].join('|');
    by.set(key, [...(by.get(key) || []), p]);
  }
  return [...by.values()].flatMap(g => g.filter(p => !g.some(q => q !== p && cost(q) <= cost(p) && q.hrs <= p.hrs && (cost(q) < cost(p) || q.hrs < p.hrs || q.id < p.id))));
}

const covered = (n, s, y) => {
  for (const c in n.mask) if (n.mask[c] & ~((s.mask[c] || 0) | (y.mask[c] || 0))) return false;
  const on = p => p.m === n.m && (!n.k || p.k === n.k);
  return on(s) || on(y);
};
const together = (n, s, y) => { let c = 0; for (const k in n.mask) c += bits(n.mask[k] & (s.mask[k] || 0) & (y.mask[k] || 0)); return c; };

// After New York leaves, anyone flying out of Hong Kong or Macau spends the extra nights there.
function shown(p, n) {
  const out = p.stays.map(s => [...s]), z = out[out.length - 1];
  if (p.who !== 'NYC' && ['HKG', 'MFM'].includes(p.t.exit) && z[2] > n.out && z[1] < n.out) { out.push([p.t.exit, n.out, z[2]]); z[2] = n.out; }
  return out;
}
const extras = (p, n) => shown(p, n).map(s => s[0]).filter(c => c !== 'HRB' && c !== 'SZX');


function route(n, s, y) {
  const all = [s, n, y];
  return {
    id: all.map(p => p.id).join('_'), n, s, y, all,
    cash: n.cash + s.cash + y.cash, hours: n.hrs + s.hrs + y.hrs * y.pax,
    together: together(n, s, y), pto: n.pto, ptoS: s.pto,
    extraS: extras(s, n), extraY: extras(y, n),
    start: Math.min(...all.map(p => p.start)), end: Math.max(...all.map(p => p.t.legs[p.t.legs.length - 1]).map(l => day(l.dep))),
  };
}
const score = (r, o) => r.cash + o.rate * (r.hours - (1 - o.syd) * r.y.hrs * r.y.pax);

const stayed = p => p.stays.reduce((a, s) => a + s[2] - s[1], 0);

function rank(plans, o) {
  const nights = (p, c) => bits(p.mask[c] || 0) + bits(p.mask[c + '+'] || 0);
  // Cost of one traveller's plan: cash, hours, US leave and a rough price for each night's room.
  const w = p => (o.fees ? cost(p) : p.cash) * o.wCash + o.rate * (p.who === 'SYD' ? o.syd : 1) * p.hrs * p.pax + (p.who === 'SYD' ? 0 : o.wPto * p.pto) + (p.who === 'NYC' ? o.wSouth * Math.abs(p.south - 4) : 0) + o.wNight * stayed(p) * p.pax;
  const CITIES = ['HRB', 'SZX', 'PEK', 'PVG', 'ICN'].flatMap(c => [c, c + '+']); const num = new Map(), kinds = new Map(), code = k => { if (!num.has(k)) num.set(k, num.size); return num.get(k); };
  // Only the cheapest plan matters among those with the same nights, domestic flights and exit.
  // New York's exit only matters when filtering for that city.
  const prep = (l, exits) => {
    const best = new Map();
    for (const p of l) {
      const m = CITIES.map(c => p.mask[c] || 0), key = m.join() + p.m.id + (p.k ? p.k.id : '') + (exits.includes(p.t.exit) ? p.t.exit : '') + p.dates, v = w(p), old = best.get(key);
      if (!old || v < old.v) best.set(key, { p, v, m, len: stayed(p) });
    }
    const list = [...best.values()].sort((a, b) => a.v - b.v), at = new Map();
    list.masks = []; // each distinct set of nights once, so overlaps are worked out once per set
    for (const x of list) { const k = x.m.join(); if (!at.has(k)) { at.set(k, list.masks.length); list.masks.push(x.m); } x.mi = at.get(k);
      // Extra cities depend on New York only through whether nights in Hong Kong or Macau follow its departure.
      const z = x.p.stays[x.p.stays.length - 1], ex = out => { const e = extras(x.p, { out }), k = String(e); if (!kinds.has(k)) kinds.set(k, kinds.size); return { e, key: kinds.get(k) }; };
      x.from = z[1]; x.to = z[2]; x.plain = ex(Infinity); x.late = ex(z[2] - 1); }
    const nums = f => Int32Array.from(list, f); // plain number lists, because the search reads these millions of times
    Object.assign(list, { set: nums(x => x.mi), long: nums(x => x.len), from: nums(x => x.from), to: nums(x => x.to), south: nums(x => code(x.p.m)), north: nums(x => code(x.p.k)), there: nums(x => x.p.t.exit === o.extra) });
    return list;
  };
  const N = prep(plans.NYC.filter(p => p.pto <= o.pto && nights(p, 'HRB') >= o.min && p.south >= o.south - .5 && p.south <= o.southMax + .5 && p.longest <= o.leg && (!o.from || iso(p.start) >= o.from) && (!o.to || iso(p.start) <= o.to)), [o.extra]);
  for (const n of N) { n.hrb = nights(n.p, 'HRB'); n.szx = nights(n.p, 'SZX'); }
  const S = prep(plans.SEA.filter(p => p.longest <= o.leg), ['HKG', 'MFM']), Y = prep(plans.SYD, ['HKG', 'MFM']), found = new Map();
  // One result per set of New York dates and extra cities. Sorted lists and a floor per result keep this quick.
  let top = Infinity;
  // Nights each set shares with New York's, and a number for exactly which nights those are.
  const seenMasks = new Map(), overlap = (l, m, on) => {
    const k = (l === S) + m.join(); let r = seenMasks.get(k);
    if (!r) {
      const ids = new Map(), last = new Map(), n = l.masks.length; r = { shared: new Int32Array(n), sign: new Int32Array(n) };
      for (let j = 0; j < n; j++) {
        let c = 0, t = 0;
        for (const i of on) { const b = m[i] & l.masks[j][i], q = t * 2 ** 31 + b; c += bits(b); if (b || t) { if (!ids.has(q)) ids.set(q, ids.size + 1); t = ids.get(q); } }
        if (!last.has(t)) last.set(t, last.size);
        r.shared[j] = c; r.sign[j] = last.get(t);
      }
      seenMasks.set(k, r);
    }
    return r;
  };
  const memo = new Map(); // New York plans with the same nights and flights share their companions
  for (const n of N) {
    const len = stayed(n.p);
    if (o.limit === 1 && S.length && Y.length && n.v + S[0].v + Y[0].v - o.wTog * len >= top) continue; // even the cheapest companions can't win
    const on = n.m.flatMap((m, i) => m ? [i] : []); // the words New York uses
    // The lists are sorted by cost, so the first plan with a given overlap, flight and extra cities is the one to keep.
    const near = l => {
      const out = [], { shared, sign } = overlap(l, n.m, on), { set, long, from, to, south, north, there } = l, m0 = code(n.p.m), k0 = n.p.k ? code(n.p.k) : 0, leave = n.p.out, max = len + o.more, size = kinds.size * 8;
      if (l.had?.length !== l.masks.length * size) { l.had = new Int32Array(l.masks.length * size); l.run = 0; }
      const had = l.had, run = ++l.run;
      for (let i = 0; i < set.length; i++) {
        const c = shared[set[i]];
        if (c < o.together || long[i] > max) continue;
        const x = l[i], ex = from[i] < leave && leave < to[i] ? x.late : x.plain, m = south[i] === m0, k = !n.p.k || north[i] === k0, same = sign[set[i]] * size + ex.key * 8 + m * 4 + k * 2 + there[i];
        if (had[same] === run) continue;
        had[same] = run;
        out.push({ p: x.p, v: x.v, m: x.m, e: ex.e, c, d: m ? 0 : o.wSplit, on: m && k, key: ex.key });
      }
      return out;
    };
    const same = [n.m, n.p.m.id, n.p.k ? n.p.k.id : '', n.p.out, len].join('|');
    if (!memo.has(same)) { const g = new Map(); for (const y of near(Y)) { const l = g.get(y.key); l ? l.push(y) : g.set(y.key, [y]); } memo.set(same, [near(S), [...g.values()]]); }
    const nk = code(n.p.dates) * 1e8, [Ss, Ys] = memo.get(same), slack = o.wTog * len;
    for (const s of Ss) for (const group of Ys) for (const y of group) {
      // Everything after this in the group costs more, so stop once it can't win.
      const low = n.v + s.v + y.v - slack, had = o.limit === 1 ? top : found.get(nk + s.key * 1e4 + y.key)?.v;
      if (low >= had) break;
      if (!s.on && !y.on) continue;
      if (o.extra !== 'any') {
        const a = s.e.length, b = y.e.length;
        if (o.extra === 'some' ? !(a || b) : o.extra === 'both' ? !(a && b) : !(s.e.includes(o.extra) || y.e.includes(o.extra) || [n.p, s.p, y.p].some(p => p.t.exit === o.extra))) continue;
      }
      const v = n.v + s.v + y.v, key = nk + s.key * 1e4 + y.key, old = found.get(key);
      // Nights with all four can't exceed what either companion shares with New York.
      if (Math.min(s.c, y.c) < o.together || old && old.v <= v + s.d + y.d - o.wTog * Math.min(s.c, y.c)) continue;
      let ok = true, c = 0;
      for (const i of on) { if (n.m[i] & ~(s.m[i] | y.m[i])) { ok = false; break; } c += bits(n.m[i] & s.m[i] & y.m[i]); }
      if (!ok || c < o.together) continue;
      // At the same price, more nights together wins, then an even split between the two cities. Not sharing the flight south costs extra.
      const f = v - c * o.wTog + s.d + y.d + Math.abs(n.hrb - n.szx) * .001;
      if (!old || f < old.v) { found.set(key, { v: f, n: n.p, s: s.p, y: y.p }); if (f < top) top = f; }
    }
  }
  return [...found.values()].sort((a, b) => a.v - b.v).slice(0, o.limit || 200).map(b => route(b.n, b.s, b.y));
}

// Other tickets one traveller could switch to without breaking either rule.
function swaps(r, who, plans, o) {
  const cur = { NYC: r.n, SEA: r.s, SYD: r.y }, out = [];
  for (const p of plans[who]) {
    const c = { ...cur, [who]: p };
    if ((who === 'NYC' || stayed(p) - stayed(c.NYC) <= Math.max(o.more, stayed(cur[who]) - stayed(r.n))) && covered(c.NYC, c.SEA, c.SYD) && together(c.NYC, c.SEA, c.SYD) >= Math.min(o.together, r.together)) out.push(route(c.NYC, c.SEA, c.SYD));
  }
  const seen = new Set();
  return out.sort((a, b) => score(a, o) - score(b, o)).filter(x => { const k = x[{ NYC: 'n', SEA: 's', SYD: 'y' }[who]].t.id; return !seen.has(k) && seen.add(k); });
}

// syd: an hour of Sydney's travel counts for less, since short trips matter most from the US.
const DEFAULTS = { rate: 50, syd: .4, wCash: 1, fees: true, pto: 8, min: 2, together: 2, more: 3, wTog: 50, wPto: 100, wSouth: 150, wNight: 40, wSplit: 150, south: 3, southMax: 9, extra: 'any', from: '', to: '', leg: 26 };

// The suggested trips, and the best trip for each day New York can leave. The build runs this
// once and stores the result, so the page only repeats it when the value of time changes.
const GOOD = { min: 3, together: 4, south: 3 }, leaves = r => iso(r.n.start);
function suggest(plans, rate) {
  const top = o => rank(plans, { ...DEFAULTS, ...GOOD, rate, limit: 1, ...o })[0], by = new Map();
  for (const r of rank(plans, { ...DEFAULTS, ...GOOD, pto: 9, rate, limit: 1e6 })) if (!by.has(leaves(r))) by.set(leaves(r), r);
  const lean = { south: 4, southMax: 4, pto: 7, rate: rate / 2 }; // leans toward price: an hour counts half as much here
  const pick = top({ ...lean, min: 2, together: 7, leg: 23 }) || top({});
  if (pick) by.set(leaves(pick), pick);
  const low = Math.min(...[...by.values()].map(r => r.pto));
  const picks = [['best', pick], ['long', top({ ...lean, together: 8, leg: 22 })], ['cash', top({ rate: .01, fees: false, wPto: 0, wSouth: 0, wNight: 0, wSplit: 0, wTog: .01 })], ['fast', top({ rate: 250 })], ['pto', top({ pto: low, wPto: 400 })], ['together', top({ wTog: 1e4 })]];
  return { days: [...by.values()], picks: picks.filter(([k, r], i) => r && picks.findIndex(q => q[1] && q[1].id === r.id) === i && !(k === 'pto' && r.pto >= pick.pto)) }; // "fewest" must beat the pick
}

// Google Flights search for exactly these dates and airports (the tfs parameter is a small protobuf).
function flightsUrl(legs, pax) {
  const vi = n => { const o = []; while (n > 127) { o.push(n & 127 | 128); n >>>= 7; } o.push(n); return o; };
  const ld = (f, b) => [...vi(f << 3 | 2), ...vi(b.length), ...b], v = (f, n) => [...vi(f << 3), ...vi(n)], s = t => [...t].map(c => c.charCodeAt(0));
  const ap = (f, c) => c.split(',').flatMap(x => ld(f, [...v(1, 1), ...ld(2, s(x))]));
  const b = [...v(1, 28), ...v(2, 2)];
  for (const [d, a, z] of legs) b.push(...ld(3, [...ld(2, s(d)), ...ap(13, a), ...ap(14, z)]));
  for (let i = 0; i < pax; i++) b.push(...v(8, 1));
  b.push(...v(9, 1), ...v(14, 1), ...v(19, legs.length === 1 ? 2 : 3));
  return 'https://www.google.com/travel/flights/search?tfs=' + btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') + '&curr=USD&gl=US&hl=en';
}
const legUrl = (l, pax) => flightsUrl([[l.dep.slice(0, 10), l.segs[0][0], l.segs[l.segs.length - 1][1]]], pax);
const ticketUrl = t => flightsUrl(t.legs.map((l, i) => [l.dep.slice(0, 10), t.who === 'NYC' && i === 0 ? 'JFK,EWR' : l.segs[0][0], t.who === 'NYC' && i === t.legs.length - 1 ? 'JFK,EWR' : l.segs[l.segs.length - 1][1]]), t.pax);
