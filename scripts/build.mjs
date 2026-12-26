// Builds the single-file site from src/ + reconciled-data.json, then the deployable zip.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
process.chdir(new URL('..', import.meta.url).pathname);
const read = f => fs.readFileSync(f, 'utf8');
const data = JSON.stringify(JSON.parse(read('reconciled-data.json'))).replace(/</g, '\\u003c');
const html = read('src/page.html').replace('/*DATA*/', () => data).replace('/*ENGINE*/', () => read('src/engine.js'));
for (const f of ['index.html', 'harbin-flights-2027.html']) fs.writeFileSync(f, html);
const zip = 'harbin-flights-2027.zip';
fs.rmSync(zip, { force: true });
execFileSync('zip', ['-qX', zip, 'index.html', 'harbin-flights-2027.html', 'reconciled-data.json', 'README.md']);
console.log(`Built index.html (${(html.length / 1024).toFixed(0)} KB) and ${zip}`);
