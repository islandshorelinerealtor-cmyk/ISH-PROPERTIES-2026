(function () {
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
  const api = async path => {
    const response = await fetch(path, { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error('Content could not be loaded.');
    return response.json();
  };
  const normalizeSitePath = value => {
    const raw = String(value || '');
    const normalized = raw.replace(/^(?:https?:\/\/[^/]+)?\/[^/]+\/\d{4}\/[^/]+(?=\/)/i, '');
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(normalized) || normalized.startsWith('/')) return normalized;
    return `/${normalized.replace(/^(?:\.\/)+/, '')}`;
  };
  const mediaUrl = value => {
    if (!value) return '';
    if (typeof value === 'string') return value;
    return value.url || value.src || value.filename && `/uploads/${encodeURIComponent(value.filename)}` || '';
  };
  const setResponsiveImage = (image, value) => {
    const src = mediaUrl(value);
    if (!src) return;
    image.src = src;
    if (src.startsWith('/uploads/') && /\.(?:jpe?g|png|webp)$/i.test(src)) {
      const base = src.replace(/\.[^.]+$/, '');
      image.srcset = `${base}-medium.webp 900w, ${base}-large.webp 1600w`;
      image.sizes = '(max-width: 900px) 100vw, 900px';
    } else {
      image.removeAttribute('srcset');
      image.removeAttribute('sizes');
    }
  };
  const cardColumn = (card, fallbackClass) => card?.closest('.col-md-6, .col-lg-4, .col-xl-4, .col-lg-6') ||
    Object.assign(document.createElement('div'), { className: fallbackClass });
  const formatPrice = item => {
    if (item.price == null || Number(item.price) <= 0) return 'Call for price';
    return new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(Number(item.price));
  };

  function renderListingCards(container, listings, homepage) {
    if (!container) return;
    const template = container.querySelector('.project-block');
    if (!template) return;
    const columnTemplate = cardColumn(template, 'col-md-6');
    const shown = homepage ? listings.filter(item => item.featured) : listings;
    container.querySelectorAll('.project-block').forEach(card => card.closest('.col-md-6, .col-lg-4, .col-xl-4, .col-lg-6')?.remove());
    if (!shown.length) return;
    for (const listing of shown) {
      const column = columnTemplate.cloneNode(true);
      const card = column.querySelector('.project-block');
      const link = `/property/${encodeURIComponent(listing.slug)}/`;
      card.querySelectorAll('a').forEach(anchor => anchor.href = link);
      const heading = card.querySelector('.title a, .title');
      if (heading) heading.textContent = listing.title || listing.name || 'Property listing';
      const cover = mediaUrl(listing.coverImage) || mediaUrl(listing.images?.[0]) || '/images/resource/property-placeholder.svg';
      card.querySelectorAll('.image img').forEach(image => {
        setResponsiveImage(image, cover);
        image.alt = listing.title || 'Property image';
      });
      let price = card.querySelector('.ish-listing-price');
      if (!price) {
        price = document.createElement('p');
        price.className = 'ish-listing-price';
        card.querySelector('.content-block')?.append(price);
      }
      if (price) price.textContent = formatPrice(listing);
      container.append(column);
    }
  }

  function renderPostCards(container, posts) {
    if (!container) return;
    const template = container.querySelector('.blog-box');
    if (!template) return;
    const columnTemplate = cardColumn(template, 'col-lg-4 col-md-6');
    container.querySelectorAll('.blog-box').forEach(card => card.closest('.col-lg-4, .col-md-6, .col-xl-4, .col-lg-6')?.remove());
    for (const post of posts) {
      const column = columnTemplate.cloneNode(true);
      const card = column.querySelector('.blog-box');
      const link = `/blog/${encodeURIComponent(post.slug)}.html`;
      card.querySelectorAll('a').forEach(anchor => anchor.href = link);
      const heading = card.querySelector('.title a, .title');
      if (heading) heading.textContent = post.title || 'Article';
      const category = card.querySelector('.post-meta a, .post-meta');
      if (category) category.textContent = post.category || 'News';
      let metadata = card.querySelector('.ish-post-metadata');
      if (!metadata) {
        metadata = document.createElement('p');
        metadata.className = 'ish-post-metadata';
        card.querySelector('.content-box')?.append(metadata);
      }
      if (metadata) metadata.textContent = [post.author, post.date].filter(Boolean).join(' · ');
      let excerpt = card.querySelector('.ish-post-excerpt');
      if (!excerpt) {
        excerpt = document.createElement('p');
        excerpt.className = 'ish-post-excerpt';
        card.querySelector('.content-box')?.append(excerpt);
      }
      if (excerpt) excerpt.textContent = post.excerpt || '';
      const image = mediaUrl(post.featuredImage);
      if (image) card.querySelectorAll('.image-box img').forEach(element => {
        setResponsiveImage(element, image);
        element.alt = post.title || 'Article image';
      });
      container.append(column);
    }
  }

  function setText(selector, value) {
    if (!value) return;
    document.querySelectorAll(selector).forEach(element => { element.textContent = value; });
  }
  async function applySettings() {
    const settings = await api('/api/public/settings').catch(() => ({}));
    if (settings.logo) document.querySelectorAll('.logo img').forEach(image => {
      image.src = normalizeSitePath(settings.logo);
      image.alt = 'Island Shoreline Properties logo';
    });
    if (settings.favicon) document.querySelectorAll('link[rel~="icon"]').forEach(link => link.href = normalizeSitePath(settings.favicon));
    document.querySelectorAll('a').forEach(anchor => {
      if (anchor.pathname === '/documents/island-shoreline-profile-2024.pdf' && settings.brochure) {
        anchor.href = normalizeSitePath(settings.brochure);
        anchor.removeAttribute('aria-disabled');
        anchor.removeAttribute('tabindex');
      }
      if (anchor.classList.contains('address') && settings.address) anchor.textContent = settings.address;
      if (anchor.href.startsWith('tel:') && settings.phone && !/learn more/i.test(anchor.textContent)) {
        const digits = settings.phone.replace(/\D/g, '');
        anchor.href = `tel:${digits.startsWith('234') ? `+${digits}` : `+234${digits.replace(/^0/, '')}`}`;
        anchor.textContent = settings.phone;
      }
      if (anchor.href.startsWith('mailto:') && settings.email) {
        anchor.href = `mailto:${settings.email}`;
        anchor.textContent = settings.email;
      }
    });
    if (settings.footerText) document.querySelectorAll('.footer-widget.info-widget .widget-title').forEach(element => {
      element.dataset.companyName = settings.footerText;
    });
    if (settings.mapEmbed) document.querySelectorAll('iframe.map').forEach(frame => frame.src = settings.mapEmbed);
  }

  async function applyHome() {
    const [listingResult, postsResult] = await Promise.allSettled([
      window.ListingsData.getListings({ page: 1, pageSize: 3, filters: { labels: ['Featured'] } }),
      api('/api/public/posts')
    ]);
    document.querySelectorAll('.ish-clients-section').forEach(section => {
      section.querySelectorAll('.project-block, .ish-property-card, .project-section, .ish-featured-properties').forEach(node => node.remove());
    });
    const listingsContainer = document.querySelector('#featured-properties .ish-featured-property-row');
    const listings = listingResult.status === 'fulfilled' ? listingResult.value.listings : [];
    renderListingCards(listingsContainer, listings, true);
    if (listingsContainer) {
      const status = document.createElement('p');
      status.className = 'ish-listing-message';
      if (listingResult.status === 'rejected') {
        status.textContent = 'Featured properties are temporarily unavailable. Please try again later.';
        listingsContainer.append(status);
      } else if (!listings.length) {
        status.textContent = 'New property listings are coming soon.';
        listingsContainer.append(status);
      }
    }
    const articleSection = document.querySelector('.blog-section .auto-container > .row');
    if (postsResult.status === 'fulfilled') renderPostCards(articleSection, postsResult.value.slice(0, 3));
  }
  async function applyListingGrid() {
    const listings = await api('/api/public/listings');
    const container = document.querySelector('.project-section .auto-container > .row');
    renderListingCards(container, listings, false);
    if (!container) return;
    const search = document.createElement('input');
    search.type = 'search';
    search.setAttribute('aria-label', 'Search properties');
    search.placeholder = 'Search properties by name or location';
    search.style.cssText = 'width:min(100%,420px);padding:12px;margin:0 0 24px;border:1px solid #ddd;border-radius:4px';
    container.parentElement.insertBefore(search, container);
    search.addEventListener('input', () => {
      const query = search.value.toLowerCase();
      container.querySelectorAll('.project-block').forEach(card => {
        card.closest('.col-md-6, .col-lg-4, .col-xl-4, .col-lg-6').hidden = !card.textContent.toLowerCase().includes(query);
      });
    });
  }
  async function applyBlogGrid() {
    const posts = await api('/api/public/posts');
    const container = document.querySelector('.blog-section-three .auto-container > .row');
    renderPostCards(container, posts);
    if (container) {
      const search = document.createElement('input');
      search.type = 'search';
      search.placeholder = 'Search articles';
      search.setAttribute('aria-label', 'Search blog articles');
      search.style.cssText = 'width:min(100%,420px);padding:12px;margin:0 0 24px;border:1px solid #ddd;border-radius:4px';
      container.parentElement.insertBefore(search, container);
      search.addEventListener('input', () => {
        const query = search.value.toLowerCase();
        container.querySelectorAll('.blog-box').forEach(card => {
          card.closest('.col-lg-4, .col-md-6, .col-xl-4, .col-lg-6').hidden = !card.textContent.toLowerCase().includes(query);
        });
      });
    }
  }
  async function applyListingDetail() {
    const slug = decodeURIComponent((location.pathname.split('/').pop() || '').replace(/\.html$/i, ''));
    const listing = await api(`/api/public/listings/${encodeURIComponent(slug)}`);
    const section = document.querySelector('.project-details');
    if (!section) return;
    if (section.hasAttribute('data-listing-detail')) {
      const inquiry = section.querySelector('.ish-enquiry-form');
      if (inquiry) wireEnquiry(inquiry, listing.slug);
      return;
    }
    const heading = section.querySelector('.project-details__content .title');
    if (heading) heading.textContent = listing.title || '';
    const image = mediaUrl(listing.coverImage) || mediaUrl(listing.images?.[0]);
    if (image) section.querySelectorAll('.project-details__img img').forEach(element => {
      setResponsiveImage(element, image); element.alt = listing.title || 'Property image';
    });
    const details = section.querySelectorAll('.project-details__details-list .project-details__name');
    const values = [listing.type, formatPrice(listing), listing.status, listing.city || listing.area || listing.location];
    details.forEach((element, index) => { if (values[index]) element.textContent = values[index]; });
    const description = listing.description || '';
    const paragraphs = section.querySelectorAll('.project-details__content > p.text');
    if (paragraphs[0]) paragraphs[0].innerHTML = description;
    if (paragraphs[1]) paragraphs[1].remove();
    const slides = section.querySelector('.project-image-slider .swiper-wrapper');
    if (slides && listing.images?.length) {
      slides.replaceChildren();
      for (const entry of listing.images) {
        const src = mediaUrl(entry);
        if (!src) continue;
        const slide = document.createElement('div');
        slide.className = 'swiper-slide';
        const img = document.createElement('img');
        img.className = 'w-100'; setResponsiveImage(img, src); img.alt = entry.altText || listing.title || '';
        const frame = document.createElement('div'); frame.className = 'image'; frame.append(img); slide.append(frame); slides.append(slide);
      }
    }
    const inquiry = document.createElement('form');
    inquiry.className = 'ish-enquiry-form';
    inquiry.innerHTML = `<h3>Enquire about this property</h3><label>Your name<input name="name" required maxlength="120"></label><label>Email<input name="email" type="email" required maxlength="254"></label><label>Phone<input name="phone" maxlength="40"></label><label>Message<textarea name="message" required maxlength="5000"></textarea></label><input name="website" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-10000px"><button class="theme-btn btn-style-one" type="submit">Send enquiry</button><p role="status"></p>`;
    section.querySelector('.container')?.append(inquiry);
    wireEnquiry(inquiry, listing.slug);
  }
  async function applyPostDetail() {
    const pathSlug = location.pathname.startsWith('/blog/') ? decodeURIComponent((location.pathname.split('/').pop() || '').replace(/\.html$/i, '')) : '';
    const post = pathSlug ? await api(`/api/public/posts/${encodeURIComponent(pathSlug)}`) : (await api('/api/public/posts'))[0];
    if (!post) return;
    const section = document.querySelector('.blog-details');
    if (!section) return;
    if (section.hasAttribute('data-post-detail')) return;
    const heading = section.querySelector('.blog-details__title');
    if (heading) heading.textContent = post.title || '';
    const image = mediaUrl(post.featuredImage);
    if (image) section.querySelectorAll('.blog-details__img img').forEach(element => { element.src = image; element.alt = post.title || ''; });
    const author = section.querySelector('.blog-details__meta li:first-child a');
    if (author) author.textContent = post.author || 'Islandshoreline Properties Ltd';
    const content = section.querySelector('.blog-details__content');
    if (content) {
      content.querySelectorAll('.blog-details__text-2').forEach(element => element.remove());
      const body = document.createElement('div');
      body.className = 'blog-details__text-2';
      body.innerHTML = post.body || `<p>${escapeHtml(post.excerpt || '')}</p>`;
      content.append(body);
    }
    const link = `/blog/${encodeURIComponent(post.slug)}.html`;
    document.querySelectorAll('.blog-details a[href="news-details.html"]').forEach(anchor => anchor.href = link);
    const related = await api('/api/public/posts');
    const relatedPosts = related.filter(item => item.slug !== post.slug).slice(0, 3);
    if (relatedPosts.length) {
      const list = document.createElement('section');
      list.className = 'ish-related-posts';
      list.innerHTML = `<h2>Related posts</h2><ul>${relatedPosts.map(item => `<li><a href="/blog/${encodeURIComponent(item.slug)}.html">${escapeHtml(item.title || 'Article')}</a></li>`).join('')}</ul>`;
      content?.append(list);
    }
  }
  async function wireEnquiry(form, listingSlug = '') {
    if (form.hasAttribute('data-web3forms')) return;
    let csrf;
    try {
      const csrfResponse = await fetch('/api/auth/csrf', { credentials: 'same-origin' });
      if (!csrfResponse.ok) throw new Error('The enquiry form is temporarily unavailable.');
      csrf = (await csrfResponse.json()).csrfToken;
      if (!csrf) throw new Error('The enquiry form is temporarily unavailable.');
    } catch (error) {
      const status = form.querySelector('[role=status]');
      if (status) status.textContent = error.message;
      return;
    }
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const status = form.querySelector('[role=status]');
        const fields = Object.fromEntries(new FormData(form));
        const body = {
          name: fields.name || fields.form_name || '',
          email: fields.email || fields.form_email || '',
          phone: fields.phone || fields.form_phone || '',
          subject: fields.subject || fields.form_subject || '',
          message: fields.message || fields.form_message || '',
          website: fields.website || ''
        };
      body.listingSlug = listingSlug;
      try {
        const response = await fetch('/api/public/enquiries', {
          method: 'POST', credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
          body: JSON.stringify(body)
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Please try again.');
        status.textContent = 'Thank you. Your message has been received.';
        form.reset();
      } catch (error) { status.textContent = error.message; }
    });
  }
  async function wireContactForm() {
    let form = document.querySelector('#contact_form');
    if (!form) return;
    const clone = form.cloneNode(true);
    form.replaceWith(clone);
    form = clone;
    form.action = '#';
    const honeypot = document.createElement('input');
    honeypot.name = 'website'; honeypot.tabIndex = -1; honeypot.autocomplete = 'off';
    honeypot.setAttribute('aria-hidden', 'true');
    honeypot.style.cssText = 'position:absolute;left:-10000px';
    form.append(honeypot);
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    form.append(status);
    wireEnquiry(form);
    form.querySelector('button[type=reset]')?.remove();
  }
  async function applyReviews() {
    const data = await api('/api/google-reviews').catch(() => ({ reviews: [] }));
    const section = [...document.querySelectorAll('section')].find(item => /testimonial/i.test(item.className));
    if (!section || !data.reviews?.length) {
      if (section) section.hidden = true;
      return;
    }
    const cards = section.querySelectorAll('.testimonial-block, .testimonial-box, .swiper-slide');
    if (cards.length) {
      cards.forEach((card, index) => {
        const review = data.reviews[index];
        if (!review) { card.hidden = true; return; }
        card.querySelector('p')?.replaceChildren(document.createTextNode(review.text));
        card.querySelector('.name, .title, h4')?.replaceChildren(document.createTextNode(review.authorName));
      });
    }
  }
  async function applyAbout() {
    const data = await api('/api/public/sections/about').catch(() => ({}));
    if (data.hero?.title) document.querySelector('.page-title h1, .page-title .title')?.replaceChildren(document.createTextNode(data.hero.title));
    const aboutSection = document.querySelector('.about-section-two');
    if (data.paragraphs?.length && aboutSection) {
      const paragraphs = aboutSection.querySelectorAll('.about-block-content-two .tab .text');
      paragraphs.forEach((element, index) => {
        if (data.paragraphs[index]) element.innerHTML = data.paragraphs[index];
        else if (index >= data.paragraphs.length) element.closest('.tab').hidden = true;
      });
    }
    if (data.vision) {
      const visionText = document.querySelector('#prod-vision .text');
      if (visionText) visionText.innerHTML = data.vision;
    }
    if (data.values?.length) {
      const lists = document.querySelectorAll('#prod-benefits .list-style-two');
      const values = data.values.flatMap(item => [item.title, item.text].filter(Boolean));
      lists.forEach((list, listIndex) => {
        list.querySelectorAll('li').forEach((item, index) => {
          const value = values[listIndex * 2 + index];
          if (value) item.lastChild.textContent = ` ${value}`;
          else item.hidden = true;
        });
      });
    }
    if (data.hero?.image) {
      const url = mediaUrl(data.hero.image);
      const image = document.querySelector('.about-section-two .about-block-two .image-block1 img');
      if (url && image) setResponsiveImage(image, url);
    }
  }
  async function applyCountryMenu() {
    const [citizenship, residency] = await Promise.all([
      api('/api/public/countries/country-citizenship'), api('/api/public/countries/country-residency')
    ]);
    const pagesMenu = [...document.querySelectorAll('.navigation > li.dropdown')].find(item => item.querySelector(':scope > a')?.textContent.trim().toLowerCase() === 'pages');
    const submenu = pagesMenu?.querySelector(':scope > ul');
    if (!submenu) return;
    for (const [label, kind, records] of [['Citizenship by Investment', 'citizenship', citizenship], ['Residency by Investment', 'residency', residency]]) {
      if (!records.length) continue;
      const item = document.createElement('li');
      item.className = 'dropdown';
      const link = document.createElement('a');
      link.href = '#';
      link.textContent = label;
      const list = document.createElement('ul');
      records.forEach(record => {
        const entry = document.createElement('li');
        const country = document.createElement('a');
        country.href = `/${kind}/${encodeURIComponent(record.slug)}`;
        country.textContent = record.title || record.name || record.slug;
        entry.append(country);
        list.append(entry);
      });
      item.append(link, list);
      submenu.append(item);
    }
  }
  function updateContactForm() {
    const source = document.querySelector('#contact_form');
    if (!source || source.hasAttribute('data-web3forms')) return;
    wireContactForm();
  }
  async function run() {
    await applySettings();
    const path = location.pathname;
    if (path === '/' || path.endsWith('/index.html')) await applyHome();
    if (path.startsWith('/listing/') || path.startsWith('/listings/')) await applyListingDetail();
    if (path.startsWith('/blog/') || path.endsWith('/news-details.html')) await applyPostDetail();
    if (path.endsWith('/page-contact.html') || path.endsWith('/contact.html')) updateContactForm();
    await applyReviews();
  }
  run().catch(error => console.error('Website content could not be loaded:', error));
})();
