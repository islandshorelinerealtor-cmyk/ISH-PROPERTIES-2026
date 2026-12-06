require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const db = require('../server/db');

const root = path.resolve(__dirname, '..');
const brand = JSON.parse(fs.readFileSync(path.join(root, 'data', 'site-config.json'), 'utf8')).brand;
const legacyNames = [
  'ISH Properties',
  'Island Shoreline Property Ltd',
  'Islandshoreline Properties Ltd',
  'Island Shoreline Properties'
];
const count = db.prepare(`
  SELECT COUNT(*) AS count
  FROM content
  WHERE kind = 'post'
    AND json_extract(payload, '$.author') IN (${legacyNames.map(() => '?').join(', ')})
`).get(...legacyNames).count;

if (process.argv.includes('--apply')) {
  const update = db.prepare(`
    UPDATE content
    SET payload = json_set(payload, '$.author', ?)
    WHERE kind = 'post'
      AND json_extract(payload, '$.author') IN (${legacyNames.map(() => '?').join(', ')})
  `);
  const result = update.run(brand.name, ...legacyNames);
  console.log(`Updated ${result.changes} stored blog authors.`);
} else {
  console.log(`Dry run: ${count} stored blog authors would be updated. Pass --apply to write changes.`);
}

db.close();
