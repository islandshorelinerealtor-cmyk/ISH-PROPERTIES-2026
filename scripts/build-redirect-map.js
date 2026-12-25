const fs = require('node:fs');
const path = require('node:path');

const BASE_URL = 'https://islandshoreline.org';
const OUTPUT = path.join(__dirname, '..', 'data', 'redirect-map.csv');
const projectRedirects = new Map(
  JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'project-pages.json'), 'utf8'))
    .flatMap(project => project.legacyPaths.map(legacyPath => [legacyPath, `/projects/${project.slug}/`]))
);

async function getText(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not read ${url}: HTTP ${response.status}`);
  return response.text();
}

function locations(xml) {
  return [...xml.matchAll(/<loc>(.*?)<\/loc>/gs)].map(match =>
    match[1].replace(/&amp;/g, '&').trim());
}

async function sitemapUrls() {
  const index = await getText(`${BASE_URL}/sitemap_index.xml`);
  const sitemapFiles = locations(index);
  const documents = await Promise.all(sitemapFiles.map(getText));
  const urls = new Set();
  for (const xml of documents) {
    for (const match of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
      const location = match[1].match(/<loc>(.*?)<\/loc>/s)?.[1];
      if (location) urls.add(location.replace(/&amp;/g, '&').trim());
    }
  }
  return [...urls];
}

function resolve(url) {
  const pathname = new URL(url).pathname;
  const projectDestination = projectRedirects.get(pathname);
  if (projectDestination) {
    return { destination: projectDestination, status: '301', notes: 'Moved to a verified project overview; current listing status is not asserted.' };
  }
  const fixed = new Map([
    ['/visa-d/', '/residency/france-visa-d/'],
    ['/talent-pssport-business-creation/', '/residency/france-talent-passport-business-creation/'],
    ['/bulgaria-residency/', '/residency/bulgaria/'],
    ['/panama-residency/', '/residency/panama/'],
    ['/malta-residency/', '/residency/malta/'],
    ['/latvia-residency/', '/residency/latvia/'],
    ['/greece-golden-visa-program/', '/residency/greece-golden-visa-program/'],
    ['/hungary-guest-investor-residence-permit/', '/residency/hungary-guest-investor-residence-permit/'],
    ['/cyprus-permanent-residency/', '/residency/cyprus-permanent-residency/'],
    ['/portugal-residency/', '/residency/portugal/'],
    ['/botswana-citizenship/', '/citizenship/botswana/'],
    ['/egypt-citizenship/', '/citizenship/egypt/'],
    ['/nauru-citizenship/', '/citizenship/nauru/'],
    ['/vanuatu-citizenship/', '/citizenship/vanuatu/'],
    ['/turkey-citizenship/', '/citizenship/turkey/'],
    ['/antigua-barbuada-citizenship/', '/citizenship/antigua-and-barbuda/'],
    ['/grenada-citizenship/', '/citizenship/grenada/'],
    ['/saint-kitts-nevis-citizenship/', '/citizenship/saint-kitts-and-nevis/'],
    ['/st-lucia-citizenship/', '/citizenship/st-lucia/'],
    ['/dominica-citizenship/', '/citizenship/dominica/'],
    ['/search-results/', '/grid-layout/'],
    ['/property/', '/grid-layout/'],
    ['/sign-up/', null],
    ['/log-in/', null],
    ['/reset-password/', null],
    ['/profile/', '/brochures/'],
    ['/sample-page/', null],
    ['/flooding-crisis-in-niger-state/', '/blog/nigeria-real-estate-weekly-flooding-crisis-in-niger-state/'],
    ['/nigerias-real-estate-marke/', '/blog/nigerias-real-estate-enters-new-phase/'],
    ['/porta-non-pulvinar-neque-laoreet-suspendisse/', '/blog/'],
    ['/massa-id-neque-aliquam-vestibulum-morbi/', '/blog/'],
    ['/tellus-molestie-nunc-non-blandit-massa/', '/blog/'],
    ['/elementum-curabitur-vitaenunc-sed-velit/', '/blog/'],
    ['/category/news/', '/blog/'],
    ['/category/real-estste/', '/blog/']
  ]);
  if (fixed.has(pathname)) {
    const destination = fixed.get(pathname);
    return destination
      ? { destination, status: destination === pathname ? 'same' : '301', notes: destination === pathname ? 'Canonical URL retained.' : 'Moved to the closest current page.' }
      : { destination: '', status: '410', notes: 'Legacy account/sample page intentionally removed; no public replacement.' };
  }
  if (/^\/property\/[^/]+\/$/.test(pathname)) {
    return { destination: '/grid-layout/', status: '301', notes: 'Legacy listing is absent from the published inventory; redirect to current property search.' };
  }
  if (/^\/location\/[^/]+\/$/.test(pathname)) {
    const term = pathname.split('/').filter(Boolean).pop();
    return { destination: `/grid-layout/?q=${encodeURIComponent(term.replace(/-/g, ' '))}`, status: '301', notes: 'Location archive redirects to the searchable listings page.' };
  }
  if (/^\/property-(?:state|city)\/[^/]+\/$/.test(pathname)) {
    const term = pathname.split('/').filter(Boolean).pop();
    return { destination: `/grid-layout/?q=${encodeURIComponent(term.replace(/-/g, ' '))}`, status: '301', notes: 'Property location archive redirects to the searchable listings page.' };
  }
  if (pathname === '/' || ['/about/', '/contact/', '/blog/', '/grid-layout/', '/list-layout/', '/map-view/'].includes(pathname)) {
    return { destination: pathname, status: 'same', notes: 'Canonical URL retained.' };
  }
  const oldType = pathname.match(/^\/property-type\/([^/]+)\/$/);
  if (oldType) return { destination: `/grid-layout/?type=${encodeURIComponent(oldType[1])}`, status: '301', notes: 'Legacy type archive redirects to the listings filter.' };
  const oldCategory = pathname.match(/^\/property-category\/([^/]+)\/$/);
  if (oldCategory) return { destination: `/grid-layout/?category=${encodeURIComponent(oldCategory[1])}`, status: '301', notes: 'Legacy category archive redirects to the listings filter.' };
  const oldLabel = pathname.match(/^\/es_label\/([^/]+)\/$/);
  if (oldLabel) return { destination: `/grid-layout/?labels=${encodeURIComponent(oldLabel[1])}`, status: '301', notes: 'Legacy label archive redirects to the listings filter.' };
  return { destination: pathname, status: 'same', notes: 'Canonical URL retained; verify content before launch.' };
}

function csvCell(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

function csvSource(line) {
  const match = line.match(/^"((?:[^"]|"")*)"/);
  return match ? match[1].replace(/""/g, '"') : '';
}

async function main() {
  const urls = await sitemapUrls();
  if (urls.length !== 99) throw new Error(`Expected 99 live sitemap URLs; found ${urls.length}. Review the source sitemap before generating the map.`);
  const generatedRows = urls.map(url => {
    const result = resolve(url);
    return [new URL(url).pathname, result.destination, result.status, result.notes];
  });
  const generatedSources = new Set(generatedRows.map(row => row[0]));
  const preservedRows = fs.readFileSync(OUTPUT, 'utf8')
    .split(/\r?\n/)
    .slice(1)
    .filter(line => line && !generatedSources.has(csvSource(line)));
  const rows = [
    ['source_url', 'destination_url', 'status', 'notes'],
    ...generatedRows
  ];
  const generatedCsv = rows.map(row => row.map(csvCell).join(','));
  fs.writeFileSync(OUTPUT, `${[...generatedCsv, ...preservedRows].join('\r\n')}\r\n`, 'utf8');
  const counts = rows.slice(1).reduce((result, row) => {
    result[row[2]] = (result[row[2]] || 0) + 1;
    return result;
  }, {});
  console.log(`Wrote ${urls.length} sitemap URLs and preserved ${preservedRows.length} manual redirect rows to ${OUTPUT}: ${JSON.stringify(counts)}`);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
