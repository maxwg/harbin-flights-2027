// Writes json/trips.json (every suggested trip in full, for other tools and assistants) and json/index.html, a plain page showing it.
// Called by build.mjs. Latest fare checks and business class prices come from fare-checks.json.
import fs from 'node:fs';

const SITE = 'https://maxwg.github.io/harbin-flights-2027/';
const WHO = { SEA: 'Seattle', NYC: 'New York', SYD: 'Sydney' };
const CITY = { HRB: 'Harbin', SZX: 'Shenzhen and Guangzhou', PEK: 'Beijing', PVG: 'Shanghai', HKG: 'Hong Kong', MFM: 'Macau', ICN: 'Seoul', CAN: 'Guangzhou' };
const NAMES = { best: 'Our pick', straight: 'Straight there', stop: 'Shanghai stop', short: 'Shorter trip', fast: 'Fastest', pto: 'Fewest PTO days', together: 'Most together', south: 'Harbin last' };
const SOLD = { two: 'two one-way tickets, booked separately', one: 'one ticket', mixed: 'flights out and home on different airlines, usually two separate tickets' };
const cents = n => Math.round(n * 100) / 100;

export function writeTrips(db, plans, picks, checks, E) {
  const byId = id => Object.values(plans).flat().find(p => p.id === id);
  const flight = l => ({
    from: l.segs[0][0], to: l.segs[l.segs.length - 1][1], depart_local: l.dep, arrive_local: l.arr, duration_minutes: l.min,
    flights: l.segs.map(([from, to, number]) => ({ number, from, to })),
  });
  // A checked price is a total for `people`. Nothing on file means it was not confirmed, never that it matched.
  const check = (id, people, listed) => {
    const c = checks.economy[id];
    if (!c || c.usd === null) return { confirmed: false, note: c?.note || 'Not rechecked.' };
    const usd = cents(c.usd / c.people * people);
    return { confirmed: true, usd, change_usd: cents(usd - listed), seller: c.seller, checked_on: c.on || checks.checked_on, ...(c.note && { note: c.note }) };
  };
  const trip = (key, name, r, suggested) => {
    const hops = new Map();
    for (const p of r.all) for (const h of [p.k, p.m]) if (h) { const x = hops.get(h.id) || { h, who: [], people: 0 }; x.who.push(WHO[p.who]); x.people += p.pax; hops.set(h.id, x); }
    const inside = [...hops.values()].sort((a, b) => a.h.dep < b.h.dep ? -1 : 1).map(({ h, who, people }) => ({
      who, people, by: h.rail ? 'train' : 'plane', ...flight(h), listed_usd: cents(h.pp * people), listed_fare_seen_on: h.quoted || null, latest_check: check(h.id, people, h.pp * people), search_url: h.rail ? null : E.legUrl(h, people),
    }));
    const travellers = r.all.map(p => {
      const t = p.t, latest = check(t.id, p.pax, t.price), biz = checks.business[t.id];
      return {
        from: WHO[p.who], people: p.pax, leaves: t.legs[0].dep.slice(0, 10), flies_home: t.legs[t.legs.length - 1].dep.slice(0, 10), travel_hours_total: cents(p.hrs), pto_days: p.who === 'SYD' ? null : p.pto,
        stays: E.shown(p, r.n).map(([c, a, b]) => ({ city: CITY[c] || c, first_night: E.iso(a), leaves: E.iso(b), nights: b - a })),
        ticket: {
          id: t.id, sold_as: SOLD[E.fareInfo(t, db.oneways).kind], legs: t.legs.map(flight), listed_usd: t.price, ...(t.split && { listed_usd_each_way: t.split }), listed_fare_seen_on: t.quoted, latest_check: latest,
          business_class: biz ? { usd: biz.usd, more_than_economy_usd: cents(biz.usd - (latest.confirmed ? latest.usd : t.price)), seller: biz.seller } : null, ...(t.bags && { bags: t.bags }),
          search_urls: t.split ? t.legs.map(l => E.legUrl(l, p.pax)) : [E.ticketUrl(t)],
        },
      };
    });
    const parts = [...inside, ...travellers.map(x => x.ticket)], change = parts.reduce((a, x) => a + (x.latest_check.change_usd || 0), 0), now = Math.round(r.cash + change);
    const more = travellers.map(x => x.ticket.business_class?.more_than_economy_usd);
    return {
      key, name, suggested, url: `${SITE}#${r.id}`, listed_total_usd: Math.round(r.cash), total_at_latest_check_usd: now, every_fare_confirmed: parts.every(x => x.latest_check.confirmed || x.by === 'train'),
      business_class_total_usd: more.every(x => x !== undefined) ? Math.round(now + more.reduce((a, b) => a + b, 0)) : null,
      nights_all_four_together: r.together, travellers, flights_inside_china: inside, airport_transfers_and_city_trains_usd: cents(r.all.reduce((a, p) => a + p.ground, 0)),
    };
  };
  const out = {
    title: 'Harbin, Shenzhen and Guangzhou trip options, January and February 2027',
    site: SITE, all_fares_url: `${SITE}reconciled-data.json`, version: db.meta.version, currency: 'USD', fares_checked_on: checks.checked_on,
    group: { people: 4, from: { Seattle: 1, 'New York': 1, Sydney: 2 } },
    how_to_read: [
      'The first trip is the current top pick. "suggested": false marks other versions that are still being considered.',
      'Prices are totals for the people named beside them, not per person. Trip totals cover all four and leave out hotels, meals and visas.',
      'listed_total_usd is what the site shows. total_at_latest_check_usd swaps in the newest price found for each confirmed fare.',
      'latest_check.confirmed: false means the fare could not be confirmed, so check it before relying on that trip.',
      'business_class_total_usd puts each traveller’s own ticket in business class and keeps flights inside China in economy. Short connecting flights on a business ticket may still be in economy. null means it was not priced for every traveller.',
      'Times are local to each airport. PTO days count US weekdays off, for Seattle and New York only.',
      'Fares change often, and nothing here is booked or held.',
    ],
    rules: [
      'New York is never alone: Seattle or Sydney is in the same city every night.',
      'Everyone leaves Harbin by February 11, 2027, before the ice park’s earliest likely closing date.',
      'Shenzhen and Guangzhou count as one stop, with about four days across both.',
    ],
    trips: [...picks.map(([k, r]) => trip(k, NAMES[k], r, true)), ...checks.options.map(o => trip(o.key, o.name, E.route(...['N', 'S', 'Y'].map(c => byId(o.trip.split('_').find(x => x[0] === c)))), false))],
  };
  const text = JSON.stringify(out, null, 1), safe = text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  fs.mkdirSync('json', { recursive: true });
  fs.writeFileSync('json/trips.json', text + '\n');
  fs.writeFileSync('json/index.html', `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Trip data as JSON</title>
<link rel="alternate" type="application/json" href="trips.json"><style>body{font:16px/1.5 system-ui,sans-serif;margin:24px}pre{font-size:13px;white-space:pre-wrap;overflow-wrap:anywhere}</style></head>
<body><h1>Trip data as JSON</h1><p>The same data as a file: <a href="${SITE}json/trips.json">${SITE}json/trips.json</a>. <a href="../">Back to the planner</a>.</p>
<pre>${safe}</pre></body></html>
`);
  return out;
}
