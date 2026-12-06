if (process.env.STATIC_SITE_BUILD !== '1') require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const db = require('../server/db');
const { cleanHtml, slugify } = require('../server/security');

const root = path.resolve(__dirname, '..');
const listings = JSON.parse(fs.readFileSync(path.join(root, 'listings.json'), 'utf8'));
const posts = JSON.parse(fs.readFileSync(path.join(root, 'posts.json'), 'utf8'));
const siteConfig = JSON.parse(fs.readFileSync(path.join(root, 'data', 'site-config.json'), 'utf8'));

function importContent(kind, records, map) {
  const count = db.prepare('SELECT COUNT(*) AS count FROM content WHERE kind=?').get(kind).count;
  if (count) {
    console.log(`Skipping ${kind}: ${count} existing records found.`);
    return;
  }
  const insert = db.prepare('INSERT INTO content (kind, slug, status, payload) VALUES (?, ?, ?, ?)');
  const transaction = db.transaction(items => {
    for (const record of items) {
      const { slug, status, payload } = map(record);
      insert.run(kind, slug, status, JSON.stringify(payload));
    }
  });
  transaction(records);
  console.log(`Imported ${records.length} ${kind} records.`);
}

function saveDefaultSection(name, payload) {
  db.prepare('INSERT OR IGNORE INTO site_sections (name, payload) VALUES (?, ?)').run(name, JSON.stringify(payload));
}

async function main() {
  importContent('listing', listings, item => {
    const slug = slugify(item.id || item.title);
    const callForPrice = /^call for price$/i.test(item.price);
    const amount = callForPrice ? null : Number(String(item.price).replace(/[^\d]/g, '')) || null;
    return {
      slug, status: 'Published',
      payload: {
        ...item, slug, purpose: item.status === 'Investment' ? 'Investment' : 'For sale',
        saleStatus: 'Available', priceAmount: amount, currency: 'NGN', callForPrice,
        city: 'Lagos', area: item.location, address: item.location,
        featured: item.id !== 'damac-riverside', images: [], description: ''
      }
    };
  });
  importContent('post', posts, item => {
    const slug = slugify(item.slug || item.title);
    return {
      slug, status: 'Published',
      payload: {
        ...item, author: siteConfig.brand.name, slug, body: cleanHtml(`<p>${item.body}</p>`), publishAt: null,
        featuredImage: '', tags: [], seoTitle: item.title, seoDescription: item.excerpt
      }
    };
  });

  saveDefaultSection('settings', {
    companyName: siteConfig.brand.name,
    brandName: siteConfig.brand.name,
    tagline: 'Fastest Growing Real Estate Brand in Nigeria',
    address: '97 Adeola Odeku St, Eti-Osa, Lagos 106104, Lagos',
    phone: '0909 171 7821',
    mobile: '0909 171 7821',
    workingHours: '',
    email: '',
    socialLinks: { facebook: '', instagram: '', linkedin: '', youtube: '' },
    logo: '/images/logo.png',
    favicon: '/images/favicon.png',
    brochure: '',
    mapEmbed: 'https://maps.google.com/maps?width=100%25&height=600&hl=en&q=97%20Adeola%20Odeku%20St,%20Eti-Osa,%20Lagos%20106104,%20Lagos&t=&z=14&ie=UTF8&iwloc=B&output=embed',
    footerText: siteConfig.brand.legalName,
    copyright: `© Copyright 2026 by ${siteConfig.brand.legalName}`,
    propertyTypes: ['Detached Duplex', 'Terrace Duplexes', 'Fully detached house', 'Property'],
    amenities: []
  });
  saveDefaultSection('home', {
    hero: {
      rotatingWords: ['Property', 'Investments', 'Citizenship'],
      fixedLine: 'Think Island Shoreline',
      subtext: '',
      buttonLabel: 'Explore Properties',
      buttonLink: '/page-projects.html',
      backgroundImage: ''
    },
    whyWorkWithUs: [],
    counters: [],
    banner: { heading: '', body: '', backgroundImage: '', buttonLabel: '', buttonLink: '' },
    clients: []
  });
  saveDefaultSection('about', { hero: { title: '', text: '', image: '' }, paragraphs: [], vision: '', values: [], counters: [], services: [] });
  saveDefaultSection('seo', { pages: {}, redirects: [] });
  saveDefaultSection('reviews', { enabled: true, minimumRating: 1, googlePlaceId: '' });
}

main().then(() => {
  db.close();
}).catch(error => {
  console.error(error.message);
  db.close();
  process.exitCode = 1;
});
