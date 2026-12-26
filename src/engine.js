// Route engine: turns single-traveller fares + shared legs into every valid group trip.
// Runs unchanged in the browser and in Node (see test/engine.test.mjs).
const HOLIDAYS = ['2027-01-01', '2027-01-18']; // US federal holidays in range (MLK Day = Jan 18)
const day = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5;
const iso = n => new Date(n * 864e5).toISOString().slice(0, 10);
const dow = n => (n + 4) % 7; // 0 = Sunday

// Weekdays touched from local departure to local return. Leaving at or after 17:00 costs no leave
// that day; landing home before 09:00 costs none either. Unknown clocks count as a full day.
function ptoDays(dep, arr) {
  let a = day(dep), b = day(arr), n = 0;
  if (dep.length > 10 && +dep.slice(11, 13) >= 17) a++;
  if (arr.length > 10 && +arr.slice(11, 13) < 9) b--;
  for (let d = a; d <= b; d++) if (dow(d) % 6 && !HOLIDAYS.includes(iso(d))) n++;
  return n;
}

// A US passport can use 240-hour visa-free transit only when the place flown in from
// differs from the place flown out to (Hong Kong counts as its own region).
const transitOk = f => !!(f.from_region && f.to_region && f.from_region !== f.to_region);

function buildRoutes(db) {
  const { fares, legs, exits } = db, out = [];
  const by = w => fares.filter(f => f.who === w);
  const S = by('SEA'), N = by('NYC'), Y = by('SYD');
  const finals = legs.filter(l => l.from === 'HRB' && l.to === 'SZX');
  const meets = legs.filter(l => l.to === 'HRB');
  for (const m of finals) for (const s of S) {
    const meet0 = s.enter === 'HRB' ? [null] : meets.filter(l => l.from === s.enter);
    for (const k of meet0) for (const n of N) {
      if (n.enter !== s.enter) continue;
      for (const y of Y) {
        if (y.enter !== s.enter) continue;
        const r = combine(s, n, y, k, m, exits);
        if (r) out.push(r);
      }
    }
  }
  return out;
}

function combine(s, n, y, k, m, exits) {
  const T = [s, n, y], land = T.map(f => day(f.out.arr));
  const last = Math.max(...land), first = Math.min(...land);
  // Everyone must have landed before the first shared leg, and nobody may fly home before the last.
  const lead = k || m;
  if (T.some(f => f.out.arr.length > 10 && lead.dep.length > 10 ? f.out.arr >= lead.dep : day(f.out.arr) >= day(lead.dep))) return null;
  if (k && day(k.arr) >= day(m.dep)) return null;
  if (T.some(f => day(f.home.dep) <= day(m.arr))) return null;
  const inHrb = k ? day(k.arr) : last;
  const harbin = day(m.dep) - inHrb, meetN = k ? day(k.dep) - last : 0;
  const shenzhen = Math.min(...T.map(f => day(f.home.dep))) - day(m.arr);
  if (harbin < 1 || shenzhen < 1) return null;
  const midH = m.hrs + (k ? k.hrs : 0);
  let air = m.price + (k && !k.rail ? k.price : 0), ground = k && k.rail ? k.price : 0, hours = 0;
  const people = T.map(f => {
    const x = exits[f.exit], h = f.out.hrs + midH + f.home.hrs + x.hrs;
    air += f.price; ground += x.usd * f.pax; hours += h * f.pax;
    return { who: f.who, pax: f.pax, hrs: h, price: f.price };
  });
  const id = [s.id, n.id, y.id, k && k.id, m.id].filter(Boolean).join('-');
  const usVisa = [s, n].filter(f => !transitOk(f)).length;
  return {
    id, s, n, y, k, m, people, air, ground, hours, harbin, shenzhen, meetN,
    cash: air + ground,
    city: s.enter === 'HRB' ? '' : s.enter,
    pto: Math.max(...[s, n].map(f => ptoDays(f.out.dep, f.home.arr))),
    ptoS: ptoDays(s.out.dep, s.home.arr), ptoN: ptoDays(n.out.dep, n.home.arr),
    gap: last - first, usVisa,
    start: iso(Math.min(...T.map(f => day(f.out.dep)))), end: iso(Math.max(...T.map(f => day(f.home.dep)))),
    exits: [...new Set(T.map(f => f.exit))],
    shape: [s.out.dep.slice(0, 10), s.home.dep.slice(0, 10), s.enter, m.dep.slice(0, 10)].join('|'),
  };
}

const score = (r, o) => r.cash + o.rate * r.hours + (o.visa ? r.usVisa * o.visaUsd : 0);

function rank(routes, o) {
  const keep = routes.filter(r =>
    r.pto <= o.pto && r.gap <= o.gap && r.harbin >= o.minH && r.shenzhen >= o.minS &&
    (o.city === 'any' || (o.city === 'none' ? !r.city : o.city === 'some' ? r.city : r.city === o.city)) &&
    (o.exit === 'any' || (o.exit === 'visa' ? r.usVisa === 0 : r.exits.every(e => e === o.exit))) &&
    (!o.nyc || r.people[1].hrs <= o.nyc) &&
    (o.window === 'any' || r.s.out.dep.slice(0, 10) + '|' + r.s.home.dep.slice(0, 10) === o.window));
  const cost = r => r.cash + (o.visa ? r.usVisa * o.visaUsd : 0);
  const key = { value: r => score(r, o), cash: cost, hours: r => r.hours, nyc: r => r.people[1].hrs }[o.sort];
  // Ties break on the other headline measure so the order is stable and meaningful.
  return keep.map(r => [key(r), o.sort === 'cash' ? score(r, o) : cost(r), r])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1] || Math.abs(a[2].harbin - a[2].shenzhen) - Math.abs(b[2].harbin - b[2].shenzhen) || (a[2].id < b[2].id ? -1 : 1)).map(x => x[2]);
}

const bestPerShape = list => { const seen = new Set(); return list.filter(r => !seen.has(r.shape) && seen.add(r.shape)); };

const DEFAULTS = { rate: 20, pto: 8, gap: 2, minH: 2, minS: 2, city: 'any', exit: 'any', window: 'any', nyc: 0, visa: false, visaUsd: 185, sort: 'value' };
