// Builds the single-file site from src/ + reconciled-data.json, then the deployable zip.
// Plain Node on Windows, macOS and Linux: no shell tools needed.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { writeTrips } from './trips-json.mjs';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const read = f => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
const db = JSON.parse(read('reconciled-data.json'));
// Work out the opening suggestions here, so the page opens without ranking every trip first.
const E = new Function(read('src/engine.js') + ';return { buildPlans, trim, rank, suggest, DEFAULTS, GOOD, route, shown, iso, fareInfo, ticketUrl, legUrl }')();
const all = E.buildPlans(db), plans = Object.fromEntries(Object.entries(all).map(([k, v]) => [k, E.trim(v)])), s = E.suggest(plans, E.DEFAULTS.rate);
const table = E.rank(plans, { ...E.DEFAULTS, ...E.GOOD, limit: 1e6 });
db.start = { rows: table.slice(0, 30).map(r => r.id), count: table.length, days: s.days.map(r => r.id), picks: s.picks.map(([k, r]) => [k, r.id]), ptos: [...new Set(plans.NYC.map(p => p.pto))].sort((a, b) => a - b) };
const data = JSON.stringify(db).replace(/</g, '\\u003c');
const html = read('src/page.html').replace('/*DATA*/', () => data).replace('/*ENGINE*/', () => read('src/engine.js'));
for (const f of ['index.html', 'harbin-flights-2027.html']) fs.writeFileSync(f, html);

writeTrips(db, all, s.picks, JSON.parse(read('fare-checks.json')), E);

// Minimal zip writer. Fixed timestamps keep the archive identical when nothing changed.
function zip(files) {
  const parts = [], dir = [];
  let at = 0;
  for (const name of files) {
    const raw = Buffer.from(read(name)), body = zlib.deflateRawSync(raw, { level: 9 }), n = Buffer.from(name);
    const meta = Buffer.alloc(26);
    meta.writeUInt16LE(20, 0); meta.writeUInt16LE(8, 4); meta.writeUInt16LE(0x21, 8); // v2.0, deflate, 1980-01-01
    meta.writeUInt32LE(zlib.crc32(raw), 10); meta.writeUInt32LE(body.length, 14); meta.writeUInt32LE(raw.length, 18);
    meta.writeUInt16LE(n.length, 22);
    const tail = Buffer.alloc(14); // comment, disk and attributes, all zero, then the local header offset
    tail.writeUInt32LE(at, 10);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), meta, n, body);
    dir.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), meta, tail, n);
    at += 30 + n.length + body.length;
  }
  const d = Buffer.concat(dir), end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(d.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, d, end]);
}
fs.writeFileSync('harbin-flights-2027.zip', zip(['index.html', 'harbin-flights-2027.html', 'reconciled-data.json', 'README.md']));
console.log(`Built index.html (${(html.length / 1024).toFixed(0)} KB) and harbin-flights-2027.zip`);
