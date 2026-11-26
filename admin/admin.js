const view = document.getElementById('view');
const notice = document.getElementById('notice');
const title = document.getElementById('view-title');
const nav = document.getElementById('navigation');
const dialog = document.getElementById('confirm-dialog');
let csrfToken = '';
let activeView = 'dashboard';
let draftTimer;
let dirty = false;
let draftState = null;
let currentRecord = null;
let editorActions = null;
let editorState = null;

const viewNames = {
  dashboard: 'Overview', home: 'Home page', about: 'About page', settings: 'Site settings',
  listing: 'Listings', post: 'Blog posts', 'country-citizenship': 'Citizenship',
  'country-residency': 'Residency', media: 'Media library', reviews: 'Google reviews',
  enquiries: 'Enquiries', seo: 'SEO & redirects', users: 'Admin access', audit: 'Activity log'
};
const labels = {
  companyName: 'Company name', brandName: 'Brand name', tagline: 'Tagline', address: 'Office address',
  phone: 'Phone', mobile: 'Mobile number', workingHours: 'Working hours', email: 'Email',
  socialLinks: 'Social links', facebook: 'Facebook', instagram: 'Instagram', linkedin: 'LinkedIn',
  youtube: 'YouTube', logo: 'Logo image', favicon: 'Favicon', brochure: 'Brochure PDF',
  mapEmbed: 'Google Map embed', footerText: 'Footer text', copyright: 'Copyright line',
  propertyTypes: 'Property types', amenities: 'Amenities', rotatingWords: 'Rotating hero words',
  fixedLine: 'Fixed hero line', subtext: 'Supporting text', buttonLabel: 'Button label',
  buttonLink: 'Button link', backgroundImage: 'Background image', whyWorkWithUs: 'Why work with us cards',
  counters: 'Counters', banner: 'Banner', clients: 'Client logos', hero: 'Hero section',
  values: 'Values', paragraphs: 'About paragraphs', vision: 'Vision', services: 'Services',
  successStoryCounters: 'Success story counters', featured: 'Featured on home page',
  callForPrice: 'Call for price', purpose: 'Purpose', priceAmount: 'Price in Naira',
  currency: 'Currency', type: 'Property type', location: 'Location', city: 'City / area',
  area: 'Area', address: 'Street address', beds: 'Bedrooms', baths: 'Bathrooms',
  size: 'Property size', lotSize: 'Lot size', floors: 'Floors', yearBuilt: 'Year built',
  description: 'Description', coordinates: 'Map coordinates', videoUrl: 'Video URL',
  floorPlan: 'Floor plan PDF', images: 'Property images', coverImage: 'Cover image',
  altText: 'Image description', title: 'Title', slug: 'Web address', excerpt: 'Short introduction',
  body: 'Article content', category: 'Category', tags: 'Tags', author: 'Author',
  publishAt: 'Publish date and time', seoTitle: 'Search title', seoDescription: 'Search description',
  status: 'Status', name: 'Name', summary: 'Summary', content: 'Page content',
  publish: 'Show on website', icon: 'Icon name', text: 'Text', number: 'Number',
  prefix: 'Prefix', suffix: 'Suffix', show: 'Show this item', heading: 'Heading',
  enabled: 'Show reviews section', minimumRating: 'Minimum star rating', googlePlaceId: 'Google Place ID'
};
function newArrayItem(key, path) {
  const templates = {
    whyWorkWithUs: { icon: '', title: '', description: '' },
    counters: { label: '', number: 0, prefix: '', suffix: '', show: true },
    clients: { name: '', image: '' },
    values: { title: '', text: '' },
    services: { title: '', text: '', backgroundImage: '', link: '' },
    successStoryCounters: { label: '', number: 0, prefix: '', suffix: '', show: true },
    images: { url: '', altText: '' },
    amenities: '',
    tags: '',
    paragraphs: ''
  };
  if (templates[key] !== undefined) return structuredClone(templates[key]);
  if (path.endsWith('.hero.rotatingWords')) return 'Property';
  return '';
}
function makeSlug(value) {
  return String(value || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 100);
}
const listingTypes = [
  'Apartment', 'Detached Duplex', 'Duplex', 'Fully detached house', 'House', 'Maisonette',
  'Penthouse', 'Property', 'Residence', 'Resort', 'Semi-Detached Duplex with BQ',
  'Terrace Duplexes', 'Tower'
];
function listingValue(record = {}) {
  const images = Array.isArray(record.images) ? record.images : [];
  const imageUrls = images.map(image => typeof image === 'string' ? image : image?.url || image?.src || '').filter(Boolean);
  const cover = record.coverImage ? [record.coverImage] : [];
  const labels = Array.isArray(record.labels) ? record.labels.slice() : [];
  if (record.featured && !labels.includes('Featured')) labels.push('Featured');
  if (record.justListed && !labels.includes('Just listed')) labels.push('Just listed');
  let lat = record.lat ?? record.coordinates?.lat ?? null;
  let lng = record.lng ?? record.coordinates?.lng ?? null;
  if ((lat == null || lng == null) && typeof record.coordinates === 'string') {
    const coordinates = record.coordinates.match(/-?\d+(?:\.\d+)?/g) || [];
    lat = lat ?? coordinates[0] ?? null;
    lng = lng ?? coordinates[1] ?? null;
  }
  return {
    title: record.title || '', slug: record.slug || '', excerpt: record.excerpt || '',
    description: record.description || '', price: record.price ?? record.priceAmount ?? null,
    beds: record.beds ?? null, baths: record.baths ?? null,
    halfBaths: record.halfBaths ?? record.half_baths ?? null,
    area: record.area ?? record.areaSqFt ?? record.squareFeet ?? record.size ?? null,
    lotSize: record.lotSize ?? record.lot_size ?? null, floors: record.floors ?? null,
    type: record.type || '', category: record.category || record.purpose || 'For sale',
    labels, amenities: Array.isArray(record.amenities) ? record.amenities.slice() : [],
    features: Array.isArray(record.features) ? record.features.slice() : [],
    images: [...new Set([...cover, ...imageUrls])].slice(0, 5),
    address: record.address || [record.area, record.city].filter(Boolean).join(', '),
    lat, lng, status: record.status === 'Sold' ? 'Published' : (record.status || 'Draft')
  };
}
function listingImage(record) {
  const image = listingValue(record).images[0];
  return image || '';
}
function splitTags(value) {
  return [...new Set(String(value || '').split(',').map(item => item.trim()).filter(Boolean))];
}

function escapeHtml(text) {
  return String(text ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}
function notify(message, type = 'success') {
  notice.textContent = message;
  notice.className = `notice show ${type}`;
  if (type === 'success') window.setTimeout(() => { notice.className = 'notice'; }, 4500);
}
async function api(url, options = {}) {
  const method = options.method || 'GET';
  const headers = { ...(options.headers || {}) };
  if (options.body && !(options.body instanceof FormData)) headers['Content-Type'] = 'application/json';
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) headers['X-CSRF-Token'] = csrfToken;
  const apiUrl = url.replace(/^\/api\/admin(?=\/|$)/, '/admin-api');
  const response = await fetch(apiUrl, { ...options, method, headers, credentials: 'same-origin', cache: 'no-store' });
  const isJson = response.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await response.json() : await response.text();
  if (!response.ok) {
    if (response.status === 401) location.href = '/admin-api/login.html?expired=1';
    if (response.status === 403 && data.code === 'PASSWORD_CHANGE_REQUIRED') showPasswordChange();
    throw new Error(data.error || data.message || 'Please try again.');
  }
  return data;
}
function setDirty() {
  dirty = true;
  const label = document.getElementById('save-state');
  if (label) label.textContent = 'Saving draft…';
  clearTimeout(draftTimer);
  draftTimer = setTimeout(saveDraft, 900);
}
async function saveDraft() {
  if (!dirty || !draftState) return;
  try {
    if (draftState.type === 'section') {
      await api(`/api/admin/sections/${draftState.name}/draft`, { method: 'PUT', body: JSON.stringify(draftState.value) });
    } else if (draftState.type === 'content' && currentRecord?.id) {
      await api(`/api/admin/content/${draftState.kind}/${currentRecord.id}/draft`, { method: 'PUT', body: JSON.stringify(draftState.value) });
    } else {
      const storageKey = `ish-new-${draftState.kind}`;
      localStorage.setItem(storageKey, JSON.stringify(draftState.value));
    }
    const label = document.getElementById('save-state');
    if (label) label.textContent = 'Draft saved automatically';
  } catch (error) {
    const label = document.getElementById('save-state');
    if (label) label.textContent = 'Draft could not be saved';
    notify(error.message, 'error');
  }
}
window.addEventListener('beforeunload', event => {
  if (!dirty) return;
  event.preventDefault();
  event.returnValue = '';
});

function dialogConfirm(message) {
  document.getElementById('confirm-message').textContent = message;
  dialog.showModal();
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
  });
}
function setPath(object, path, value) {
  const parts = path.split('.');
  let node = object;
  for (const part of parts.slice(0, -1)) node = node[part];
  node[parts[parts.length - 1]] = value;
}
function showValueEditor(parent, value, path, key, depth = 0) {
  if (Array.isArray(value)) {
    const arrayWrap = document.createElement('div');
    arrayWrap.className = `field wide array-editor depth-${depth}`;
    const header = document.createElement('div');
    header.className = 'panel-header';
    header.innerHTML = `<strong>${escapeHtml(labels[key] || key)}</strong>`;
    arrayWrap.append(header);
    value.forEach((item, index) => {
      const card = document.createElement('div');
      card.className = 'array-card';
      const controls = document.createElement('div');
      controls.className = 'button-row';
      controls.innerHTML = `<strong>${escapeHtml(labels[key] || key)} ${index + 1}</strong><span>
        <button type="button" class="button button-outline" data-move="up">Move up</button>
        <button type="button" class="button button-outline" data-move="down">Move down</button>
        <button type="button" class="button button-danger" data-remove>Remove</button></span>`;
      controls.querySelector('[data-move=up]').disabled = index === 0;
      controls.querySelector('[data-move=down]').disabled = index === value.length - 1;
      controls.querySelector('[data-move=up]').addEventListener('click', () => {
        [value[index - 1], value[index]] = [value[index], value[index - 1]];
        renderForm();
      });
      controls.querySelector('[data-move=down]').addEventListener('click', () => {
        [value[index + 1], value[index]] = [value[index], value[index + 1]];
        renderForm();
      });
      controls.querySelector('[data-remove]').addEventListener('click', async () => {
        if (await dialogConfirm('Remove this item from the website?')) {
          value.splice(index, 1);
          setDirty();
          renderForm();
        }
      });
      card.append(controls);
      if (item && typeof item === 'object') {
        for (const [childKey, childValue] of Object.entries(item)) showValueEditor(card, childValue, `${path}.${index}.${childKey}`, childKey, depth + 1);
      } else {
        appendScalar(card, item, `${path}.${index}`, key, value);
      }
      arrayWrap.append(card);
    });
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'button button-outline';
    add.textContent = `Add ${labels[key] || key}`;
    add.addEventListener('click', () => {
      value.push(value.length && typeof value[0] === 'object' && value[0] !== null
        ? structuredClone(value[0])
        : newArrayItem(key, path));
      setDirty();
      renderForm();
    });
    arrayWrap.append(add);
    parent.append(arrayWrap);
    return;
  }
  if (value && typeof value === 'object') {
    const group = document.createElement('fieldset');
    group.className = 'field wide panel';
    const legend = document.createElement('legend');
    legend.textContent = labels[key] || key;
    group.append(legend);
    const grid = document.createElement('div');
    grid.className = 'form-grid';
    for (const [childKey, childValue] of Object.entries(value)) showValueEditor(grid, childValue, `${path}.${childKey}`, childKey, depth + 1);
    group.append(grid);
    parent.append(group);
    return;
  }
  appendScalar(parent, value, path, key);
}
function appendScalar(parent, value, path, key) {
  const wrapper = document.createElement('div');
  wrapper.className = `field ${String(value ?? '').length > 120 || /body|description|paragraph|content|text/i.test(key) ? 'wide' : ''}`;
  const label = document.createElement('label');
  label.textContent = labels[key] || key.replace(/([A-Z])/g, ' $1').replace(/^./, char => char.toUpperCase());
  const options = key === 'status' ? ['Draft', 'Published', 'Scheduled', 'Sold'] : null;
  let input;
  if (typeof value === 'boolean') {
    input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = value;
  } else if (options) {
    input = document.createElement('select');
    for (const option of options) {
      const choice = document.createElement('option');
      choice.value = option;
      choice.textContent = option;
      input.append(choice);
    }
    if (value) input.value = value;
  } else if (typeof value === 'number') {
    input = document.createElement('input');
    input.type = 'number';
    input.value = value;
  } else if (String(value ?? '').length > 120 || /body|description|paragraph|content|text/i.test(key)) {
    input = document.createElement('textarea');
    input.value = value ?? '';
    input.rows = 6;
  } else {
    input = document.createElement('input');
    input.type = key.toLowerCase().includes('email') ? 'email' : 'text';
    input.value = value ?? '';
  }
  input.addEventListener('input', () => {
    const next = input.type === 'checkbox' ? input.checked : (typeof value === 'number' ? Number(input.value) : input.value);
    setPath(draftState.value, path, next);
    if (key === 'title' && !path.includes('.') && !draftState.value.slug) {
      draftState.value.slug = makeSlug(input.value);
      const slugInput = view.querySelector('[data-path="slug"]');
      if (slugInput) slugInput.value = draftState.value.slug;
    }
    setDirty();
  });
  input.addEventListener('change', () => {
    if (key === 'status') setPath(draftState.value, path, input.value);
    setDirty();
  });
  label.append(input);
  const imageField = ['logo', 'favicon', 'backgroundImage', 'coverImage', 'featuredImage', 'image'].includes(key) || (key === 'url' && path.includes('images'));
  const documentField = ['brochure', 'floorPlan'].includes(key);
  if (imageField || documentField) {
    const hint = document.createElement('small');
    hint.textContent = 'Choose a file in Media library and paste its /uploads/ link here.';
    label.append(hint);
    const picker = document.createElement('button');
    picker.type = 'button';
    picker.className = 'button button-outline';
    picker.textContent = 'Choose from media';
    picker.addEventListener('click', async () => {
      try {
        const files = await api('/api/admin/media');
        const choices = files.filter(file => documentField ? file.mimeType === 'application/pdf' : file.mimeType.startsWith('image/'));
        if (!choices.length) return notify('Upload a suitable file in Media library first.', 'error');
        const select = document.createElement('select');
        select.setAttribute('aria-label', 'Choose a file from your library');
        choices.forEach(file => {
          const option = document.createElement('option');
          option.value = `/uploads/${encodeURIComponent(file.filename)}`;
          option.textContent = file.originalName;
          select.append(option);
        });
        const use = document.createElement('button');
        use.type = 'button';
        use.className = 'button button-primary';
        use.textContent = 'Use selected file';
        const chooser = document.createElement('div');
        chooser.className = 'button-row';
        chooser.append(select, use);
        wrapper.append(chooser);
        use.addEventListener('click', () => {
          input.value = select.value;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          chooser.remove();
        });
      } catch (error) { notify(error.message, 'error'); }
    });
    wrapper.append(picker);
  }
  input.dataset.path = path;
  wrapper.append(label);
  parent.append(wrapper);
}
function setEditor(value, state, actions) {
  currentRecord = actions.record || null;
  draftState = { ...state, value: structuredClone(value) };
  editorActions = actions;
  editorState = state;
  dirty = false;
  renderForm();
}
function renderListingForm() {
  const value = draftState.value;
  const knownTypes = [...new Set([...listingTypes, ...(value.type ? [value.type] : [])])].sort((a, b) => a.localeCompare(b));
  const hasCustomType = value.type && !knownTypes.includes(value.type);
  const form = document.createElement('form');
  form.className = 'listing-editor';
  form.innerHTML = `<div class="panel-header"><p id="save-state" class="muted">Changes save automatically as a draft.</p>
    <div class="button-row"><button type="submit" class="button button-primary" data-save-listing>Save listing</button></div></div>
    <div class="panel"><div class="form-grid">
      <label>Title *<input name="title" data-listing-field="title" required maxlength="200" value="${escapeHtml(value.title)}"><small class="field-error" data-error="title"></small></label>
      <label>Slug *<input name="slug" data-listing-field="slug" required maxlength="100" value="${escapeHtml(value.slug)}"><small class="field-error" data-error="slug"></small></label>
      <label class="wide">Excerpt<textarea name="excerpt" data-listing-field="excerpt" rows="2" maxlength="400">${escapeHtml(value.excerpt)}</textarea></label>
      <label class="wide">Description<textarea name="description" data-listing-field="description" rows="6" placeholder="Plain paragraphs and line breaks only">${escapeHtml(String(value.description || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p\s*>/gi, '\n\n').replace(/<[^>]*>/g, ''))}</textarea></label>
      <label>Price (₦)<input name="price" data-listing-field="price" type="number" min="0" step="1" value="${value.price == null ? '' : escapeHtml(value.price)}" placeholder="Leave empty for Call for price"></label>
      <label>Bedrooms<input name="beds" data-listing-field="beds" type="number" min="0" step="1" value="${value.beds ?? ''}"></label>
      <label>Bathrooms<input name="baths" data-listing-field="baths" type="number" min="0" step="1" value="${value.baths ?? ''}"></label>
      <label>Half baths<input name="halfBaths" data-listing-field="halfBaths" type="number" min="0" step="1" value="${value.halfBaths ?? ''}"></label>
      <label>Area (sq ft)<input name="area" data-listing-field="area" type="number" min="0" step="any" value="${value.area ?? ''}"></label>
      <label>Lot size<input name="lotSize" data-listing-field="lotSize" type="number" min="0" step="any" value="${value.lotSize ?? ''}"></label>
      <label>Floors<input name="floors" data-listing-field="floors" type="number" min="0" step="1" value="${value.floors ?? ''}"></label>
      <label>Type<select name="type-select" data-listing-type>${knownTypes.map(type => `<option value="${escapeHtml(type)}"${value.type === type ? ' selected' : ''}>${escapeHtml(type)}</option>`).join('')}<option value="__add_new__">Add new type...</option></select></label>
      <label data-new-type-wrap hidden>New type<input data-new-type maxlength="120" value="${hasCustomType ? escapeHtml(value.type) : ''}"></label>
      <label>Category *<select name="category" data-listing-field="category" required><option value="">Choose category</option><option value="For sale"${value.category === 'For sale' ? ' selected' : ''}>For sale</option><option value="Investment"${value.category === 'Investment' ? ' selected' : ''}>Investment</option></select><small class="field-error" data-error="category"></small></label>
      <fieldset class="field"><legend>Labels</legend><label class="inline-check"><input type="checkbox" data-label="Featured"${value.labels.includes('Featured') ? ' checked' : ''}>Featured</label><label class="inline-check"><input type="checkbox" data-label="Just listed"${value.labels.includes('Just listed') ? ' checked' : ''}>Just listed</label></fieldset>
      <label class="wide">Amenities<div class="listing-tags" data-tags="amenities"></div><input data-tag-input="amenities" placeholder="Type an amenity and press Enter"></label>
      <label class="wide">Features<div class="listing-tags" data-tags="features"></div><input data-tag-input="features" placeholder="Type a feature and press Enter"></label>
      <label class="wide">Address<input name="address" data-listing-field="address" maxlength="300" value="${escapeHtml(value.address)}"></label>
      <label>Latitude<input name="lat" data-listing-field="lat" type="number" min="-90" max="90" step="any" value="${value.lat ?? ''}"></label>
      <label>Longitude<input name="lng" data-listing-field="lng" type="number" min="-180" max="180" step="any" value="${value.lng ?? ''}"></label>
      <label>Status *<select name="status" data-listing-field="status"><option value="Draft"${value.status !== 'Published' ? ' selected' : ''}>Draft</option><option value="Published"${value.status === 'Published' ? ' selected' : ''}>Published</option></select></label>
    </div></div>
    <section class="panel listing-image-panel"><div class="panel-header"><div><h2>Property images</h2><p class="muted">Upload up to 5 JPG, PNG or WebP photos (5 MB max each). The first photo is the cover.</p></div></div>
      <div class="listing-image-drop" data-image-drop><strong>Drop images here or choose files</strong><input type="file" data-image-input accept=".jpg,.jpeg,.png,.webp" multiple><button type="button" class="button button-outline" data-upload-images>Upload images</button></div>
      <p class="field-error" data-error="images"></p><div class="listing-image-grid" data-image-grid></div>
    </section>
    <section class="panel"><h2>Pin location</h2><p class="muted">Click the map to set the pin, or enter latitude and longitude above.</p><div class="listing-location-map" data-listing-map></div></section>`;
  view.replaceChildren(form);

  let slugWasEdited = Boolean(value.slug);
  const titleInput = form.querySelector('[data-listing-field="title"]');
  const slugInput = form.querySelector('[data-listing-field="slug"]');
  const typeSelect = form.querySelector('[data-listing-type]');
  const newTypeWrap = form.querySelector('[data-new-type-wrap]');
  const newTypeInput = form.querySelector('[data-new-type]');
  const imageGrid = form.querySelector('[data-image-grid]');
  const imageInput = form.querySelector('[data-image-input]');
  const uploadButton = form.querySelector('[data-upload-images]');
  const saveButton = form.querySelector('[data-save-listing]');
  const mapElement = form.querySelector('[data-listing-map]');
  let map;
  let marker;
  let uploading = false;
  let saving = false;
  let lastSaveAt = 0;

  function updateField(key, rawValue, numeric = false) {
    value[key] = numeric ? (rawValue === '' ? null : Number(rawValue)) : rawValue;
    setDirty();
  }
  function renderTags(key) {
    const container = form.querySelector(`[data-tags="${key}"]`);
    container.replaceChildren();
    value[key].forEach((tag, index) => {
      const chip = document.createElement('span');
      chip.className = 'listing-tag';
      chip.textContent = tag;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.setAttribute('aria-label', `Remove ${tag}`);
      remove.textContent = '×';
      remove.addEventListener('click', () => {
        value[key].splice(index, 1);
        renderTags(key);
        setDirty();
      });
      chip.append(remove);
      container.append(chip);
    });
  }
  function renderImages() {
    imageGrid.replaceChildren();
    value.images.forEach((url, index) => {
      const card = document.createElement('article');
      card.className = 'listing-image-card';
      const image = document.createElement('img');
      image.src = url;
      image.alt = `Listing image ${index + 1}`;
      image.loading = 'lazy';
      const actions = document.createElement('div');
      actions.className = 'button-row';
      const moveLeft = document.createElement('button');
      moveLeft.type = 'button';
      moveLeft.className = 'button button-outline';
      moveLeft.textContent = 'Move left';
      moveLeft.disabled = index === 0;
      moveLeft.addEventListener('click', () => {
        [value.images[index - 1], value.images[index]] = [value.images[index], value.images[index - 1]];
        renderImages();
        setDirty();
      });
      const moveRight = document.createElement('button');
      moveRight.type = 'button';
      moveRight.className = 'button button-outline';
      moveRight.textContent = 'Move right';
      moveRight.disabled = index === value.images.length - 1;
      moveRight.addEventListener('click', () => {
        [value.images[index], value.images[index + 1]] = [value.images[index + 1], value.images[index]];
        renderImages();
        setDirty();
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'button button-danger';
      remove.textContent = 'Remove';
      remove.addEventListener('click', () => {
        value.images.splice(index, 1);
        renderImages();
        setDirty();
      });
      actions.append(moveLeft, moveRight, remove);
      card.append(image, actions);
      if (index === 0) {
        const cover = document.createElement('span');
        cover.className = 'badge';
        cover.textContent = 'Cover photo';
        card.append(cover);
      }
      imageGrid.append(card);
    });
  }
  function setCoordinates(lat, lng) {
    value.lat = Number(lat.toFixed(6));
    value.lng = Number(lng.toFixed(6));
    form.elements.lat.value = String(value.lat);
    form.elements.lng.value = String(value.lng);
    if (marker && map) marker.setLatLng([value.lat, value.lng]);
    setDirty();
  }
  function updateMapMarker() {
    const lat = Number(value.lat);
    const lng = Number(value.lng);
    if (!map || !Number.isFinite(lat) || !Number.isFinite(lng) || value.lat == null || value.lng == null) return;
    if (marker) marker.setLatLng([lat, lng]);
    else marker = window.L.marker([lat, lng]).addTo(map);
    map.setView([lat, lng], 14);
  }
  function validateListing() {
    const errors = {
      title: !value.title.trim() ? 'Title is required.' : '',
      slug: !value.slug.trim() ? 'Slug is required.' : '',
      category: !value.category ? 'Choose a category.' : '',
      images: value.status === 'Published' && !value.images.length ? 'Add at least one image before publishing.' : ''
    };
    for (const [key, message] of Object.entries(errors)) {
      const error = form.querySelector(`[data-error="${key}"]`);
      if (error) error.textContent = message;
    }
    return Object.values(errors).every(message => !message);
  }
  function updateSaveState() {
    saveButton.disabled = uploading || saving;
    uploadButton.disabled = uploading || value.images.length >= 5;
  }

  form.querySelectorAll('[data-listing-field]').forEach(input => {
    input.addEventListener('input', () => {
      const key = input.dataset.listingField;
      updateField(key, input.value, input.type === 'number');
      if (key === 'title' && !slugWasEdited) {
        value.slug = makeSlug(input.value);
        slugInput.value = value.slug;
      }
      if (key === 'lat' || key === 'lng') updateMapMarker();
    });
    input.addEventListener('change', () => updateField(input.dataset.listingField, input.value, input.type === 'number'));
  });
  slugInput.addEventListener('input', () => {
    slugWasEdited = true;
    value.slug = makeSlug(slugInput.value);
    slugInput.value = value.slug;
    setDirty();
  });
  typeSelect.addEventListener('change', () => {
    newTypeWrap.hidden = typeSelect.value !== '__add_new__';
    if (!newTypeWrap.hidden) newTypeInput.focus();
    else updateField('type', typeSelect.value);
  });
  newTypeInput.addEventListener('input', () => updateField('type', newTypeInput.value.trim()));
  form.querySelectorAll('[data-label]').forEach(input => input.addEventListener('change', () => {
    const label = input.dataset.label;
    value.labels = input.checked ? [...new Set([...value.labels, label])] : value.labels.filter(item => item !== label);
    setDirty();
  }));
  form.querySelectorAll('[data-tag-input]').forEach(input => {
    input.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ',') return;
      event.preventDefault();
      const key = input.dataset.tagInput;
      const next = splitTags(input.value);
      value[key] = [...new Set([...value[key], ...next])];
      input.value = '';
      renderTags(key);
      setDirty();
    });
    input.addEventListener('change', () => {
      const key = input.dataset.tagInput;
      value[key] = [...new Set([...value[key], ...splitTags(input.value)])];
      input.value = '';
      renderTags(key);
      setDirty();
    });
  });
  renderTags('amenities');
  renderTags('features');
  renderImages();

  async function compressImage(file) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error(`${file.name}: choose a JPG, PNG or WebP image.`);
    if (file.size > 5 * 1024 * 1024) throw new Error(`${file.name}: each image must be 5 MB or smaller.`);
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / bitmap.width);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.8));
    if (!blob) throw new Error(`${file.name}: this image could not be compressed.`);
    return new File([blob], `${file.name.replace(/\.[^.]+$/, '')}.webp`, { type: 'image/webp' });
  }
  async function uploadFiles(files) {
    const selected = [...files];
    if (!selected.length) return;
    if (value.images.length + selected.length > 5) {
      form.querySelector('[data-error="images"]').textContent = 'A listing can have at most 5 images.';
      return;
    }
    uploading = true;
    updateSaveState();
    form.querySelector('[data-error="images"]').textContent = '';
    try {
      for (const source of selected) {
        const file = await compressImage(source);
        const body = new FormData();
        body.append('files', file);
        const uploaded = await api('/api/admin/media', { method: 'POST', body });
        if (!Array.isArray(uploaded) || !uploaded[0]?.filename) throw new Error('The image upload response was invalid.');
        value.images.push(`/uploads/${encodeURIComponent(uploaded[0].filename)}`);
        renderImages();
        setDirty();
      }
      notify(`${selected.length} image${selected.length === 1 ? '' : 's'} uploaded.`);
    } catch (error) {
      form.querySelector('[data-error="images"]').textContent = error.message;
      notify(error.message, 'error');
    } finally {
      imageInput.value = '';
      uploading = false;
      updateSaveState();
    }
  }
  imageInput.addEventListener('change', () => uploadFiles(imageInput.files));
  uploadButton.addEventListener('click', () => imageInput.click());
  const drop = form.querySelector('[data-image-drop]');
  drop.addEventListener('dragover', event => { event.preventDefault(); drop.classList.add('dragging'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('dragging'));
  drop.addEventListener('drop', event => {
    event.preventDefault();
    drop.classList.remove('dragging');
    uploadFiles(event.dataTransfer.files);
  });

  if (window.L) {
    const center = value.lat != null && value.lng != null ? [Number(value.lat), Number(value.lng)] : [6.4474, 3.4203];
    map = window.L.map(mapElement).setView(center, value.lat != null ? 14 : 11);
    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; OpenStreetMap contributors'
    }).addTo(map);
    if (value.lat != null && value.lng != null) marker = window.L.marker(center).addTo(map);
    map.on('click', event => setCoordinates(event.latlng.lat, event.latlng.lng));
    window.setTimeout(() => map.invalidateSize(), 50);
  } else {
    mapElement.textContent = 'The map is temporarily unavailable. Enter coordinates above.';
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (saving || uploading || Date.now() - lastSaveAt < 500) return;
    if (!validateListing()) return;
    saving = true;
    lastSaveAt = Date.now();
    updateSaveState();
    try {
      clearTimeout(draftTimer);
      const payload = structuredClone(value);
      if (editorState.record) {
        await api(`/api/admin/content/listing/${editorState.record.id}`, { method: 'PUT', body: JSON.stringify(payload) });
      } else {
        await api('/api/admin/content/listing', { method: 'POST', body: JSON.stringify(payload) });
      }
      dirty = false;
      localStorage.removeItem('ish-new-listing');
      notify(editorState.record ? 'Listing changes saved.' : 'Listing saved.');
      await openContent('listing');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      saving = false;
      updateSaveState();
    }
  });
  updateSaveState();
}
function renderForm() {
  if (editorState.type === 'content' && editorState.kind === 'listing') {
    renderListingForm();
    return;
  }
  view.replaceChildren();
  const form = document.createElement('form');
  form.addEventListener('submit', event => event.preventDefault());
  const top = document.createElement('div');
  top.className = 'panel-header';
  top.innerHTML = `<p id="save-state" class="muted">Changes save automatically as a draft.</p>`;
  const buttons = document.createElement('div');
  buttons.className = 'button-row';
  const preview = document.createElement('button');
  preview.type = 'button';
  preview.className = 'button button-outline';
  preview.textContent = 'Preview';
  preview.addEventListener('click', () => showPreview(draftState.value));
  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'button button-primary';
  save.textContent = editorState.type === 'content' ? (editorState.record ? 'Save changes' : 'Save') : 'Publish changes';
  save.addEventListener('click', () => editorActions.save(draftState.value));
  buttons.append(preview, save);
  top.append(buttons);
  form.append(top);
  for (const [key, val] of Object.entries(draftState.value)) {
    showValueEditor(form, val, key, key);
  }
  view.append(form);
}
function showPreview(data) {
  const titleText = escapeHtml(data.title || data.hero?.title || data.hero?.fixedLine || 'Page preview');
  const content = data.body || data.description || data.excerpt || data.hero?.subtext || '';
  const safeContent = escapeHtml(content).replace(/\n/g, '<br>');
  const url = URL.createObjectURL(new Blob([`<!doctype html><meta charset="utf-8"><title>${titleText}</title><style>body{font:18px Arial;max-width:760px;margin:60px auto;padding:24px;color:#222}h1{color:#97751f}</style><h1>${titleText}</h1><p>${safeContent}</p>`], { type: 'text/html' }));
  window.open(url, '_blank', 'noopener');
}
async function openSection(name) {
  const data = await api(`/api/admin/sections/${name}/draft`);
  setEditor(data, { type: 'section', name }, {
    async save(value) {
      await saveDraft();
      await api(`/api/admin/sections/${name}`, { method: 'PUT', body: JSON.stringify(value) });
      dirty = false;
      notify(`${viewNames[name] || name} saved.`);
      await openSection(name);
    }
  });
}
function defaults(kind) {
  if (kind === 'listing') return { title: '', slug: '', excerpt: '', description: '', price: null, beds: null, baths: null, halfBaths: null, area: null, lotSize: null, floors: null, type: '', category: 'For sale', labels: [], amenities: [], features: [], images: [], address: '', lat: null, lng: null, status: 'Draft' };
  if (kind === 'post') return { title: '', slug: '', status: 'Draft', excerpt: '', body: '<p></p>', featuredImage: '', category: '', tags: [], author: 'Islandshoreline Properties Ltd', publishAt: '', seoTitle: '', seoDescription: '' };
  return { title: '', slug: '', status: 'Draft', name: '', summary: '', content: '', image: '', publish: true };
}
function openListings(data) {
  const pageSize = 20;
  let page = 1;
  view.innerHTML = `<div class="cards listing-summary">
      <div class="stat-card">Total listings<strong id="listing-total">0</strong></div>
      <div class="stat-card">Published<strong id="listing-published">0</strong></div>
      <div class="stat-card">Drafts<strong id="listing-drafts">0</strong></div>
    </div>
    <div class="toolbar listing-toolbar"><input id="listing-search" type="search" placeholder="Search title, slug or type">
      <select id="listing-status-filter" aria-label="Filter by status"><option value="">All statuses</option><option value="Published">Published</option><option value="Draft">Draft</option></select>
      <select id="listing-sort" aria-label="Sort listings"><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="title">Title A–Z</option><option value="price-low">Lowest price</option><option value="price-high">Highest price</option></select>
      <button id="add-item" class="button button-primary">Add listing</button>
    </div>
    <div class="toolbar"><select id="listing-bulk-action"><option value="">Choose bulk action</option><option value="publish">Publish selected</option><option value="unpublish">Unpublish selected</option><option value="delete">Delete selected</option></select><button id="listing-bulk-apply" class="button button-outline">Apply to selected</button></div>
    <div id="listing-table"></div><nav id="listing-pages" class="listing-pages" aria-label="Listing pages"></nav>`;
  const table = document.getElementById('listing-table');
  const pageNav = document.getElementById('listing-pages');
  const search = document.getElementById('listing-search');
  const statusFilter = document.getElementById('listing-status-filter');
  const sortSelect = document.getElementById('listing-sort');
  const bulkAction = document.getElementById('listing-bulk-action');
  document.getElementById('listing-total').textContent = String(data.length);
  document.getElementById('listing-published').textContent = String(data.filter(row => ['Published', 'Sold'].includes(row.status)).length);
  document.getElementById('listing-drafts').textContent = String(data.filter(row => row.status === 'Draft').length);
  document.getElementById('add-item').addEventListener('click', () => {
    setEditor(defaults('listing'), { type: 'content', kind: 'listing' }, { save: value => createRecord('listing', value) });
  });
  function filteredRows() {
    const query = search.value.trim().toLowerCase();
    const rows = data.filter(row => `${row.title || ''} ${row.slug || ''} ${row.type || ''} ${row.address || row.city || row.area || ''}`
      .toLowerCase().includes(query) && (!statusFilter.value || (statusFilter.value === 'Published' ? ['Published', 'Sold'].includes(row.status) : row.status === statusFilter.value)));
    const price = row => Number(row.price ?? row.priceAmount ?? 0) || 0;
    rows.sort((a, b) => {
      if (sortSelect.value === 'title') return String(a.title || '').localeCompare(String(b.title || ''));
      if (sortSelect.value === 'price-low') return price(a) - price(b);
      if (sortSelect.value === 'price-high') return price(b) - price(a);
      const dateA = new Date(a.createdAt || 0).getTime();
      const dateB = new Date(b.createdAt || 0).getTime();
      return sortSelect.value === 'oldest' ? dateA - dateB : dateB - dateA;
    });
    return rows;
  }
  function draw() {
    const rows = filteredRows();
    const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
    page = Math.min(page, pageCount);
    const visible = rows.slice((page - 1) * pageSize, page * pageSize);
    table.innerHTML = visible.length ? `<div class="table-wrap"><table class="listing-admin-table"><thead><tr><th><input type="checkbox" id="listing-select-page" aria-label="Select this page"></th><th>Property</th><th>Price</th><th>Type</th><th>Status</th><th>Created</th><th>Actions</th></tr></thead><tbody>${visible.map(row => {
      const image = listingImage(row);
      const amount = row.price ?? row.priceAmount;
      const price = row.callForPrice || amount == null || Number(amount) <= 0 ? 'Call for price' : new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(Number(amount));
      const date = row.createdAt ? new Date(row.createdAt).toLocaleDateString() : '—';
      const status = ['Published', 'Sold'].includes(row.status) ? 'Published' : 'Draft';
      return `<tr><td><input type="checkbox" data-listing-select="${row.id}" aria-label="Select ${escapeHtml(row.title || row.slug)}"></td><td><div class="listing-admin-property">${image ? `<img src="${escapeHtml(image)}" alt="" loading="lazy">` : '<span class="listing-admin-thumb-empty" aria-hidden="true">—</span>'}<span><strong>${escapeHtml(row.title || row.slug)}</strong><small>${escapeHtml(row.slug)}</small></span></div></td><td>${escapeHtml(price)}</td><td>${escapeHtml(row.type || '—')}</td><td><span class="badge ${status === 'Published' ? 'badge-published' : 'badge-draft'}">${status}</span></td><td>${escapeHtml(date)}</td><td><div class="listing-row-actions"><button class="button button-outline" data-listing-edit="${row.id}">Edit</button><button class="button button-outline" data-listing-copy="${row.id}">Duplicate</button><button class="button button-outline" data-listing-toggle="${row.id}">${status === 'Published' ? 'Unpublish' : 'Publish'}</button><button class="button button-danger" data-listing-delete="${row.id}">Delete</button></div></td></tr>`;
    }).join('')}</tbody></table></div>` : '<div class="panel empty">No listings match your search. Add your first listing to get started.</div>';
    pageNav.innerHTML = rows.length > pageSize
      ? `<span>Page ${page} of ${pageCount} · ${rows.length} listings</span>${page > 1 ? '<button class="button button-outline" data-listing-page="prev">Previous</button>' : ''}${page < pageCount ? '<button class="button button-outline" data-listing-page="next">Next</button>' : ''}`
      : '';
    table.querySelector('#listing-select-page')?.addEventListener('change', event => {
      table.querySelectorAll('[data-listing-select]').forEach(input => { input.checked = event.target.checked; });
    });
    table.querySelectorAll('[data-listing-edit]').forEach(button => button.addEventListener('click', () => editRecord('listing', button.dataset.listingEdit)));
    table.querySelectorAll('[data-listing-copy]').forEach(button => button.addEventListener('click', async () => {
      try {
        await api(`/api/admin/content/listing/${button.dataset.listingCopy}/duplicate`, { method: 'POST', body: '{}' });
        notify('Copy created as a draft.');
        await openContent('listing');
      } catch (error) { notify(error.message, 'error'); }
    }));
    table.querySelectorAll('[data-listing-toggle]').forEach(button => button.addEventListener('click', async () => {
      const row = data.find(item => String(item.id) === button.dataset.listingToggle);
      if (!row) return;
      try {
        const payload = listingValue(row);
        payload.status = ['Published', 'Sold'].includes(row.status) ? 'Draft' : 'Published';
        await api(`/api/admin/content/listing/${row.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        notify(payload.status === 'Published' ? 'Listing published.' : 'Listing unpublished.');
        await openContent('listing');
      } catch (error) { notify(error.message, 'error'); }
    }));
    table.querySelectorAll('[data-listing-delete]').forEach(button => button.addEventListener('click', async () => {
      if (!await dialogConfirm('Delete this listing and remove any images no longer used elsewhere?')) return;
      try {
        await api(`/api/admin/content/listing/${button.dataset.listingDelete}`, { method: 'DELETE' });
        notify('Listing deleted.');
        await openContent('listing');
      } catch (error) { notify(error.message, 'error'); }
    }));
    pageNav.querySelectorAll('[data-listing-page]').forEach(button => button.addEventListener('click', () => {
      page += button.dataset.listingPage === 'next' ? 1 : -1;
      draw();
    }));
  }
  [search, statusFilter, sortSelect].forEach(input => input.addEventListener(input === search ? 'input' : 'change', () => { page = 1; draw(); }));
  document.getElementById('listing-bulk-apply').addEventListener('click', async () => {
    const action = bulkAction.value;
    const ids = [...table.querySelectorAll('[data-listing-select]:checked')].map(input => Number(input.dataset.listingSelect));
    if (!action || !ids.length) return notify('Choose an action and select at least one listing.', 'error');
    if (action === 'delete' && !await dialogConfirm(`Delete ${ids.length} listing(s) and unused images?`)) return;
    try {
      const apiAction = action === 'unpublish' ? 'unpublish' : action;
      const result = await api('/api/admin/content/listing/bulk', { method: 'POST', body: JSON.stringify({ ids, action: apiAction }) });
      notify(`${result.changed} listing(s) updated.`);
      await openContent('listing');
    } catch (error) { notify(error.message, 'error'); }
  });
  draw();
}
async function openContent(kind) {
  const data = await api(`/api/admin/content/${kind}`);
  if (kind === 'listing') {
    openListings(data);
    return;
  }
  view.innerHTML = `<div class="toolbar"><input id="content-search" type="search" placeholder="Search ${escapeHtml(viewNames[kind].toLowerCase())}"><select id="content-status"><option value="">All statuses</option><option>Published</option><option>Draft</option><option>Scheduled</option><option>Sold</option></select><select id="content-sort"><option value="updated">Recently changed</option><option value="title">Title A–Z</option><option value="status">Status</option></select><button id="add-item" class="button button-primary">Add ${kind === 'post' ? 'blog post' : kind.includes('country') ? 'country' : 'listing'}</button></div><div class="toolbar"><select id="bulk-action"><option value="">Choose bulk action</option><option value="publish">Publish selected</option><option value="unpublish">Move to drafts</option><option value="delete">Move to trash</option></select><button id="apply-bulk" class="button button-outline">Apply to selected</button></div><div id="content-table"></div>`;
  const table = document.getElementById('content-table');
  function draw(rows) {
    if (!rows.length) { table.innerHTML = '<div class="panel empty">No items yet. Add your first one to get started.</div>'; return; }
    table.innerHTML = `<div class="table-wrap"><table><thead><tr><th><input type="checkbox" id="select-all" aria-label="Select all"></th><th>Title</th><th>Status</th><th>Actions</th></tr></thead><tbody>${rows.map(row => `<tr><td><input type="checkbox" data-select="${row.id}" aria-label="Select ${escapeHtml(row.title || row.slug)}"></td><td><strong>${escapeHtml(row.title || row.name || row.slug)}</strong><br><span class="muted">${escapeHtml(row.slug)}</span>${kind === 'listing' ? `<br><span class="muted">${escapeHtml(row.type || '')} ${escapeHtml(row.city || row.area || '')}</span>` : ''}</td><td><span class="badge">${escapeHtml(row.status)}</span></td><td><button class="button button-outline" data-edit="${row.id}">Edit</button> <button class="button button-outline" data-copy="${row.id}">Duplicate</button> <button class="button button-danger" data-delete="${row.id}">Delete</button></td></tr>`).join('')}</tbody></table></div>`;
    table.querySelector('#select-all').addEventListener('change', event => table.querySelectorAll('[data-select]').forEach(input => { input.checked = event.target.checked; }));
    table.querySelectorAll('[data-edit]').forEach(button => button.addEventListener('click', () => editRecord(kind, button.dataset.edit)));
    table.querySelectorAll('[data-copy]').forEach(button => button.addEventListener('click', async () => {
      await api(`/api/admin/content/${kind}/${button.dataset.copy}/duplicate`, { method: 'POST', body: '{}' });
      notify('Copy created as a draft.');
      openContent(kind);
    }));
    table.querySelectorAll('[data-delete]').forEach(button => button.addEventListener('click', async () => {
      if (await dialogConfirm('This item will move to the 30-day trash. Continue?')) {
        await api(`/api/admin/content/${kind}/${button.dataset.delete}`, { method: 'DELETE' });
        notify('Item moved to trash.');
        openContent(kind);
      }
    }));
  }
  draw(data);
  const filter = () => {
    const query = document.getElementById('content-search').value.toLowerCase();
    const status = document.getElementById('content-status').value;
    const sort = document.getElementById('content-sort').value;
    const rows = data.filter(row => `${row.title} ${row.name} ${row.slug} ${row.type || ''} ${row.city || row.area || ''}`.toLowerCase().includes(query) && (!status || row.status === status));
    rows.sort((a, b) => sort === 'title' ? String(a.title || a.name).localeCompare(String(b.title || b.name)) : sort === 'status' ? String(a.status).localeCompare(String(b.status)) : 0);
    draw(rows);
  };
  document.getElementById('content-search').addEventListener('input', filter);
  document.getElementById('content-status').addEventListener('change', filter);
  document.getElementById('content-sort').addEventListener('change', filter);
  document.getElementById('apply-bulk').addEventListener('click', async () => {
    const action = document.getElementById('bulk-action').value;
    const ids = [...table.querySelectorAll('[data-select]:checked')].map(input => Number(input.dataset.select));
    if (!action || !ids.length) return notify('Choose an action and select at least one item.', 'error');
    if (action === 'delete' && !await dialogConfirm(`Move ${ids.length} item(s) to the 30-day trash?`)) return;
    try {
      await api(`/api/admin/content/${kind}/bulk`, { method: 'POST', body: JSON.stringify({ ids, action }) });
      notify(`${ids.length} item(s) updated.`);
      openContent(kind);
    } catch (error) { notify(error.message, 'error'); }
  });
  document.getElementById('add-item').addEventListener('click', () => {
    const value = defaults(kind);
    setEditor(value, { type: 'content', kind }, {
      save: value => createRecord(kind, value)
    });
  });
}
async function editRecord(kind, id) {
  const record = await api(`/api/admin/content/${kind}/${id}/draft`);
  setEditor(record, { type: 'content', kind, record }, {
    record,
    save: value => saveRecord(kind, id, value)
  });
}
async function createRecord(kind, value) {
  const created = await api(`/api/admin/content/${kind}`, { method: 'POST', body: JSON.stringify(value) });
  dirty = false;
  notify('Saved. You can now edit and publish this item.');
  await editRecord(kind, created.id);
}
async function saveRecord(kind, id, value) {
  await api(`/api/admin/content/${kind}/${id}`, { method: 'PUT', body: JSON.stringify(value) });
  dirty = false;
  notify('Changes saved.');
  await openContent(kind);
}
async function openDashboard() {
  const data = await api('/api/admin/dashboard');
  const published = data.posts.published || 0;
  const drafts = data.posts.draft || 0;
  view.innerHTML = `<div class="cards">
    <div class="stat-card">Listings<strong>${data.listings}</strong></div>
    <div class="stat-card">Published blog posts<strong>${published}</strong></div>
    <div class="stat-card">Draft blog posts<strong>${drafts}</strong></div>
    <div class="stat-card">Media files<strong>${data.media}</strong></div>
  </div>
  <div class="panel"><div class="panel-header"><h2>Quick links</h2><span class="muted">Manage the latest website content</span></div><div class="button-row">
    <button class="button button-primary" data-quick="listing">Add a listing</button><button class="button button-outline" data-quick="post">Write a blog post</button><button class="button button-outline" data-quick="media">Add media</button>
  </div></div>
  <div class="panel"><h2>Recent activity</h2><div id="recent"></div></div>`;
  view.querySelectorAll('[data-quick]').forEach(button => button.addEventListener('click', () => navigate(button.dataset.quick)));
  const recent = document.getElementById('recent');
  recent.innerHTML = data.recentActivity.length ? `<div class="table-wrap"><table><thead><tr><th>Who</th><th>What changed</th><th>Section</th><th>When</th></tr></thead><tbody>${data.recentActivity.map(item => `<tr><td>${escapeHtml(item.user_email)}</td><td>${escapeHtml(item.action)}</td><td>${escapeHtml(item.section)}</td><td>${escapeHtml(item.timestamp)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">No changes have been recorded yet.</p>';
}
async function openMedia() {
  const items = await api('/api/admin/media');
  view.innerHTML = `<div class="upload-drop" id="upload-drop"><strong>Add photos, logos or PDF files</strong><p class="muted">Drop up to 5 files here, or choose them below. JPG, PNG, WebP, SVG or PDF. Up to 10 MB per file.</p><input id="media-files" type="file" multiple accept=".jpg,.jpeg,.png,.webp,.svg,.pdf"><button id="upload-media" class="button button-primary">Upload files</button></div><div class="toolbar"><input id="media-search" type="search" placeholder="Search media"></div><div class="media-grid" id="media-grid"></div>`;
  const drop = document.getElementById('upload-drop');
  drop.addEventListener('dragover', event => { event.preventDefault(); drop.classList.add('dragging'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('dragging'));
  drop.addEventListener('drop', event => {
    event.preventDefault();
    drop.classList.remove('dragging');
    const transfer = new DataTransfer();
    [...event.dataTransfer.files].slice(0, 5).forEach(file => transfer.items.add(file));
    document.getElementById('media-files').files = transfer.files;
  });
  const grid = document.getElementById('media-grid');
  function drawMedia(rows) {
    grid.innerHTML = rows.length ? rows.map(item => `<article class="media-card">${item.mimeType.startsWith('image/') ? `<img src="/uploads/${encodeURIComponent(item.filename)}" alt="${escapeHtml(item.altText)}">` : '<div class="pdf-preview">PDF document</div>'}<div class="body"><strong>${escapeHtml(item.originalName)}</strong><small>${escapeHtml(item.mimeType)} · ${Math.ceil(item.size / 1024)} KB</small><label>Image description<input data-alt="${item.id}" value="${escapeHtml(item.altText)}" maxlength="500"></label><label>File name<input data-name="${item.id}" value="${escapeHtml(item.originalName)}" maxlength="255"></label><div class="button-row"><button class="button button-outline" data-copy="${item.id}">Copy link</button><button class="button button-danger" data-delete="${item.id}">Delete</button></div></div></article>`).join('') : '<div class="panel empty">Your media library is empty.</div>';
    grid.querySelectorAll('[data-alt], [data-name]').forEach(input => input.addEventListener('change', async () => {
      const id = input.dataset.alt || input.dataset.name;
      const record = rows.find(item => item.id === Number(id));
      const body = { originalName: grid.querySelector(`[data-name="${id}"]`).value, altText: grid.querySelector(`[data-alt="${id}"]`).value };
      await api(`/api/admin/media/${id}`, { method: 'PUT', body: JSON.stringify(body) });
      record.originalName = body.originalName; record.altText = body.altText;
      notify('Media details saved.');
    }));
    grid.querySelectorAll('[data-copy]').forEach(button => button.addEventListener('click', async () => {
      const record = rows.find(item => item.id === Number(button.dataset.copy));
      await navigator.clipboard.writeText(`/uploads/${record.filename}`);
      notify('Media link copied.');
    }));
    grid.querySelectorAll('[data-delete]').forEach(button => button.addEventListener('click', async () => {
      if (await dialogConfirm('Delete this file? The website will warn if it is still in use.')) {
        await api(`/api/admin/media/${button.dataset.delete}`, { method: 'DELETE' });
        notify('File deleted.');
        openMedia();
      }
    }));
  }
  drawMedia(items);
  document.getElementById('media-search').addEventListener('input', event => drawMedia(items.filter(item => `${item.originalName} ${item.altText}`.toLowerCase().includes(event.target.value.toLowerCase()))));
  document.getElementById('upload-media').addEventListener('click', async () => {
    const formData = new FormData();
    for (const file of document.getElementById('media-files').files) formData.append('files', file);
    try {
      await api('/api/admin/media', { method: 'POST', body: formData });
      notify('Files uploaded.');
      openMedia();
    } catch (error) { notify(error.message, 'error'); }
  });
}
async function openEnquiries() {
  const data = await api('/api/admin/enquiries');
  view.innerHTML = `<div class="toolbar"><input id="enquiry-search" type="search" placeholder="Search name, email or message"><a class="button button-outline" href="/admin-api/enquiries.csv" target="_blank" rel="noopener">Download CSV</a></div><div class="table-wrap"><table><thead><tr><th>Name</th><th>Contact</th><th>Message</th><th>Status</th><th>Date</th></tr></thead><tbody id="enquiry-rows"></tbody></table></div>`;
  function draw(rows) {
    document.getElementById('enquiry-rows').innerHTML = rows.map(item => `<tr><td>${escapeHtml(item.name)}</td><td>${escapeHtml(item.email)}<br>${escapeHtml(item.phone)}</td><td>${escapeHtml(item.subject)}<br>${escapeHtml(item.message)}</td><td><select data-status="${item.id}"><option ${item.status === 'New' ? 'selected' : ''}>New</option><option ${item.status === 'Contacted' ? 'selected' : ''}>Contacted</option><option ${item.status === 'Closed' ? 'selected' : ''}>Closed</option></select></td><td>${escapeHtml(item.created_at)}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">No enquiries received yet.</td></tr>';
    document.querySelectorAll('[data-status]').forEach(select => select.addEventListener('change', async () => {
      await api(`/api/admin/enquiries/${select.dataset.status}`, { method: 'PUT', body: JSON.stringify({ status: select.value }) });
      notify('Enquiry status updated.');
    }));
  }
  draw(data);
  document.getElementById('enquiry-search').addEventListener('input', event => draw(data.filter(item => `${item.name} ${item.email} ${item.message}`.toLowerCase().includes(event.target.value.toLowerCase()))));
}
async function openUsers() {
  const { emails } = await api('/api/admin/allowlist');
  view.innerHTML = `<div class="panel"><h2>Authorized Google accounts</h2><p class="muted">Only Google accounts verified by the server and listed here can use the dashboard. To add or remove an account, update <code>ADMIN_EMAILS</code> in the server environment and restart the app. This screen is read-only.</p><ul>${emails.map(email => `<li>${escapeHtml(email)}</li>`).join('') || '<li>No administrator emails are configured.</li>'}</ul></div>`;
}
async function openAudit() {
  const items = await api('/api/admin/audit');
  view.innerHTML = `<div class="table-wrap"><table><thead><tr><th>Who</th><th>Action</th><th>Section</th><th>Item</th><th>Time</th><th>IP</th><th>User agent</th></tr></thead><tbody>${items.map(item => `<tr><td>${escapeHtml(item.user_email)}</td><td>${escapeHtml(item.action)}</td><td>${escapeHtml(item.section)}</td><td>${escapeHtml(item.item_id)}</td><td>${escapeHtml(item.timestamp)}</td><td>${escapeHtml(item.ip_address)}</td><td>${escapeHtml(item.user_agent)}</td></tr>`).join('')}</tbody></table></div>`;
}
async function openReviews() {
  const [settings, reviews] = await Promise.all([api('/api/admin/sections/reviews/draft'), api('/api/admin/reviews')]);
  view.innerHTML = `<div class="panel"><h2>Google reviews</h2><p class="muted">Google credentials stay on the server and are read from .env. Sync caches the current public reviews.</p></div>`;
  setEditor(settings, { type: 'section', name: 'reviews' }, {
    async save(value) {
      await saveDraft();
      await api('/api/admin/sections/reviews', { method: 'PUT', body: JSON.stringify(value) });
      dirty = false; notify('Review settings saved.'); openReviews();
    }
  });
  const sync = document.createElement('button');
  sync.type = 'button'; sync.className = 'button button-outline'; sync.textContent = 'Sync now';
  sync.addEventListener('click', async () => {
    try { await api('/api/admin/reviews/sync', { method: 'POST', body: '{}' }); notify('Reviews refreshed.'); openReviews(); }
    catch (error) { notify(error.message, 'error'); }
  });
  view.prepend(sync);
  const list = document.createElement('div');
  list.className = 'panel';
  list.innerHTML = `<h2>Cached reviews (${reviews.length})</h2>${reviews.map(item => `<label><input type="checkbox" data-review="${escapeHtml(item.id)}" ${item.hidden ? '' : 'checked'}> ${escapeHtml(item.authorName)} · ${item.rating} stars — ${escapeHtml(item.text)}</label>`).join('') || '<p class="muted">There are no cached reviews yet.</p>'}`;
  view.append(list);
  list.querySelectorAll('[data-review]').forEach(input => input.addEventListener('change', () => api(`/api/admin/reviews/${encodeURIComponent(input.dataset.review)}`, { method: 'PUT', body: JSON.stringify({ hidden: !input.checked }) }).then(() => notify('Review visibility saved.')).catch(error => notify(error.message, 'error'))));
}
async function openSeo() {
  const data = await api('/api/admin/sections/seo/draft');
  setEditor(data, { type: 'section', name: 'seo' }, {
    async save(value) {
      await saveDraft();
      await api('/api/admin/sections/seo', { method: 'PUT', body: JSON.stringify(value) });
      dirty = false; notify('SEO settings saved.'); openSeo();
    }
  });
  const redirects = await api('/api/admin/redirects');
  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.innerHTML = `<h2>Website redirects</h2><form id="redirect-form" class="form-grid"><label>Old page address<input name="source" placeholder="/old-page" required maxlength="200"></label><label>New page address<input name="destination" placeholder="/new-page" required maxlength="200"></label><label>Redirect type<select name="statusCode"><option value="301">Permanent (301)</option><option value="302">Temporary (302)</option></select></label><div><button class="button button-primary">Add redirect</button></div></form><div class="table-wrap"><table><thead><tr><th>Old address</th><th>New address</th><th>Type</th><th></th></tr></thead><tbody>${redirects.map(item => `<tr><td>${escapeHtml(item.source)}</td><td>${escapeHtml(item.destination)}</td><td>${item.statusCode}</td><td><button class="button button-danger" data-delete-redirect="${escapeHtml(item.source)}">Delete</button></td></tr>`).join('') || '<tr><td colspan="4" class="empty">No redirects have been added.</td></tr>'}</tbody></table></div>`;
  view.append(panel);
  panel.querySelector('#redirect-form').addEventListener('submit', async event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    data.statusCode = Number(data.statusCode);
    try { await api('/api/admin/redirects', { method: 'PUT', body: JSON.stringify(data) }); notify('Redirect saved.'); openSeo(); }
    catch (error) { notify(error.message, 'error'); }
  });
  panel.querySelectorAll('[data-delete-redirect]').forEach(button => button.addEventListener('click', async () => {
    if (!await dialogConfirm('Delete this redirect?')) return;
    await api('/api/admin/redirects', { method: 'DELETE', body: JSON.stringify({ source: button.dataset.deleteRedirect }) });
    notify('Redirect deleted.'); openSeo();
  }));
}
async function navigate(name) {
  if (dirty && !await dialogConfirm('Your latest changes are saving as a draft. Leave this page?')) return;
  if (dirty) await saveDraft();
  activeView = name;
  nav.querySelectorAll('button[data-view]').forEach(button => button.classList.toggle('active', button.dataset.view === name));
  title.textContent = viewNames[name] || name;
  document.querySelector('.sidebar').classList.remove('open');
  clearTimeout(draftTimer);
  try {
    if (name === 'dashboard') await openDashboard();
    else if (['home', 'about', 'settings'].includes(name)) await openSection(name);
    else if (['listing', 'post', 'country-citizenship', 'country-residency'].includes(name)) await openContent(name);
    else if (name === 'media') await openMedia();
    else if (name === 'enquiries') await openEnquiries();
    else if (name === 'reviews') await openReviews();
    else if (name === 'seo') await openSeo();
    else if (name === 'users') await openUsers();
    else if (name === 'audit') await openAudit();
  } catch (error) { notify(error.message, 'error'); }
}
nav.querySelectorAll('button[data-view]').forEach(button => button.addEventListener('click', () => navigate(button.dataset.view)));
document.getElementById('menu-toggle').addEventListener('click', () => document.querySelector('.sidebar').classList.toggle('open'));
document.getElementById('logout').addEventListener('click', async () => {
  try { await api('/api/admin/logout', { method: 'POST', body: '{}' }); } finally {
    location.href = '/admin-api/login.html';
  }
});
document.getElementById('logout-all').addEventListener('click', async () => {
  if (await dialogConfirm('This will sign out all administrators on all devices. Continue?')) {
    try { await api('/api/admin/logout-all', { method: 'POST', body: '{}' }); location.href = '/admin-api/login.html?expired=1'; }
    catch (error) { notify(error.message, 'error'); }
  }
});

async function start() {
  const user = await api('/api/admin/me');
  csrfToken = user.csrfToken;
  document.getElementById('user-name').textContent = `${user.name} · ${user.role}`;
  document.getElementById('logout-all').hidden = user.role !== 'Super Admin';
  nav.querySelectorAll('[data-role="Super Admin"]').forEach(button => { button.hidden = user.role !== 'Super Admin'; });
  const route = location.hash.slice(1);
  document.getElementById('auth-check').hidden = true;
  document.querySelector('.admin-shell').hidden = false;
  await navigate(viewNames[route] ? route : 'dashboard');
}
start().catch(error => {
  if (error.message.includes('sign in')) location.href = '/admin-api/login.html?expired=1';
  else notify(error.message, 'error');
});
