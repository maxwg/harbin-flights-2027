// Route engine. Each traveller gets their own schedule; the group only has to satisfy two rules:
// New York is never alone (Seattle or Sydney is in the same city every night, and on the same
// domestic flights), and all four share at least a chosen number of nights.
// Runs unchanged in the browser and in Node (see test/engine.test.mjs).
const HOLIDAYS = ['2027-01-01', '2027-01-18', '2027-02-15']; // US federal holidays in range (MLK Day, Presidents' Day)
// Last evening Harbin Ice and Snow World was open in each of the last three winters, moved onto 2027.
const ICE = { 2024: '2027-02-15', 2025: '2027-02-26', 2026: '2027-02-19' };
const DAY0 = Date.UTC(2027, 0, 1) / 864e5;
const mins = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), +s.slice(11, 13) || 0, +s.slice(14, 16) || 0) / 6e4;
const day = s => Math.floor(mins(s) / 1440);
const night = s => Math.floor((mins(s) - 300) / 1440); // before 05:00 still belongs to the night before
const iso = n => new Date(n * 864e5).toISOString().slice(0, 10);
const dow = n => (n + 4) % 7; // 0 = Sunday
const bits = n => { let c = 0; for (; n; n &= n - 1) c++; return c; };
// Nights are kept as bits, 31 to a season: January trips count from Jan 12, February trips from Feb 1.
const BASE = [DAY0 + 11, DAY0 + 31];
const bitsBetween = (a, b, base) => { let m = 0; for (let d = a; d < b; d++) if (d >= base && d < base + 31) m |= 1 << (d - base); return m; };

// US weekdays away. Leaving at or after 17:00, or landing before 09:00, costs no leave that day.
function ptoDays(dep, arr) {
  let a = day(dep), b = day(arr), n = 0;
  if (+dep.slice(11, 13) >= 17) a++;
  if (+arr.slice(11, 13) < 9) b--;
  for (let d = a; d <= b; d++) if (dow(d) % 6 && !HOLIDAYS.includes(iso(d))) n++;
  return n;
}

// One traveller: ticket, optional hop to Harbin, then the flight south.
function plan(t, k, m, exits) {
  const inn = t.legs[t.legs.length - 2], home = t.legs[t.legs.length - 1], stays = [];
  const fits = (a, b, h) => mins(b) - mins(a) >= h * 60;
  if (t.legs.length === 3) stays.push([t.stop, night(t.legs[0].arr), night(inn.dep)]);
  let at = night(inn.arr);
  if (k) {
    if (!fits(inn.arr, k.dep, 3)) return null;
    stays.push([t.enter, at, night(k.dep)]); at = night(k.arr);
  }
  if (!fits((k || inn).arr, m.dep, 3) || !fits(m.arr, home.dep, 5)) return null;
  stays.push(['HRB', at, night(m.dep)], ['SZX', night(m.arr), night(home.dep)]);
  if (stays.some(s => s[2] <= s[1])) return null;
  const season = day(inn.arr) < DAY0 + 35 ? 0 : 1; // Harbin before or after Feb 5
  const x = exits[t.exit], extra = m.to === 'CAN' ? exits.CAN : { hrs: 0, usd: 0 }, mask = {};
  for (const [c, a, b] of stays) mask[c] = (mask[c] || 0) | bitsBetween(a, b, BASE[season]);
  const hop = m.pp + (k ? k.pp : 0), ground = x.usd + extra.usd;
  const first = t.legs[0], hrb = stays.find(s => s[0] === 'HRB');
  return {
    id: [t.id, k && k.id, m.id].filter(Boolean).join('~'), t, k, m, stays, mask, who: t.who, pax: t.pax,
    cash: t.price + (hop + ground) * t.pax, ground: ground * t.pax,
    hrs: t.legs.reduce((a, l) => a + l.min, 0) / 60 + m.min / 60 + (k ? k.min / 60 : 0) + x.hrs + extra.hrs,
    pto: ptoDays(first.dep, home.arr), season, longest: Math.max(...t.legs.map(l => l.min)) / 60,
    ice: Object.fromEntries(Object.entries(ICE).map(([y, d]) => [y, Math.max(0, Math.min(hrb[2], day(d) + 1) - hrb[1])])), hrb: hrb[2] - hrb[1], start: day(first.dep), end: day(home.arr),
    in: stays[0][1], out: night(home.dep), dates: first.dep.slice(5, 10) + '/' + home.dep.slice(5, 10),
  };
}

function buildPlans(db) {
  const plans = { NYC: [], SEA: [], SYD: [] };
  const south = db.hops.filter(l => l.from === 'HRB'), north = db.hops.filter(l => l.to === 'HRB');
  for (const t of db.tickets) for (const k of t.enter === 'HRB' ? [null] : north.filter(l => l.from === t.enter))
    for (const m of south) { const p = plan(t, k, m, db.exits); if (p) plans[t.who].push(p); }
  return plans;
}

// Drop plans that another plan beats on both cash and hours with the same nights and flights.
function trim(list) {
  const by = new Map();
  for (const p of list) {
    const key = [p.m.id, p.k ? p.k.id : '', p.t.exit, p.pto, p.season, JSON.stringify(p.mask)].join('|');
    by.set(key, [...(by.get(key) || []), p]);
  }
  return [...by.values()].flatMap(g => g.filter(p => !g.some(q => q !== p && q.cash <= p.cash && q.hrs <= p.hrs && (q.cash < p.cash || q.hrs < p.hrs || q.id < p.id))));
}

const covered = (n, s, y) => {
  if (n.season !== s.season || n.season !== y.season) return false;
  for (const c in n.mask) if (n.mask[c] & ~((s.mask[c] || 0) | (y.mask[c] || 0))) return false;
  const on = p => p.m === n.m && (!n.k || p.k === n.k);
  return on(s) || on(y);
};
const together = (n, s, y) => { let c = 0; for (const k in n.mask) c += bits(n.mask[k] & (s.mask[k] || 0) & (y.mask[k] || 0)); return c; };

// After New York leaves, anyone flying out of Hong Kong or Guangzhou spends the extra nights there.
function shown(p, n) {
  const out = p.stays.map(s => [...s]), z = out[out.length - 1];
  if (p.who !== 'NYC' && p.t.exit !== 'SZX' && z[2] > n.out && z[1] < n.out) { out.push([p.t.exit, n.out, z[2]]); z[2] = n.out; }
  return out;
}
const extras = (p, n) => shown(p, n).map(s => s[0]).filter(c => c !== 'HRB' && c !== 'SZX');

// Date windows, set by when New York leaves: January, before Feb 13, Feb 13 to 15 (Presidents' Day weekend), later.
const period = p => p.start < DAY0 + 31 ? 'jan' : p.start < DAY0 + 43 ? 'early' : p.start < DAY0 + 46 ? 'mid' : 'late';
const iceYears = p => Object.values(p.ice).filter(n => n === p.hrb).length; // winters it was open on every Harbin evening

function route(n, s, y) {
  const all = [s, n, y];
  return {
    id: all.map(p => p.id).join('_'), n, s, y, all,
    cash: n.cash + s.cash + y.cash, hours: n.hrs + s.hrs + y.hrs * y.pax,
    together: together(n, s, y), pto: n.pto, ptoS: s.pto,
    extraS: extras(s, n), extraY: extras(y, n), when: period(n), ice: n.ice,
    start: Math.min(...all.map(p => p.start)), end: Math.max(...all.map(p => p.t.legs[p.t.legs.length - 1]).map(l => day(l.dep))),
  };
}
const score = (r, o) => r.cash + o.rate * r.hours;

const stayed = p => p.stays.reduce((a, s) => a + s[2] - s[1], 0);

function rank(plans, o) {
  const nights = (p, c) => bits(p.mask[c] || 0), w = p => p.cash * o.wCash + o.rate * p.hrs * p.pax;
  const CITIES = ['HRB', 'SZX', 'PEK', 'PVG', 'ICN'], num = new Map(), code = k => { if (!num.has(k)) num.set(k, num.size); return num.get(k); };
  // Only the cheapest plan matters among those with the same nights, domestic flights and exit.
  const prep = l => {
    const best = new Map();
    for (const p of l) {
      const m = CITIES.map(c => p.mask[c] || 0), key = m.join() + p.m.id + (p.k ? p.k.id : '') + (p.t.exit === 'SZX' ? '' : p.t.exit) + p.dates, v = w(p), old = best.get(key);
      if (!old || v < old.v) best.set(key, { p, v, m });
    }
    return [...best.values()].sort((a, b) => a.v - b.v);
  };
  const N = prep(plans.NYC.filter(p => p.pto <= o.pto && nights(p, 'HRB') >= o.min && nights(p, 'SZX') >= o.min && p.longest <= o.leg && (!o.ice || iceYears(p) === 3) && (o.when === 'any' || o.when === period(p))));
  const S = prep(plans.SEA.filter(p => p.longest <= o.leg)), Y = prep(plans.SYD), found = new Map();
  // One result per set of New York dates and extra cities. Sorted lists and a floor per result keep this quick.
  let top = Infinity;
  for (const n of N) {
    const len = stayed(n.p);
    const near = l => {
      const out = [];
      for (const x of l) {
        if (x.p.season !== n.p.season) continue;
        let c = 0; for (let i = 0; i < 5; i++) c += bits(n.m[i] & x.m[i]);
        if (c < o.together || stayed(x.p) - len > o.more) continue;
        const e = extras(x.p, n.p);
        out.push({ p: x.p, v: x.v, m: x.m, e, on: x.p.m === n.p.m && (!n.p.k || x.p.k === n.p.k), key: code('e' + e) });
      }
      return out;
    };
    const nk = code(n.p.dates) * 1e8, Ss = near(S), Ys = near(Y), slack = o.wTog * 16;
    for (const s of Ss) for (const y of Ys) {
      if (o.limit === 1 && n.v + s.v + y.v - slack >= top) break;
      if (!s.on && !y.on) continue;
      if (o.extra !== 'any') {
        const a = s.e.length, b = y.e.length;
        if (o.extra === 'some' ? !(a || b) : o.extra === 'both' ? !(a && b) : !(s.e.includes(o.extra) || y.e.includes(o.extra))) continue;
      }
      const v = n.v + s.v + y.v, key = nk + s.key * 1e4 + y.key, old = found.get(key);
      if (old && old.v <= v - slack) continue;
      let ok = true, c = 0;
      for (let i = 0; i < 5; i++) { if (n.m[i] & ~(s.m[i] | y.m[i])) { ok = false; break; } c += bits(n.m[i] & s.m[i] & y.m[i]); }
      if (!ok || c < o.together) continue;
      // At the same price, more nights together wins, then an even split between the two cities.
      const f = v - c * o.wTog + Math.abs(bits(n.m[0]) - bits(n.m[1])) * .001;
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

const DEFAULTS = { rate: 50, wCash: 1, pto: 8, min: 2, together: 2, more: 3, wTog: 50, extra: 'any', when: 'any', ice: false, leg: 26 };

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
