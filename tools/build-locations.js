#!/usr/bin/env node
// Builds public/assets/data/tz-locations.json from the Tanzania location CSVs in location_files_code/.
// Run: node tools/build-locations.js
// The CSVs have the columns REGION, REGIONCODE/POSTCODE, DISTRICT, ..., WARD, WARDCODE/POSTCODE, STREET, PLACES.
// The result is one nested object: region -> district -> ward -> {code, streets, places}. The app loads it once
// when a person form opens, so the address dropdowns work offline and nothing is sent to an external service.
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'location_files_code');
const OUT = path.join(ROOT, 'public', 'assets', 'data', 'tz-locations.json');

// Small CSV reader: quoted fields, escaped quotes and commas inside quotes.
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

if (!fs.existsSync(SRC)) {
  console.error(`No ${path.relative(ROOT, SRC)} folder found. Put the location CSVs there first.`);
  process.exit(1);
}

const data = {};
for (const file of fs.readdirSync(SRC).filter(f => f.endsWith('.csv'))) {
  const rows = parseCsv(fs.readFileSync(path.join(SRC, file), 'utf8').replace(/^\uFEFF/, ''));
  for (const cells of rows.slice(1)) {
    if (!cells.length || !cells[0]) continue;
    const [region, , district, , ward, code, street, place] = cells.map(v => String(v || '').trim());
    if (!region || !district || !ward || !street) continue;
    const districts = data[region] || (data[region] = {});
    const wards = districts[district] || (districts[district] = {});
    const w = wards[ward] || (wards[ward] = { code: '', streets: [], places: [] });
    if (code && !w.code) w.code = code;
    if (!w.streets.includes(street)) w.streets.push(street);
    if (place && !w.places.includes(place)) w.places.push(place);
  }
}

// Sort everything so the file is stable and the dropdowns are alphabetical.
const sorted = {};
for (const region of Object.keys(data).sort()) {
  sorted[region] = {};
  for (const district of Object.keys(data[region]).sort()) {
    sorted[region][district] = {};
    for (const ward of Object.keys(data[region][district]).sort()) {
      const w = data[region][district][ward];
      sorted[region][district][ward] = { code: w.code, streets: w.streets.sort(), places: w.places.sort() };
    }
  }
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(sorted));
console.log(`Wrote ${path.relative(ROOT, OUT)} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB, ${Object.keys(sorted).length} regions)`);
