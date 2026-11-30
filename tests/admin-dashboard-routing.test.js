const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('Listings and Brochures open their own upload forms through the dashboard router', () => {
  const dashboard = read('admin/supabase-dashboard.js');
  const brochures = read('admin/brochures-admin.js');

  assert.match(dashboard, /data-action="listing-new">Add listing/);
  assert.match(dashboard, /navigateTo\('listing-create', token => openEditor\(null, token\)\)/);
  assert.match(dashboard, /<form id="listing-editor-form"/);
  assert.match(brochures, /data-action="brochure-new">Upload brochures/);
  assert.match(brochures, /state\.router\.navigate\('brochure-create', nextToken => renderEditor\(null, nextToken\)\)/);
  assert.match(brochures, /<form id="brochure-editor-form"/);
  assert.match(brochures, /Unique URL slug/);
  assert.match(brochures, /name="pdf" type="file"/);
  assert.match(brochures, /data-action="open-upload">Batch upload/);
  assert.match(dashboard, /activeView === 'dashboard' && button\.dataset\.action === 'open-listings'/);
  assert.notEqual(
    dashboard.match(/<form id="([^"]+)"/)?.[1],
    brochures.match(/<form id="([^"]+)"/)?.[1],
    'listing and brochure editor forms must keep distinct IDs'
  );
});

test('rapid view switches invalidate pending brochure renders and unmount their listeners', () => {
  const dashboard = read('admin/supabase-dashboard.js');
  const brochures = read('admin/brochures-admin.js');
  const open = brochures.match(/async function open\([\s\S]*?\n  \}/)?.[0] || '';

  assert.match(dashboard, /let viewGeneration = 0/);
  assert.match(dashboard, /const token = \+\+viewGeneration/);
  assert.match(dashboard, /window\.BrochuresAdmin\?\.unmount\(\)/);
  assert.match(brochures, /state\.mountController\?\.abort\(\)/);
  assert.match(brochures, /view\.addEventListener\('click',[\s\S]*?\{ signal \}\)/);
  assert.match(open, /await verifyAdmin\(\);\s*if \(!isCurrentView\(token\)\) return;/);
  assert.match(open, /await Promise\.all\(\[loadBrochures\(token\), loadListings\(token\)\]\);\s*if \(!isCurrentView\(token\)\) return;\s*renderList\(token\)/);
});
