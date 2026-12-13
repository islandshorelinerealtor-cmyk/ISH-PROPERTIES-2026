const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const propertyScript = fs.readFileSync(path.join(root, 'public', 'js', 'property-page.js'), 'utf8');
const galleryCss = fs.readFileSync(path.join(root, 'public', 'css', 'listings.css'), 'utf8');

async function renderListing(imageCount) {
  const images = Array.from({ length: imageCount }, (_value, index) =>
    `https://images.example/property-${index + 1}.jpg`);
  const dom = new JSDOM(`<!doctype html><html><body>
    <div class="page-title"><div class="title"></div></div>
    <ul class="page-breadcrumb"><li>Home</li><li></li></ul>
    <div id="ish-property-loading"></div>
    <div id="ish-property-not-found" hidden></div>
    <main id="ish-property-content" hidden>
      <div id="ish-property-gallery" class="ish-property-gallery"></div>
      <h1 id="ish-property-title"></h1><p id="ish-property-price"></p>
      <ul id="ish-property-facts"></ul><div id="ish-property-taxonomy"></div>
      <p id="ish-property-address"></p><div id="ish-property-description"></div>
      <ul id="ish-property-amenities"></ul><ul id="ish-property-features"></ul>
      <div id="ish-property-map"></div><a id="ish-property-directions"></a>
      <form id="ish-property-enquiry"><textarea name="message"></textarea></form>
    </main>
  </body></html>`, {
    runScripts: 'outside-only',
    url: 'https://islandshoreline.org/property/test-property/'
  });
  const { window } = dom;
  window.ListingsData = {
    getListingBySlug: async () => ({ slug: 'test-property', title: 'Test Property', images })
  };
  window.ISH_SITE_CONFIG = { business: { whatsappBase: 'https://wa.me/123' } };
  window.HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  window.HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
    this.dispatchEvent(new window.Event('close'));
  };
  window.eval(propertyScript);
  await new Promise(resolve => setTimeout(resolve, 0));
  return { dom, images };
}

test('property gallery uses every supported layout count and only shows the all-photos button above five', async () => {
  for (const count of [1, 2, 3, 4, 5, 10, 20]) {
    const { dom } = await renderListing(count);
    const gallery = dom.window.document.getElementById('ish-property-gallery');
    const photos = gallery.querySelectorAll('.ish-property-photo');
    assert.equal(Number(gallery.dataset.photoCount), count);
    assert.equal(Number(gallery.dataset.count), Math.min(count, 5));
    assert.equal(photos.length, Math.min(count, 5));
    assert.equal(
      dom.window.document.querySelector('[data-property-view-all]')?.textContent || '',
      count > 5 ? `View all ${count} photos` : ''
    );
    assert.ok([...photos].every(photo => photo.querySelector('img')?.alt));
    dom.window.close();
  }
});

test('property photos show a placeholder on failure and the viewer supports touch and keyboard', async () => {
  const { dom, images } = await renderListing(10);
  const { document, KeyboardEvent, Event } = dom.window;
  const gallery = document.getElementById('ish-property-gallery');
  const failedPhoto = gallery.querySelector('.ish-property-photo');
  failedPhoto.querySelector('img').dispatchEvent(new Event('error'));
  assert.ok(failedPhoto.classList.contains('is-image-failed'));

  const viewAll = document.querySelector('[data-property-view-all]');
  const dialog = document.querySelector('.ish-property-lightbox');
  const viewerImage = dialog.querySelector('[data-gallery-image]');
  viewAll.click();
  assert.equal(dialog.open, true);
  assert.equal(viewerImage.src, images[5]);
  assert.equal(dialog.querySelector('.ish-property-lightbox__counter').textContent, 'Photo 6 of 10');

  dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  assert.equal(viewerImage.src, images[6]);
  dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  assert.equal(viewerImage.src, images[5]);

  const dispatchTouch = (type, clientX) => {
    const event = new Event(type, { bubbles: true });
    Object.defineProperty(event, 'changedTouches', { value: [{ clientX }] });
    dialog.dispatchEvent(event);
  };
  dispatchTouch('touchstart', 120);
  dispatchTouch('touchend', 40);
  assert.equal(viewerImage.src, images[6]);

  dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(dialog.open, false);
  assert.equal(document.activeElement, viewAll);
  dom.window.close();
});

test('property gallery keeps the mobile swipe strip and reserves image space', () => {
  assert.match(galleryCss, /\.ish-property-photo\s*\{[^}]*aspect-ratio:\s*4\s*\/\s*3/s);
  assert.match(galleryCss, /@media \(max-width: 575\.98px\)[\s\S]*?\.ish-property-gallery\s*\{[^}]*display:\s*flex;[^}]*overflow-x:\s*auto;[^}]*scroll-snap-type:\s*x mandatory;/);
  assert.match(galleryCss, /@media \(max-width: 575\.98px\)[\s\S]*?\.ish-property-photo\s*\{[^}]*flex:\s*0 0 88%;[^}]*height:\s*250px;/);
  for (const count of [1, 2, 3, 4, 5]) {
    assert.match(galleryCss, new RegExp(`\\.ish-property-gallery\\[data-count="${count}"\\]\\s*\\{[^}]*aspect-ratio:`, 's'));
  }
  assert.match(galleryCss, /\.ish-property-gallery\[data-count="5"\]\s*\{[^}]*aspect-ratio:\s*8\s*\/\s*3/s);
});
