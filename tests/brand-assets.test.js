const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

const root = path.resolve(__dirname, '..');
const publicDirectory = path.join(root, 'public');
const brandAssets = require('../data/brand-assets.json');

test('generated icon and share assets meet the published image requirements', async () => {
  const expectedPngs = [
    ['favicon-16x16.png', 16],
    ['favicon-32x32.png', 32],
    ['favicon-48x48.png', 48],
    ['apple-touch-icon.png', 180],
    ['icon-192.png', 192],
    ['icon-512.png', 512],
    ['icon-maskable-512.png', 512]
  ];

  for (const [filename, size] of expectedPngs) {
    const metadata = await sharp(path.join(publicDirectory, filename)).metadata();
    assert.equal(metadata.width, size, `${filename} width`);
    assert.equal(metadata.height, size, `${filename} height`);
  }

  const appleMetadata = await sharp(path.join(publicDirectory, 'apple-touch-icon.png')).metadata();
  assert.equal(appleMetadata.hasAlpha, false);
  const maskableMetadata = await sharp(path.join(publicDirectory, 'icon-maskable-512.png')).metadata();
  assert.equal(maskableMetadata.hasAlpha, false);

  const ico = fs.readFileSync(path.join(publicDirectory, 'favicon.ico'));
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  const layerCount = ico.readUInt16LE(4);
  const icoSizes = Array.from({ length: layerCount }, (_, index) => {
    const width = ico.readUInt8(6 + index * 16);
    return width || 256;
  });
  assert.deepEqual(icoSizes.sort((a, b) => a - b), [16, 32, 48]);

  const manifest = JSON.parse(fs.readFileSync(path.join(publicDirectory, 'site.webmanifest'), 'utf8'));
  assert.equal(manifest.name, 'Island Shoreline Ltd');
  assert.equal(manifest.short_name, 'ISH');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.display, 'browser');
  for (const icon of manifest.icons) {
    assert.equal(fs.existsSync(path.join(publicDirectory, icon.src.slice(1))), true, icon.src);
  }

  const shareImagePath = path.join(publicDirectory, 'og', brandAssets.defaultShareImage);
  const shareImage = await sharp(shareImagePath).metadata();
  assert.equal(shareImage.width, 1200);
  assert.equal(shareImage.height, 630);
  assert.ok(fs.statSync(shareImagePath).size < 300 * 1024);
  assert.equal(fs.existsSync(path.join(publicDirectory, 'favicon.svg')), true);
});
