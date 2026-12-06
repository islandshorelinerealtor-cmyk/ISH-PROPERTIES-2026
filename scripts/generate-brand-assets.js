const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

const root = path.join(__dirname, '..');
const publicDirectory = path.join(root, 'public');
const imagesDirectory = path.join(publicDirectory, 'images');
const outputDirectory = path.join(publicDirectory, 'og');
const brandAssets = require('../data/brand-assets.json');
const siteConfig = require('../data/site-config.json');
const themeColor = brandAssets.themeColor;
const warmWhite = '#fffdf8';
const logoPath = path.join(imagesDirectory, 'ish-properties-logo.svg');
const wordmarkPath = path.join(imagesDirectory, 'logo.png');

function getHouseMarkSvg() {
  const source = fs.readFileSync(logoPath, 'utf8');
  const paths = [...source.matchAll(/<path\b[^>]*\/>/g)]
    .map(match => match[0])
    .filter(markup => /fill="#(?:d99a00|fff)"/i.test(markup));
  if (paths.length !== 4) {
    throw new Error(`Expected four vector house-mark paths in ${logoPath}.`);
  }
  return paths.join('');
}

function markSvg(size, background) {
  const paths = getHouseMarkSvg();
  const backgroundShape = background
    ? `<rect width="${size}" height="${size}" fill="${background}"/>`
    : '';
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${backgroundShape}<svg x="${size * 0.1}" y="${size * 0.1}" width="${size * 0.8}" height="${size * 0.8}" viewBox="58 48 84 98" preserveAspectRatio="xMidYMid meet">${paths}</svg></svg>`
  );
}

function makeIco(pngLayers) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngLayers.length, 4);

  const directory = Buffer.alloc(pngLayers.length * 16);
  let offset = header.length + directory.length;
  pngLayers.forEach(({ size, png }, index) => {
    const entryOffset = index * 16;
    directory.writeUInt8(size === 256 ? 0 : size, entryOffset);
    directory.writeUInt8(size === 256 ? 0 : size, entryOffset + 1);
    directory.writeUInt8(0, entryOffset + 2);
    directory.writeUInt8(0, entryOffset + 3);
    directory.writeUInt16LE(1, entryOffset + 4);
    directory.writeUInt16LE(32, entryOffset + 6);
    directory.writeUInt32LE(png.length, entryOffset + 8);
    directory.writeUInt32LE(offset, entryOffset + 12);
    offset += png.length;
  });
  return Buffer.concat([header, directory, ...pngLayers.map(layer => layer.png)]);
}

async function writePng(filename, input, options = {}) {
  await sharp(input).png(options).toFile(path.join(publicDirectory, filename));
}

async function writeOpaquePng(filename, input) {
  await sharp(input)
    .flatten({ background: warmWhite })
    .removeAlpha()
    .png({ compressionLevel: 9 })
    .toFile(path.join(publicDirectory, filename));
}

async function buildShareImage() {
  const overlay = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="${warmWhite}"/><text x="600" y="520" text-anchor="middle" fill="#34312e" font-family="Arial, Helvetica, sans-serif" font-size="26" font-weight="600">Fastest Growing Real Estate Brand in Nigeria</text><rect y="616" width="1200" height="14" fill="${themeColor}"/></svg>`
  );
  const image = await sharp({
    create: {
      width: 1200,
      height: 630,
      channels: 3,
      background: warmWhite
    }
  })
    .composite([
      { input: overlay },
      {
        input: await sharp(wordmarkPath)
          .resize(760, 350, { fit: 'inside', withoutEnlargement: true })
          .png()
          .toBuffer(),
        left: 300,
        top: 125
      }
    ])
    .png({ compressionLevel: 9, palette: true, quality: 100, effort: 10 })
    .toBuffer();

  fs.mkdirSync(outputDirectory, { recursive: true });
  await sharp(image).toFile(path.join(outputDirectory, brandAssets.defaultShareImage));
}

async function main() {
  const iconSizes = [16, 32, 48];
  const faviconLayers = [];
  for (const size of iconSizes) {
    const svg = markSvg(size);
    const png = await sharp(svg).png().toBuffer();
    faviconLayers.push({ size, png });
    await writePng(`favicon-${size}x${size}.png`, png);
  }
  fs.writeFileSync(path.join(publicDirectory, 'favicon.ico'), makeIco(faviconLayers));

  const vectorMark = markSvg(512).toString('utf8');
  fs.writeFileSync(path.join(publicDirectory, 'favicon.svg'), vectorMark);

  await writeOpaquePng('apple-touch-icon.png', markSvg(180, '#ffffff'));
  await writeOpaquePng('icon-192.png', markSvg(192, '#ffffff'));
  await writeOpaquePng('icon-512.png', markSvg(512, '#ffffff'));
  await writeOpaquePng('icon-maskable-512.png', markSvg(512, warmWhite));
  await buildShareImage();

  fs.writeFileSync(path.join(publicDirectory, 'site.webmanifest'), `${JSON.stringify({
    name: siteConfig.brand.name,
    short_name: 'ISH',
    start_url: '/',
    display: 'browser',
    theme_color: themeColor,
    background_color: '#ffffff',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
    ]
  }, null, 2)}\n`);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
