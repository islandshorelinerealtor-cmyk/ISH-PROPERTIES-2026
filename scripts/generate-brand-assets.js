const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

const root = path.join(__dirname, '..');
const imageDirectory = path.join(root, 'public', 'images');
const propertyImage = path.join(imageDirectory, 'resource', 'island-shoreline-property.webp');
const iconSvg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="#fffdf8"/><path d="M92 238 256 99l164 139v177H92z" fill="#d4a10a" stroke="#171717" stroke-width="22" stroke-linejoin="round"/><path d="M139 249 256 151l117 98v119H139z" fill="#fffdf8"/><path d="M191 279h130v107H191z" fill="#d4a10a" stroke="#171717" stroke-width="16"/><path d="M219 305h74v81h-74z" fill="#fffdf8"/></svg>`);
const socialOverlay = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="#142237" fill-opacity=".54"/><path d="M78 454h510" stroke="#d4a10a" stroke-width="5"/><text x="78" y="384" fill="#ffffff" font-family="Arial, Helvetica, sans-serif" font-size="54" font-weight="700">ISH PROPERTIES</text><text x="78" y="430" fill="#ffffff" font-family="Arial, Helvetica, sans-serif" font-size="25">Island Shoreline</text><text x="78" y="520" fill="#ffffff" font-family="Arial, Helvetica, sans-serif" font-size="20">Property sales · Investment advisory · Estate management</text></svg>`);

async function main() {
  for (const [filename, size] of [
    ['favicon.png', 32],
    ['favicon-180.png', 180],
    ['favicon-192.png', 192],
    ['favicon-512.png', 512]
  ]) {
    await sharp(iconSvg).resize(size, size).png().toFile(path.join(imageDirectory, filename));
  }
  await sharp(propertyImage)
    .resize(1200, 630, { fit: 'cover', position: 'centre' })
    .composite([{ input: socialOverlay }])
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toFile(path.join(imageDirectory, 'ish-properties-social.png'));
  fs.writeFileSync(path.join(root, 'public', 'site.webmanifest'), JSON.stringify({
    name: 'ISH Properties',
    short_name: 'ISH Properties',
    start_url: '/',
    display: 'standalone',
    background_color: '#fffdf8',
    theme_color: '#d4a10a',
    icons: [
      { src: '/images/favicon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/images/favicon-512.png', sizes: '512x512', type: 'image/png' }
    ]
  }, null, 2) + '\n');
  console.log('Generated favicon set, social preview image, and web manifest.');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
