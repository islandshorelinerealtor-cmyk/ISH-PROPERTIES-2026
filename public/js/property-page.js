(function () {
  'use strict';

  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
  const number = value => Number(String(value ?? '').replace(/[^\d.-]/g, '')) || 0;
  const formatPrice = price => price == null || number(price) <= 0
    ? 'Call for price'
    : new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(number(price));
  const galleryPhotoLimit = 5;

  function markImageUnavailable(image) {
    image.closest('.ish-property-photo, .ish-property-lightbox__stage')?.classList.add('is-image-failed');
  }

  function createGalleryLightbox(images, title) {
    const dialog = document.createElement('dialog');
    dialog.className = 'ish-property-lightbox';
    dialog.setAttribute('aria-label', `${title} photos`);

    const toolbar = document.createElement('div');
    toolbar.className = 'ish-property-lightbox__toolbar';
    const counter = document.createElement('p');
    counter.className = 'ish-property-lightbox__counter';
    counter.setAttribute('aria-live', 'polite');
    const closeButton = document.createElement('button');
    closeButton.className = 'ish-property-lightbox__close';
    closeButton.type = 'button';
    closeButton.textContent = 'Close';
    closeButton.setAttribute('aria-label', 'Close photo viewer');
    toolbar.append(counter, closeButton);

    const stage = document.createElement('div');
    stage.className = 'ish-property-lightbox__stage';
    const previousButton = document.createElement('button');
    previousButton.className = 'ish-property-lightbox__nav';
    previousButton.type = 'button';
    previousButton.textContent = 'Previous';
    previousButton.setAttribute('aria-label', 'Previous photo');
    const image = document.createElement('img');
    image.className = 'ish-property-lightbox__image';
    image.loading = 'eager';
    image.setAttribute('data-gallery-image', '');
    image.addEventListener('error', () => markImageUnavailable(image));
    const nextButton = document.createElement('button');
    nextButton.className = 'ish-property-lightbox__nav';
    nextButton.type = 'button';
    nextButton.textContent = 'Next';
    nextButton.setAttribute('aria-label', 'Next photo');
    stage.append(previousButton, image, nextButton);
    dialog.append(toolbar, stage);
    document.body.append(dialog);

    let currentIndex = 0;
    let activeTrigger = null;
    let touchStartX = null;
    const showPhoto = index => {
      currentIndex = (index + images.length) % images.length;
      stage.classList.remove('is-image-failed');
      image.alt = `${title} photo ${currentIndex + 1}`;
      image.src = images[currentIndex];
      counter.textContent = `Photo ${currentIndex + 1} of ${images.length}`;
    };
    const openAt = (index, trigger) => {
      activeTrigger = trigger;
      showPhoto(index);
      dialog.showModal();
      closeButton.focus();
    };

    closeButton.addEventListener('click', () => dialog.close());
    previousButton.addEventListener('click', () => showPhoto(currentIndex - 1));
    nextButton.addEventListener('click', () => showPhoto(currentIndex + 1));
    dialog.addEventListener('click', event => {
      if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener('close', () => activeTrigger?.focus());
    dialog.addEventListener('keydown', event => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        showPhoto(currentIndex - 1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        showPhoto(currentIndex + 1);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        dialog.close();
      }
    });
    dialog.addEventListener('touchstart', event => {
      touchStartX = event.changedTouches?.[0]?.clientX ?? null;
    }, { passive: true });
    dialog.addEventListener('touchend', event => {
      const endX = event.changedTouches?.[0]?.clientX;
      if (touchStartX == null || endX == null || Math.abs(endX - touchStartX) < 40) return;
      showPhoto(currentIndex + (endX < touchStartX ? 1 : -1));
      touchStartX = null;
    }, { passive: true });

    return { dialog, openAt };
  }

  function renderPropertyGallery(item) {
    const gallery = document.getElementById('ish-property-gallery');
    const images = Array.isArray(item.images)
      ? item.images.filter(image => typeof image === 'string' && image.trim())
      : [];
    const visibleImages = images.slice(0, galleryPhotoLimit);
    const title = item.title || 'Property';
    gallery.replaceChildren();
    gallery.dataset.photoCount = String(images.length);
    gallery.dataset.count = String(visibleImages.length);
    gallery.classList.remove('has-view-all');

    document.querySelector('[data-property-view-all]')?.remove();
    document.querySelector('.ish-property-lightbox')?.remove();

    if (!visibleImages.length) {
      gallery.hidden = true;
      return;
    }

    gallery.hidden = false;
    const photoButtons = visibleImages.map((source, index) => {
      const button = document.createElement('button');
      button.className = 'ish-property-photo';
      button.type = 'button';
      button.setAttribute('aria-label', `View photo ${index + 1} of ${images.length}`);
      const image = document.createElement('img');
      image.src = source;
      image.alt = `${title} photo ${index + 1}`;
      image.loading = 'lazy';
      image.addEventListener('error', () => markImageUnavailable(image));
      button.append(image);
      gallery.append(button);
      return button;
    });

    const lightbox = createGalleryLightbox(images, title);
    photoButtons.forEach((button, index) => {
      button.addEventListener('click', () => lightbox.openAt(index, button));
    });

    if (images.length > galleryPhotoLimit) {
      gallery.classList.add('has-view-all');
      const viewAllButton = document.createElement('button');
      viewAllButton.className = 'ish-property-gallery-view-all';
      viewAllButton.type = 'button';
      viewAllButton.setAttribute('data-property-view-all', '');
      viewAllButton.textContent = `View all ${images.length} photos`;
      viewAllButton.setAttribute('aria-haspopup', 'dialog');
      viewAllButton.addEventListener('click', () => lightbox.openAt(galleryPhotoLimit, viewAllButton));
      gallery.insertAdjacentElement('afterend', viewAllButton);
    }
  }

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
          brochureLink.href = window.BrochuresData.brochureFileUrl(brochure.id, true);
          brochureLink.hidden = false;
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
      renderPropertyGallery(item);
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
