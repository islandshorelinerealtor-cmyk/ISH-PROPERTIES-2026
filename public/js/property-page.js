(function () {
  'use strict';

  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
  const number = value => Number(String(value ?? '').replace(/[^\d.-]/g, '')) || 0;
  const formatPrice = price => price == null || number(price) <= 0
    ? 'Call for price'
    : new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(number(price));

  async function start() {
    const loading = document.getElementById('ish-property-loading');
    const notFound = document.getElementById('ish-property-not-found');
    const content = document.getElementById('ish-property-content');
    const slug = new URLSearchParams(location.search).get('slug') ||
      location.pathname.match(/^\/property\/([^/]+)\/?$/)?.[1];
    try {
      const item = await window.ListingsData.getListingBySlug(slug);
      loading.hidden = true;
      if (!item) {
        notFound.hidden = false;
        return;
      }

      const brochureLink = document.querySelector('[data-property-brochure]');
      if (brochureLink && item.id && window.BrochuresData) {
        window.BrochuresData.getListingBrochure(item.id).then(brochure => {
          if (!brochure) return;
          return window.BrochuresData.signedFileUrl('brochures', brochure.file_path).then(url => {
            brochureLink.href = window.BrochuresData.withDownloadName(url, brochure.file_name);
            brochureLink.hidden = false;
          });
        }).catch(() => {
          brochureLink.hidden = true;
        });
      }

      document.title = `${item.title || 'Property details'} | Island Shoreline Property Ltd`;
      document.getElementById('ish-property-title').textContent = item.title || '';
      document.getElementById('ish-property-price').textContent = formatPrice(item.price);
      document.querySelector('.page-title .title').textContent = item.title || 'Property details';
      document.querySelector('.page-breadcrumb li:last-child').textContent = item.title || 'Property details';
      const locationPrivacy = item.location_privacy || 'exact';
      const locationText = locationPrivacy === 'exact'
        ? item.address
        : locationPrivacy === 'approximate'
          ? [item.area, item.city, item.state].filter(Boolean).join(', ')
          : '';
      document.getElementById('ish-property-address').textContent = locationText || '';
      document.getElementById('ish-property-description').innerHTML = String(item.description || '')
        .split(/\n{2,}/)
        .map(paragraph => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`)
        .join('');
      const enquiryForm = document.getElementById('ish-property-enquiry');
      if (enquiryForm) {
        enquiryForm.dataset.propertySlug = item.slug || slug;
        enquiryForm.dataset.propertyTitle = item.title || '';
        enquiryForm.dataset.propertyPrice = formatPrice(item.price);
        const message = enquiryForm.elements.message;
        message.value = `I am interested in ${item.title || 'this property'}. Please send me more details.`;
      }
      const whatsapp = document.querySelector('.ish-whatsapp-float');
      const enquiryMessage = `Hello ISH Properties, I am interested in ${item.title || 'this property'} (${window.location.href}). Please send me more details.`;
      if (whatsapp) whatsapp.href = `${window.ISH_SITE_CONFIG.business.whatsappBase}?text=${encodeURIComponent(enquiryMessage)}`;
      const propertyWhatsapp = document.querySelector('[data-property-whatsapp]');
      if (propertyWhatsapp) propertyWhatsapp.href = `${window.ISH_SITE_CONFIG.business.whatsappBase}?text=${encodeURIComponent(enquiryMessage)}`;

      const facts = [
        item.beds ? `${number(item.beds)} beds` : '',
        item.baths ? `${number(item.baths)} baths` : '',
        item.areaSqFt ? `${number(item.areaSqFt).toLocaleString()} sq ft` : '',
        item.halfBaths ? `${number(item.halfBaths)} half baths` : ''
      ].filter(Boolean);
      document.getElementById('ish-property-facts').innerHTML = facts.map(fact => `<li>${escapeHtml(fact)}</li>`).join('');
      document.getElementById('ish-property-taxonomy').innerHTML = [item.category, item.type, ...(item.labels || [])]
        .filter(Boolean).map(label => `<span class="ish-chip">${escapeHtml(label)}</span>`).join('');
      for (const [id, values] of [['ish-property-amenities', item.amenities], ['ish-property-features', item.features]]) {
        document.getElementById(id).innerHTML = (values || []).map(value => `<li>${escapeHtml(value)}</li>`).join('');
      }
      document.getElementById('ish-property-gallery').innerHTML = (item.images || []).slice(0, 5)
        .map((image, index) => `<img src="${escapeHtml(image)}" alt="${escapeHtml(item.title || 'Property')} photo ${index + 1}" loading="lazy">`).join('');
      content.hidden = false;

      const mapContainer = document.getElementById('ish-property-map');
      const directions = document.getElementById('ish-property-directions');
      if (window.L) {
        const hasCoordinates = item.lat != null && item.lng != null &&
          String(item.lat).trim() !== '' && String(item.lng).trim() !== '' &&
          Number.isFinite(Number(item.lat)) && Number(item.lat) >= -90 && Number(item.lat) <= 90 &&
          Number.isFinite(Number(item.lng)) && Number(item.lng) >= -180 && Number(item.lng) <= 180;
        const showMap = hasCoordinates && locationPrivacy !== 'hidden';
        mapContainer.hidden = !showMap;
        if (showMap) {
          const center = [Number(item.lat), Number(item.lng)];
          const map = window.L.map(mapContainer).setView(center, locationPrivacy === 'exact' ? 15 : 13);
          mapContainer.setAttribute('aria-label', `Map showing ${locationText || 'property location'}`);
          window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '&copy; OpenStreetMap contributors'
          }).addTo(map);
          if (locationPrivacy === 'approximate') {
            window.L.circle(center, { radius: 250 }).addTo(map);
          } else {
            window.L.marker(center).addTo(map).bindPopup(escapeHtml(item.title || 'Property'));
          }
          if (directions && locationPrivacy === 'exact') {
            directions.href = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${item.lat},${item.lng}`)}`;
            directions.hidden = false;
          }
        } else if (directions) {
          directions.hidden = true;
        }
      } else {
        mapContainer.textContent = 'The map is temporarily unavailable.';
      }
    } catch (error) {
      loading.textContent = 'Property details are temporarily unavailable. Please try again later.';
    }
  }

  document.addEventListener('click', function (event) {
    const target = event.target instanceof Element ? event.target : null;
    if (target && target.closest('[data-enquire-scroll]')) {
      document.getElementById('ish-property-enquiry')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      document.querySelector('#ish-property-enquiry h2')?.focus({ preventScroll: true });
    }
  });

  start();
}());
