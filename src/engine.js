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
// New York gets one of EITHER off, not both: each counts as a weekday, then one is given back.
const EITHER = ['2027-01-18', '2027-01-22'];
function ptoDays(dep, arr, who) {
  let a = day(dep), b = day(arr), n = 0, gift = 0;
  if (+dep.slice(11, 13) >= 17) a++;
  if (+arr.slice(11, 13) < 9) b--;
  for (let d = a; d <= b; d++) {
    const either = who === 'NYC' && EITHER.includes(iso(d));
    if (either) gift = 1;
    if (dow(d) % 6 && (either || !HOLIDAYS.includes(iso(d)))) n++;
  }
  return n - gift;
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
const inSouth = c => c === 'SZX' || c === 'CAN';

// One traveller: ticket, optional hop k to Harbin, then the flight m south.
// South first (rev): ticket to Shenzhen or Guangzhou, the flight m north, then optional hop k from Harbin to Beijing to fly home.
function plan(t, k, m, exits) {
  const inn = t.legs[t.legs.length - 2], home = t.legs[t.legs.length - 1], stays = [], rev = inSouth(t.enter);
  const fits = (a, b, h) => mins(b) - mins(a) >= h * 60;
  if (t.legs.length === 3) stays.push([t.stop, night(t.legs[0].arr), night(inn.dep)]);
  let at = night(inn.arr);
  const quick = !rev && !!k && (night(k.dep) === at || !fits(inn.arr, k.dep, 6)); // a change on the way, not a night there
  if (rev) {
    const off = (k || home).dep;
    if (!fits(inn.arr, m.dep, 5) || !fits(m.arr, off, 3) || k && !fits(k.arr, home.dep, 4)) return null;
    stays.push(['SZX', at, night(m.dep)], ['HRB', night(m.arr), night(off)]);
    if (k && night(k.arr) !== night(home.dep)) stays.push([t.exit, night(k.arr), night(home.dep)]);
  } else if (k) {
    if (!fits(inn.arr, k.dep, 3)) return null;
    if (!quick) stays.push([t.enter, at, night(k.dep)]);
    at = night(k.arr);
  }
  if (!rev) {
    if (!fits((k || inn).arr, m.dep, 3) || !fits(m.arr, home.dep, 5)) return null;
    stays.push(['HRB', at, night(m.dep)], ['SZX', night(m.arr), night(home.dep)]);
  }
  if (stays.some(s => s[2] <= s[1])) return null;
  const hrb = stays.find(s => s[0] === 'HRB');
  if (hrb[2] - 1 > day(LAST_ICE)) return null;
  const x = rev ? { usd: 0, hrs: 0 } : exits[t.exit], trains = rev ? cityTrains(t.enter, m.from) : cityTrains(m.to, t.exit), mask = {};
  for (const [c, a, b] of stays) addNights(mask, c, a, b);
  const hop = m.pp + (k ? k.pp : 0), ground = x.usd + exits.train.usd * trains;
  // A same-day change between two tickets counts as travel time, like a change on one ticket does.
  const gap = !k ? 0 : rev ? night(k.arr) === night(home.dep) ? mins(home.dep) - mins(k.arr) : 0 : quick ? mins(k.dep) - mins(inn.arr) : 0;
  const first = t.legs[0];
  return {
    id: [t.id, k && k.id, m.id].filter(Boolean).join('~'), t, k, m, stays, mask, who: t.who, pax: t.pax, rev,
    own: rev ? !!k && day(k.dep) === day(home.dep) : quick, // New York may take this hop alone when it only connects to its long flight
    cash: t.price + (hop + ground) * t.pax, ground: ground * t.pax,
    hrs: t.legs.reduce((a, l) => a + l.min, 0) / 60 + m.min / 60 + (k ? (k.min + gap) / 60 : 0) + x.hrs + exits.train.hrs * (trains - 1),
    pto: ptoDays(first.dep, home.arr, t.who), longest: Math.max(...t.legs.map(l => l.min)) / 60, start: day(first.dep), end: day(home.arr),
    south: rev ? southDays(inn.arr, m.dep, 0) : southDays(m.arr, home.dep, x.hrs), in: stays[0][1], out: night(home.dep), dates: (rev ? 'S' : '') + first.dep.slice(5, 10) + '/' + home.dep.slice(5, 10),
  };
}

function buildPlans(db) {
  const plans = { NYC: [], SEA: [], SYD: [] };
  const south = db.hops.filter(l => l.from === 'HRB' && inSouth(l.to)), north = db.hops.filter(l => l.to === 'HRB' && inSouth(l.from));
  const links = t => inSouth(t.enter) ? t.exit === 'HRB' ? [null] : db.hops.filter(l => l.from === 'HRB' && l.to === t.exit) : t.enter === 'HRB' ? [null] : db.hops.filter(l => l.to === 'HRB' && l.from === t.enter);
  for (const t of db.tickets) for (const k of links(t))
    for (const m of inSouth(t.enter) ? north : south) { const p = plan(t, k, m, db.exits); if (p) plans[t.who].push(p); }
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
  if (n.rev !== s.rev || n.rev !== y.rev) return false; // everyone visits the cities in the same order
  for (const c in n.mask) if (n.mask[c] & ~((s.mask[c] || 0) | (y.mask[c] || 0))) return false;
  const on = p => p.m === n.m && (!n.k || n.own || p.k === n.k);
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
// The train from Beijing is comfortable, so the ranking counts it as o.ease hours shorter. The hours shown are always the real ones.
const felt = (p, o) => p.hrs - (p.k && p.k.rail ? o.ease : 0);
const score = (r, o) => r.cash + o.rate * (felt(r.n, o) + felt(r.s, o) + o.syd * felt(r.y, o) * r.y.pax);

const stayed = p => p.stays.reduce((a, s) => a + s[2] - s[1], 0);

function rank(plans, o) {
  const nights = (p, c) => bits(p.mask[c] || 0) + bits(p.mask[c + '+'] || 0);
  // Cost of one traveller's plan: cash, hours, US leave and a rough price for each night's room.
  const w = p => (o.fees ? cost(p) : p.cash) * o.wCash + o.rate * (p.who === 'SYD' ? o.syd : 1) * felt(p, o) * p.pax + (p.who === 'SYD' ? 0 : o.wPto * p.pto) + (p.who === 'NYC' ? o.wSouth * Math.abs(p.south - 4) : 0) + o.wNight * stayed(p) * p.pax;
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
    Object.assign(list, { set: nums(x => x.mi), long: nums(x => x.len), from: nums(x => x.from), to: nums(x => x.to), south: nums(x => code(x.p.m)), north: nums(x => code(x.p.k)), there: nums(x => !x.p.rev && x.p.t.exit === o.extra), rev: nums(x => x.p.rev) });
    return list;
  };
  const way = p => o.order === 'any' || p.rev === (o.order === 'south');
  const N = prep(plans.NYC.filter(p => way(p) && p.pto <= o.pto && nights(p, 'HRB') >= o.min && p.south >= o.south - .5 && p.south <= o.southMax + .5 && p.longest <= o.leg && (!o.from || iso(p.start) >= o.from) && (!o.to || iso(p.start) <= o.to)), [o.extra]);
  for (const n of N) { n.hrb = nights(n.p, 'HRB'); n.szx = nights(n.p, 'SZX'); }
  const S = prep(plans.SEA.filter(p => way(p) && p.longest <= o.leg), ['HKG', 'MFM']), Y = prep(plans.SYD.filter(way), ['HKG', 'MFM']), found = new Map();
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
      const out = [], { shared, sign } = overlap(l, n.m, on), { set, long, from, to, south, north, there, rev } = l, r0 = +n.p.rev, m0 = code(n.p.m), k0 = n.p.k ? code(n.p.k) : 0, leave = n.p.out, max = len + o.more, size = kinds.size * 8;
      if (l.had?.length !== l.masks.length * size) { l.had = new Int32Array(l.masks.length * size); l.run = 0; }
      const had = l.had, run = ++l.run;
      for (let i = 0; i < set.length; i++) {
        const c = shared[set[i]];
        if (c < o.together || long[i] > max || rev[i] !== r0) continue;
        const x = l[i], ex = from[i] < leave && leave < to[i] ? x.late : x.plain, m = south[i] === m0, k = !n.p.k || n.p.own || north[i] === k0, same = sign[set[i]] * size + ex.key * 8 + m * 4 + k * 2 + there[i];
        if (had[same] === run) continue;
        had[same] = run;
        out.push({ p: x.p, v: x.v, m: x.m, e: ex.e, c, d: m ? 0 : o.wSplit, on: m && k, key: ex.key });
      }
      return out;
    };
    const same = [n.m, n.p.m.id, n.p.k ? n.p.k.id : '', n.p.own, n.p.out, len].join('|');
    if (!memo.has(same)) { const g = new Map(); for (const y of near(Y)) { const l = g.get(y.key); l ? l.push(y) : g.set(y.key, [y]); } memo.set(same, [near(S), [...g.values()]]); }
    const nk = code(n.p.dates) * 1e8, [Ss, Ys] = memo.get(same), slack = o.wTog * len;
    for (const s of Ss) for (const group of Ys) for (const y of group) {
      // Everything after this in the group costs more, so stop once it can't win.
      const low = n.v + s.v + y.v - slack, had = o.limit === 1 ? top : found.get(nk + s.key * 1e4 + y.key)?.v;
      if (low >= had) break;
      if (!s.on && !y.on) continue;
      if (o.extra !== 'any') {
        const a = s.e.length, b = y.e.length;
        if (o.extra === 'some' ? !(a || b) : o.extra === 'both' ? !(a && b) : !(s.e.includes(o.extra) || y.e.includes(o.extra) || [n.p, s.p, y.p].some(p => !p.rev && p.t.exit === o.extra))) continue;
      }
      const v = n.v + s.v + y.v, key = nk + s.key * 1e4 + y.key, old = found.get(key);
      // Nights with all four can't exceed what either companion shares with New York.
      if (Math.min(s.c, y.c) < o.together || old && old.v <= v + s.d + y.d - o.wTog * Math.min(s.c, y.c)) continue;
      let ok = true, c = 0;
      for (const i of on) { if (n.m[i] & ~(s.m[i] | y.m[i])) { ok = false; break; } c += bits(n.m[i] & s.m[i] & y.m[i]); }
      if (!ok || c < o.together) continue;
      // At the same price, more nights together wins, then an even split between the two cities. Not sharing the flight between Harbin and the south costs extra.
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

// One direction of a ticket: 0 is the way out (with any stopover), 1 is the way home. Flights and dates identify it.
const way = (t, dir) => dir ? t.legs.slice(-1) : t.legs.slice(0, -1);
const flown = legs => legs.map(l => l.segs.map(s => s[2]).join('+') + '@' + l.dep.slice(0, 10)).join('/');

// How a ticket is sold: 'two' one-ways, 'one' booking, or 'mixed' when the directions share no airline and may be
// two bookings. 'one' only gets a separate price and a saving when every flight's one-way price is on file.
function fareInfo(t, oneways) {
  if (t.split) return { kind: 'two' };
  const codes = dir => way(t, dir).flatMap(l => l.segs.map(s => s[2].slice(0, 2))), home = codes(1);
  if (!codes(0).some(c => home.includes(c))) return { kind: 'mixed' };
  const each = t.legs.map(l => oneways[`${t.who}:${flown([l])}`]);
  if (each.some(x => x === undefined)) return { kind: 'one' };
  const apart = each.reduce((a, b) => a + b, 0);
  return { kind: 'one', apart, saves: Math.max(0, apart - t.price) };
}

// More pairs of one-way tickets from the one-way prices on file, for changing a single flight. They are left out
// of the ranking. Ids come from the flights alone, so saved links keep working when fares are added.
function pairs(db) {
  const ways = [new Map(), new Map()], have = new Map(), out = [];
  for (const t of db.tickets) if (t.legs.length === 2) {
    const both = `${t.who}:${flown(t.legs)}`;
    have.set(both, Math.min(have.get(both) ?? Infinity, t.split ? 0 : t.price));
    t.legs.forEach((l, dir) => { const k = `${t.who}:${flown([l])}`, w = ways[dir];
      // Bag notes on stored pairs are about one direction, so only that direction keeps them.
      const bags = t.split && (dir ? /going home/ : /way out/).test(t.bags || '') ? { fee: t.fee, bags: t.bags } : null;
      if (db.oneways[k] !== undefined && (!w.has(k) || bags)) w.set(k, { t, l, price: db.oneways[k], bags }); });
  }
  const code = l => l.dep.slice(5, 7) + l.dep.slice(8, 10) + l.segs.map(s => s[2]).join('');
  for (const a of ways[0].values()) for (const b of ways[1].values()) {
    const price = a.price + b.price, bags = [a.bags, b.bags].filter(Boolean);
    if (a.t.who !== b.t.who || a.l.arr >= b.l.dep || have.get(`${a.t.who}:${flown([a.l, b.l])}`) <= price) continue;
    const { fee, bags: _, stop, ...t } = a.t;
    out.push({ ...t, id: `${t.who[0]}w${code(a.l)}y${code(b.l)}`, price, exit: b.t.exit, legs: [a.l, b.l], split: [a.price, b.price], ...(bags.length && { fee: bags.reduce((n, x) => n + (x.fee || 0), 0), bags: bags.map(x => x.bags).join(' ') }) });
  }
  return out;
}

// Other flights for one direction of a pair of one-way tickets. The other direction and the flights inside China
// stay as they are, except the hop to or from an airport this flight no longer uses.
function legSwaps(r, who, dir, plans, o) {
  const p = r.all.find(x => x.who === who), end = dir ? 'exit' : 'enter';
  if (!p.t.split) return [];
  const now = flown(way(p.t, dir)), keep = flown(way(p.t, 1 - dir));
  return swaps(r, who, { [who]: plans[who].filter(q => q.t.split && q.m === p.m && (q.k === p.k || q.t[end] !== p.t[end]) && flown(way(q.t, 1 - dir)) === keep && flown(way(q.t, dir)) !== now) }, o);
}

// Ranking and filters for the list of other tickets. Items are { r } with a trip, in best overall order; q is that
// traveller's plan in it. Ties keep the best overall order. Leaving times are local to the first airport.
const SORTS = { best: () => 0, price: r => r.cash, time: (r, q) => q.hrs, longest: (r, q) => q.longest, pto: (r, q) => q.pto, together: r => -r.together };
const leaves0 = q => q.t.legs[0].dep, hour = s => +s.slice(11, 13) + s.slice(14, 16) / 60, stops = q => q.t.legs.map(l => l.segs.length - 1);
const TESTS = {
  max: (q, v) => q.longest <= +v,
  stops: (q, v) => v === '0' ? stops(q).includes(0) : Math.max(...stops(q)) <= +v,
  leave: (q, v) => { const h = hour(leaves0(q)), d = new Date(leaves0(q).slice(0, 10) + 'T00:00Z').getUTCDay(); return v === 'day' ? h >= 5 && h < 22 : d === 6 || d === 0 || d === 5 && h >= 17; },
  route: (q, v) => (v === 'one') === !q.k,
  sold: (q, v, oneways) => (v === 'one') === (fareInfo(q.t, oneways).kind === 'one'),
};
function narrow(items, who, pick, oneways) {
  const mine = x => x.r.all.find(p => p.who === who), by = SORTS[pick.sort] || SORTS.best;
  return items.filter(x => Object.keys(TESTS).every(k => !pick[k] || TESTS[k](mine(x), pick[k], oneways))).sort((a, b) => by(a.r, mine(a)) - by(b.r, mine(b)));
}

// Other flights or trains for one hop inside China, moving everyone who is on it. byId: a Map of plans per traveller.
const area = c => c === 'CAN' ? 'SZX' : c;
function hopSwaps(r, hop, hops, byId, o) {
  const out = [];
  for (const h of hops) {
    if (h === hop || area(h.from) !== area(hop.from) || area(h.to) !== area(hop.to)) continue;
    const [n, s, y] = [r.n, r.s, r.y].map(p => p.k === hop || p.m === hop ? byId[p.who].get(p.id.split('~').map(x => x === hop.id ? h.id : x).join('~')) : p);
    if (n && s && y && covered(n, s, y) && together(n, s, y) >= Math.min(o.together, r.together)) out.push({ hop: h, r: route(n, s, y) });
  }
  return out.sort((a, b) => a.hop.dep < b.hop.dep ? -1 : 1);
}

// order: 'harbin' visits Harbin first, 'south' visits it last, 'any' allows both.
// syd: an hour of Sydney's travel counts for less, since short trips matter most from the US.
const DEFAULTS = { rate: 50, syd: .4, ease: 2, wCash: 1, fees: true, pto: 8, min: 2, together: 2, more: 3, wTog: 50, wPto: 100, wSouth: 150, wNight: 40, wSplit: 150, south: 3, southMax: 9, extra: 'any', order: 'any', from: '', to: '', leg: 26 };

// The suggested trips, and the best trip for each day New York can leave. All are Harbin first, except the 'south' pick. The build runs this
// once and stores the result, so the page only repeats it when the value of time changes.
const GOOD = { min: 3, together: 4, south: 3 }, leaves = r => iso(r.n.start);
function suggest(plans, rate) {
  const top = (o, from = plans) => rank(from, { ...DEFAULTS, ...GOOD, order: 'harbin', rate, limit: 1, ...o })[0], by = new Map();
  for (const r of rank(plans, { ...DEFAULTS, ...GOOD, order: 'harbin', pto: 9, rate, limit: 1e6 })) if (!by.has(leaves(r))) by.set(leaves(r), r);
  const lean = { south: 4, southMax: 4, pto: 7, rate: rate / 2 }; // leans toward price: an hour counts half as much here
  // Shanghai stop: nobody leaves the US between 10 pm and 5 am, New York spends a night in Shanghai on the way and travels 46 hours at most in total.
  const easy = { ...plans, SEA: plans.SEA.filter(p => TESTS.leave(p, 'day')), NYC: plans.NYC.filter(p => TESTS.leave(p, 'day') && p.hrs <= 46 && p.stays[0][0] === 'PVG') };
  // The pick: everyone takes the same train from Beijing, and Seattle and New York leave by day and land in Beijing on the same flight. Everyone has 4 nights in Harbin and 10 together.
  const rail = p => p.k && p.k.rail, byDay = p => rail(p) && TESTS.leave(p, 'day');
  const via = p => { const l = p.t.legs[0]; return l.segs[l.segs.length - 1][2] + l.arr; }, us = { SEA: plans.SEA.filter(byDay), NYC: plans.NYC.filter(byDay) }, SYD = plans.SYD.filter(rail);
  const same = [...new Set(us.NYC.map(via))].filter(k => us.SEA.some(p => via(p) === k)).map(k => top({ ...lean, wNight: 0, min: 4, together: 10 }, { SEA: us.SEA.filter(p => via(p) === k), NYC: us.NYC.filter(p => via(p) === k), SYD }));
  const pick = same.filter(Boolean).sort((a, b) => a.cash - b.cash)[0] || top({});
  // Straight there: Seattle and New York reach Harbin within 30 hours, with no night in a city on the way. Everyone has 4 nights there and 9 together.
  const there = p => { const inn = p.t.legs[p.t.legs.length - 2]; return inn.min / 60 + (p.k ? (mins(p.k.arr) - mins(inn.arr)) / 60 : 0); };
  const direct = p => p.stays[0][0] === 'HRB' && there(p) <= 30;
  const straight = { ...plans, SEA: plans.SEA.filter(direct), NYC: plans.NYC.filter(direct) };
  if (pick) by.set(leaves(pick), pick);
  const low = Math.min(...[...by.values()].map(r => r.pto));
  const picks = [['best', pick], ['straight', top({ ...lean, wNight: 0, min: 4, together: 9 }, straight)], ['stop', top({ ...lean, together: 8 }, easy)], ['short', top({ ...lean, min: 2, together: 7, leg: 23, to: '2027-01-17' })], ['fast', top({ rate: 250 })], ['pto', top({ pto: low, wPto: 400 })], ['together', top({ wTog: 1e4 })], ['south', top({ order: 'south', southMax: 4, pto: 7, together: 6, rate: rate / 2 })]];
  return { days: [...by.values()], picks: picks.filter(([k, r], i) => r && picks.findIndex(q => q[1] && q[1].id === r.id) === i && !(k === 'pto' && picks.some(q => q[0] !== k && q[1] && q[1].pto <= r.pto))) }; // "fewest" must beat every other suggestion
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
