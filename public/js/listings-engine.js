(function () {
  'use strict';

  const PAGE_SIZE = 40;
  const PRICE_STEPS = [50000, 75000, 100000, 125000, 150000, 175000, 200000, 300000, 400000, 500000, 600000, 700000, 800000, 900000, 1000000, 1250000, 1500000, 1750000, 2000000, 2500000, 3000000, 5000000, 10000000];
  const MAX_PRICE_STEPS = [...PRICE_STEPS.slice(1), 20000000];
  const LAGOS = [6.4474, 3.4203];
  const hasCoordinates = item => item.lat != null && item.lng != null &&
    String(item.lat).trim() !== '' && String(item.lng).trim() !== '' &&
    Number.isFinite(Number(item.lat)) && Number(item.lat) >= -90 && Number(item.lat) <= 90 &&
    Number.isFinite(Number(item.lng)) && Number(item.lng) >= -180 && Number(item.lng) <= 180;
  const app = document.getElementById('ish-listing-app');
  if (!app) return;

  const form = document.getElementById('ish-listing-filters');
  const results = document.getElementById('ish-listing-results');
  const pagination = document.getElementById('ish-pagination');
  const paginationSummary = document.getElementById('ish-pagination-summary');
  const resultCount = document.getElementById('ish-result-count');
  const errorMessage = document.getElementById('ish-listing-error');
  const mapContainer = document.getElementById('ish-map');
  const mapColumn = mapContainer?.parentElement;
  const resultMapLayout = document.getElementById('ish-half-map-layout');
  const mobileMapToggle = app.querySelector('.ish-mobile-map-toggle');
  const featureBox = form.querySelector('.ish-features');
  const amenityBox = form.querySelector('.ish-amenities');
  let facets = { types: [], categories: [], amenities: [], features: [] };
  let map;
  let markers = new Map();
  let markerCluster;
  let approximateLayers = [];
  let visibleFeatureCount = 6;
  let activeRequest = 0;

  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
  const params = () => new URLSearchParams(location.search);
  const cleanValues = values => [...new Set(values.flatMap(value => Array.isArray(value) ? value : String(value || '').split(',')))]
    .map(value => value.trim()).filter(Boolean);
  const slugValue = value => String(value || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const number = value => {
    const parsed = Number(String(value ?? '').replace(/[^\d.-]/g, ''));
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const safeImageUrl = value => {
    if (!value) return '';
    try {
      const url = new URL(String(value), location.origin);
      return ['https:', 'http:'].includes(url.protocol) ? url.href : '';
    } catch {
      return '';
    }
  };
  const formatPrice = price => price == null || number(price) <= 0
    ? 'Call for price'
    : new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(number(price));
  const selectedLayout = () => {
    const value = params().get('layout');
    return ['grid-3', 'list', 'half_map'].includes(value) ? value : app.dataset.defaultLayout;
  };

  function setUrl(next, replace = false) {
    const query = next.toString();
    const url = `${location.pathname}${query ? `?${query}` : ''}${location.hash}`;
    history[replace ? 'replaceState' : 'pushState']({}, '', url);
  }

  function addPriceOptions(select, values, placeholder) {
    const selected = params().get(select.name) || '';
    select.innerHTML = `<option value="">${placeholder}</option>${values.map(value =>
      `<option value="${value}"${selected === String(value) ? ' selected' : ''}>${value >= 1000000
        ? `₦${value / 1000000}M`
        : `₦${new Intl.NumberFormat('en-NG').format(value)}`}</option>`
    ).join('')}`;
  }

  function fillChecks(container, name, values, selectedValues = []) {
    const selected = selectedValues.map(value => value.toLowerCase());
    container.innerHTML = `<div class="ish-filter-checks">${values.map(value =>
      `<label><input type="checkbox" name="${name}" value="${escapeHtml(value)}"${selected.includes(value.toLowerCase()) ? ' checked' : ''}>${escapeHtml(value)}</label>`
    ).join('') || '<span>No options available</span>'}</div>`;
  }

  function renderOptions() {
    addPriceOptions(form.elements.minPrice, PRICE_STEPS, 'No minimum');
    addPriceOptions(form.elements.maxPrice, MAX_PRICE_STEPS, 'No maximum');
    const query = params();
    const typeValue = query.get('type') || '';
    form.elements.type.innerHTML = `<option value="">Any type</option>${facets.types.map(type =>
      `<option value="${escapeHtml(type)}"${type === typeValue || slugValue(type) === typeValue ? ' selected' : ''}>${escapeHtml(type)}</option>`
    ).join('')}`;
    for (const name of ['beds', 'baths', 'halfBaths', 'minArea', 'maxArea', 'minLotSize', 'maxLotSize', 'floors']) {
      if (form.elements[name]) form.elements[name].value = query.get(name) || '';
    }
    fillChecks(amenityBox, 'amenities', facets.amenities, cleanValues(query.getAll('amenities')));
    fillChecks(featureBox, 'features', facets.features.slice(0, visibleFeatureCount), cleanValues(query.getAll('features')));
    const showAll = form.querySelector('.ish-show-features');
    showAll.hidden = facets.features.length <= visibleFeatureCount;
    showAll.textContent = visibleFeatureCount >= facets.features.length ? 'Show fewer features' : 'Show all features';
  }

  function getFilters() {
    const query = params();
    const typeParam = query.get('type') || '';
    const categoryParam = query.get('category') || '';
    return {
      type: facets.types.find(value => value === typeParam || slugValue(value) === typeParam) || typeParam,
      category: facets.categories.find(value => value === categoryParam || slugValue(value) === categoryParam) || categoryParam,
      minPrice: query.get('minPrice'),
      maxPrice: query.get('maxPrice'),
      beds: query.get('beds'),
      baths: query.get('baths'),
      halfBaths: query.get('halfBaths'),
      minArea: query.get('minArea'),
      maxArea: query.get('maxArea'),
      minLotSize: query.get('minLotSize'),
      maxLotSize: query.get('maxLotSize'),
      floors: query.get('floors'),
      amenities: cleanValues(query.getAll('amenities')),
      features: cleanValues(query.getAll('features')),
      labels: cleanValues(query.getAll('labels')),
      search: app.dataset.areaFilter || query.get('q') || '',
      mapBounds: query.get('mapBounds') || ''
    };
  }

  function renderCard(item, index) {
    const images = (item.images || []).map(safeImageUrl).filter(Boolean).slice(0, 5);
    const title = escapeHtml(item.title || 'Property');
    const propertyUrl = `/property/${encodeURIComponent(item.slug || '')}/`;
    const favoriteKey = `ish-favorite-${item.id || item.slug}`;
    const isFavorite = localStorage.getItem(favoriteKey) === 'true';
    const imageMarkup = images.length
      ? `<img src="${escapeHtml(images[0])}" alt="${title}" loading="lazy" data-slide-image>${images.length > 1
        ? `<button type="button" class="ish-slider-button ish-slider-prev" aria-label="Previous image">‹</button><button type="button" class="ish-slider-button ish-slider-next" aria-label="Next image">›</button><div class="ish-slider-dots">${images.map((_, imageIndex) => `<button type="button" aria-label="Show image ${imageIndex + 1}" aria-current="${imageIndex === 0}" data-slide="${imageIndex}"></button>`).join('')}</div>`
        : ''}`
      : '<div class="ish-card-image-placeholder" aria-hidden="true"><i class="fa-regular fa-image"></i></div>';
    const labels = (item.labels || []).filter(label => ['Featured', 'Just listed'].includes(label));
    return `<article class="ish-property-card" data-listing-id="${escapeHtml(item.id || item.slug || index)}" data-images="${escapeHtml(JSON.stringify(images))}">
      <div class="ish-card-media">
        <div class="ish-card-controls"><button type="button" class="ish-favorite" aria-label="${isFavorite ? 'Remove from' : 'Add to'} favorites" aria-pressed="${isFavorite}">♥ <span>Save</span></button></div>
        <div class="ish-card-labels">${labels.map(label => `<span class="ish-label">${escapeHtml(label)}</span>`).join('')}</div>${imageMarkup}
      </div>
      <div class="ish-card-body"><h2><a href="${propertyUrl}">${title}</a></h2>
        <p class="ish-listing-price">${formatPrice(item.price)}</p>
        <p class="ish-card-location">${escapeHtml([item.area, item.city].filter(Boolean).join(', '))}</p>
        <p class="ish-card-excerpt">${escapeHtml(item.excerpt || '')}</p>
        <ul class="ish-card-facts"><li><i class="fa-solid fa-bed" aria-hidden="true"></i> ${number(item.beds)} beds</li><li><i class="fa-solid fa-bath" aria-hidden="true"></i> ${number(item.baths)} baths</li></ul>
        <div class="ish-card-taxonomy"><span class="ish-chip">${escapeHtml(item.type || 'Property')}</span><span class="ish-chip">${escapeHtml(item.category || 'For sale')}</span></div>
      </div>
    </article>`;
  }

  function renderEmpty() {
    const area = app.dataset.areaLabel;
    const areaWhatsappLink = area && document.querySelector('.ish-area-whatsapp-cta');
    const areaWhatsappHref = areaWhatsappLink?.getAttribute('href');
    const followUp = area
      ? `<p>Tell us what you're looking for in ${escapeHtml(area)} and we'll send you options.</p><a class="btn-style-one" href="${escapeHtml(areaWhatsappHref || '/contact/')}" target="_blank" rel="noopener noreferrer">WhatsApp us about ${escapeHtml(area)}</a>`
      : '<p>New listings are coming soon. Contact us to hear about current availability.</p><a class="btn-style-two" href="/contact/">Contact us</a>';
    results.innerHTML = `<div class="ish-listing-message"><div class="ish-empty-icon" aria-hidden="true"><i class="fa-solid fa-house-circle-exclamation"></i></div><h2>${area ? `No properties currently listed in ${escapeHtml(area)}` : 'No properties available yet'}</h2>${followUp}</div>`;
  }

  function renderPagination(total, page) {
    pagination.replaceChildren();
    if (!total) {
      pagination.hidden = true;
      paginationSummary.hidden = true;
      return;
    }
    const pages = Math.ceil(total / PAGE_SIZE);
    const start = (page - 1) * PAGE_SIZE + 1;
    const end = Math.min(page * PAGE_SIZE, total);
    paginationSummary.textContent = `${start} - ${end} of ${total} properties`;
    paginationSummary.hidden = false;
    pagination.hidden = false;
    if (page > 1) pagination.insertAdjacentHTML('beforeend', `<button type="button" data-page="${page - 1}" aria-label="Previous page">Previous</button>`);
    const first = Math.max(1, Math.min(page - 2, pages - 4));
    for (let target = first; target <= Math.min(pages, first + 4); target += 1) {
      pagination.insertAdjacentHTML('beforeend', `<button type="button" data-page="${target}"${target === page ? ' aria-current="page"' : ''}>${target}</button>`);
    }
    if (page < pages) pagination.insertAdjacentHTML('beforeend', `<button type="button" data-page="${page + 1}" aria-label="Next page">Next</button>`);
  }

  function initMap() {
    if (!window.L || map) return;
    map = window.L.map(mapContainer).setView(LAGOS, 11);
    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(map);
  }

  function updateMap(listings) {
    if (selectedLayout() !== 'half_map') {
      if (mapColumn) mapColumn.hidden = true;
      mapContainer.hidden = true;
      mapContainer.classList.remove('is-half-map');
      return;
    }
    if (mapColumn) mapColumn.hidden = false;
    mapContainer.hidden = false;
    mapContainer.classList.add('is-half-map');
    if (!window.L) {
      mapContainer.textContent = 'The map is temporarily unavailable.';
      return;
    }
    initMap();
    markerCluster?.clearLayers();
    markerCluster?.remove();
    markers.forEach(marker => marker.remove());
    approximateLayers.forEach(layer => layer.remove());
    markers = new Map();
    approximateLayers = [];
    const located = listings.filter(item => item.location_privacy !== 'hidden' && hasCoordinates(item));
    const bounds = [];
    markerCluster = located.length > 30 && typeof window.L.markerClusterGroup === 'function'
      ? window.L.markerClusterGroup({ chunkedLoading: true })
      : null;
    located.forEach(item => {
      const point = [Number(item.lat), Number(item.lng)];
      const marker = item.location_privacy === 'approximate'
        ? window.L.circle(point, { radius: 250 }).addTo(map)
        : window.L.marker(point);
      if (item.location_privacy === 'approximate') approximateLayers.push(marker);
      else if (markerCluster) markerCluster.addLayer(marker);
      else marker.addTo(map);
      const image = safeImageUrl(item.images?.[0]);
      const imageMarkup = image ? `<img src="${escapeHtml(image)}" alt="">` : '';
      marker.bindPopup(`<div class="ish-map-popup">${imageMarkup}<strong>${escapeHtml(item.title || 'Property')}</strong><p>${formatPrice(item.price)}</p><a href="/property/${encodeURIComponent(item.slug || '')}/">View property</a></div>`);
      const listingId = String(item.id || item.slug);
      markers.set(listingId, marker);
      marker.on('mouseover', () => {
        const card = results.querySelector(`[data-listing-id="${CSS.escape(listingId)}"]`);
        card?.classList.add('is-map-highlighted');
        marker.getElement()?.classList.add('is-map-highlighted');
      });
      marker.on('mouseout', () => {
        results.querySelector(`[data-listing-id="${CSS.escape(listingId)}"]`)?.classList.remove('is-map-highlighted');
        marker.getElement()?.classList.remove('is-map-highlighted');
      });
      bounds.push(point);
    });
    markerCluster?.addTo(map);
    if (bounds.length) map.fitBounds(bounds, { padding: [28, 28], maxZoom: 14 });
    else map.setView(LAGOS, 11);
    window.setTimeout(() => map.invalidateSize(), 50);
  }

  async function render() {
    const requestId = ++activeRequest;
    const layout = selectedLayout();
    const query = params();
    const page = Math.max(1, Number(query.get('page')) || 1);
    resultMapLayout.classList.toggle('ish-half-map-layout', layout === 'half_map');
    mobileMapToggle.hidden = layout !== 'half_map';
    results.dataset.layout = layout;
    resultCount.textContent = 'Loading properties...';
    results.innerHTML = '<div class="ish-listing-skeleton" role="status">Loading properties...</div>';
    errorMessage.hidden = true;

    try {
      const { listings, count } = await window.ListingsData.getListings({
        page,
        pageSize: PAGE_SIZE,
        filters: getFilters(),
        sort: query.get('sort') || 'newest'
      });
      if (requestId !== activeRequest) return;
      const mapListings = layout === 'half_map'
        ? await window.ListingsData.getAllListings({
          filters: getFilters(),
          sort: query.get('sort') || 'newest'
        })
        : listings;
      if (requestId !== activeRequest) return;
      resultCount.textContent = `${count} ${count === 1 ? 'result' : 'results'}`;
      app.querySelectorAll('[data-layout]').forEach(button => {
        button.setAttribute('aria-pressed', String(button.dataset.layout === layout));
      });
      document.getElementById('ish-sort').value = query.get('sort') || 'newest';
      if (listings.length) results.innerHTML = listings.map(renderCard).join('');
      else renderEmpty();
      renderPagination(count, page);
      updateMap(mapListings);
    } catch {
      if (requestId !== activeRequest) return;
      results.replaceChildren();
      errorMessage.textContent = 'Property listings are temporarily unavailable. Please try again later.';
      errorMessage.hidden = false;
      pagination.hidden = true;
      paginationSummary.hidden = true;
      resultCount.textContent = 'Listings unavailable';
    }
  }

  function updateFiltersFromForm(event) {
    event.preventDefault();
    const query = new URLSearchParams();
    query.set('layout', selectedLayout());
    const data = new FormData(form);
    for (const name of ['minPrice', 'maxPrice', 'type', 'beds', 'baths', 'halfBaths', 'minArea', 'maxArea', 'minLotSize', 'maxLotSize', 'floors']) {
      const value = String(data.get(name) || '').trim();
      if (value) query.set(name, value);
    }
    for (const name of ['amenities', 'features']) {
      const values = data.getAll(name).map(String);
      if (values.length) query.set(name, values.join(','));
    }
    const current = params();
    for (const name of ['category', 'labels', 'q', 'mapBounds']) {
      for (const value of current.getAll(name)) query.append(name, value);
    }
    if (!current.has('q') && app.dataset.areaFilter) query.set('q', app.dataset.areaFilter);
    query.set('sort', current.get('sort') || 'newest');
    setUrl(query);
    render();
  }

  form.addEventListener('submit', updateFiltersFromForm);
  form.addEventListener('reset', event => {
    event.preventDefault();
    setUrl(new URLSearchParams({ layout: selectedLayout(), sort: 'newest' }));
    visibleFeatureCount = 6;
    renderOptions();
    render();
  });
  form.querySelector('.ish-show-features').addEventListener('click', () => {
    visibleFeatureCount = visibleFeatureCount >= facets.features.length ? 6 : facets.features.length;
    renderOptions();
  });
  document.getElementById('ish-sort').addEventListener('change', event => {
    const query = params();
    query.set('sort', event.target.value);
    query.delete('page');
    setUrl(query);
    render();
  });
  app.querySelectorAll('.ish-layout-toggle [data-layout]').forEach(button => button.addEventListener('click', () => {
    const query = params();
    query.set('layout', button.dataset.layout);
    query.delete('page');
    setUrl(query);
    render();
  }));
  app.querySelectorAll('[data-map-view]').forEach(button => button.addEventListener('click', () => {
    resultMapLayout.classList.toggle('is-map-visible', button.dataset.mapView === 'map');
    app.querySelectorAll('[data-map-view]').forEach(toggle => toggle.setAttribute('aria-pressed', String(toggle === button)));
    if (button.dataset.mapView === 'map' && map) window.setTimeout(() => map.invalidateSize(), 50);
  }));
  document.getElementById('ish-search-map-area')?.addEventListener('click', () => {
    if (!map) return;
    const bounds = map.getBounds();
    const query = params();
    query.set('mapBounds', [
      bounds.getSouth(), bounds.getWest(), bounds.getNorth(), bounds.getEast()
    ].map(value => value.toFixed(6)).join(','));
    query.delete('page');
    setUrl(query);
    render();
  });
  pagination.addEventListener('click', event => {
    const button = event.target.closest('[data-page]');
    if (!button) return;
    const query = params();
    query.set('page', button.dataset.page);
    setUrl(query);
    render();
    window.scrollTo({ top: app.offsetTop, behavior: 'smooth' });
  });
  results.addEventListener('click', event => {
    const card = event.target.closest('.ish-property-card');
    if (!card) return;
    const favorite = event.target.closest('.ish-favorite');
    if (favorite) {
      const key = `ish-favorite-${card.dataset.listingId}`;
      const next = favorite.getAttribute('aria-pressed') !== 'true';
      localStorage.setItem(key, String(next));
      favorite.setAttribute('aria-pressed', String(next));
      favorite.setAttribute('aria-label', `${next ? 'Remove from' : 'Add to'} favorites`);
      return;
    }
    const slide = event.target.closest('[data-slide], .ish-slider-prev, .ish-slider-next');
    if (!slide) return;
    const images = JSON.parse(card.dataset.images || '[]');
    if (images.length < 2) return;
    const image = card.querySelector('[data-slide-image]');
    let index = Number(card.dataset.activeSlide || 0);
    if (slide.hasAttribute('data-slide')) index = Number(slide.dataset.slide);
    else index = (index + (slide.classList.contains('ish-slider-next') ? 1 : -1) + images.length) % images.length;
    card.dataset.activeSlide = String(index);
    image.src = images[index];
    card.querySelectorAll('[data-slide]').forEach(dot => dot.setAttribute('aria-current', String(Number(dot.dataset.slide) === index)));
  });
  results.addEventListener('pointerover', event => {
    const card = event.target.closest('.ish-property-card');
    if (!card) return;
    results.querySelectorAll('.is-map-highlighted').forEach(item => item.classList.remove('is-map-highlighted'));
    card.classList.add('is-map-highlighted');
    const marker = markers.get(card.dataset.listingId);
    if (marker) {
      marker.getElement()?.classList.add('is-map-highlighted');
      marker.openPopup();
    }
  });
  results.addEventListener('pointerout', event => {
    const card = event.target.closest('.ish-property-card');
    if (card && !card.contains(event.relatedTarget)) {
      card.classList.remove('is-map-highlighted');
      const marker = markers.get(card.dataset.listingId);
      marker?.getElement()?.classList.remove('is-map-highlighted');
      marker?.closePopup();
    }
  });
  window.addEventListener('popstate', () => {
    renderOptions();
    render();
  });

  async function start() {
    try {
      facets = await window.ListingsData.getListingFacets();
      renderOptions();
    } catch {
      facets = { types: [], categories: [], amenities: [], features: [] };
      form.hidden = true;
    }
    await render();
  }

  start();
}());
