(function () {
  'use strict';

  const CONSENT_KEY = 'ish-cookie-consent';
  const TWELVE_MONTHS = 365 * 24 * 60 * 60 * 1000;
  const config = window.ISH_SITE_CONFIG;
  let activeChoice = null;
  let elfsightPlatformPromise = null;
  let commonNinjaPlatformPromise = null;
  const heroSocial = document.querySelector('.ish-hero-social');
  const heroSocialRail = heroSocial && heroSocial.closest('.ish-hero-social-rail');
  const homeHero = heroSocialRail && heroSocialRail.closest('.ish-home-hero');
  const pageWrapper = heroSocialRail && heroSocialRail.closest('.page-wrapper');
  const smoothWrapper = document.getElementById('smooth-wrapper');
  const topBoundary = homeHero && homeHero.querySelector('.ish-hero-social-boundary-top');
  const bottomBoundary = homeHero && homeHero.querySelector('.ish-hero-social-boundary-bottom');
  if (heroSocial && heroSocialRail && homeHero && pageWrapper && smoothWrapper &&
      smoothWrapper.parentElement === pageWrapper && topBoundary && bottomBoundary) {
    let boundaryObservers = [];
    let observedSize = '';

    function disconnectBoundaries() {
      boundaryObservers.forEach(function (observer) { observer.disconnect(); });
      boundaryObservers = [];
    }

    function setRailPosition(position) {
      if (position === 'fixed' && heroSocialRail.parentElement !== pageWrapper) {
        pageWrapper.insertBefore(heroSocialRail, smoothWrapper);
      } else if (position !== 'fixed' && heroSocialRail.parentElement !== homeHero) {
        homeHero.appendChild(heroSocialRail);
      }
      heroSocialRail.dataset.position = position;
      heroSocialRail.dataset.ready = 'true';
    }

    function currentPosition(top, height) {
      const heroBounds = homeHero.getBoundingClientRect();
      if (heroBounds.bottom <= top + height) return 'bottom';
      if (heroBounds.top >= top) return 'top';
      return 'fixed';
    }

    function refreshSocialRail() {
      if (window.innerWidth < 1200) {
        disconnectBoundaries();
        observedSize = '';
        setRailPosition('top');
        return;
      }

      const height = heroSocial.getBoundingClientRect().height;
      if (!height) return;
      const viewportHeight = window.innerHeight;
      const top = Math.max(0, (viewportHeight - height) / 2);
      const bottomInset = Math.max(0, viewportHeight - top - height);
      setRailPosition(currentPosition(top, height));

      if (!('IntersectionObserver' in window)) return;
      const size = `${window.innerWidth}:${viewportHeight}:${height.toFixed(2)}`;
      if (size === observedSize) return;
      observedSize = size;
      disconnectBoundaries();

      const updatePosition = function () {
        setRailPosition(currentPosition(top, height));
      };
      const topObserver = new IntersectionObserver(updatePosition, {
        rootMargin: `-${top}px 0px 0px 0px`
      });
      const bottomObserver = new IntersectionObserver(updatePosition, {
        rootMargin: `0px 0px -${bottomInset}px 0px`
      });
      topObserver.observe(topBoundary);
      bottomObserver.observe(bottomBoundary);
      boundaryObservers = [topObserver, bottomObserver];
    }

    refreshSocialRail();
    window.addEventListener('resize', refreshSocialRail);
    if ('ResizeObserver' in window) {
      const railResizeObserver = new ResizeObserver(refreshSocialRail);
      railResizeObserver.observe(heroSocial);
    }
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(refreshSocialRail);
    }
  }

  function pushEvent(name, details) {
    if (!activeChoice || (!activeChoice.analytics && !activeChoice.marketing)) return;
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push(Object.assign({ event: name }, details || {}));
  }

  window.ishTrackClick = pushEvent;

  function consentDefaults() {
    window.dataLayer = window.dataLayer || [];
    window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
    window.gtag('consent', 'default', {
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
      analytics_storage: 'denied'
    });
  }

  function storedChoice() {
    try {
      const saved = JSON.parse(localStorage.getItem(CONSENT_KEY) || 'null');
      if (!saved || Date.now() - saved.updatedAt > TWELVE_MONTHS) return null;
      return saved;
    } catch (error) {
      console.error('Cookie preferences could not be read.', error);
      return null;
    }
  }

  function updateConsent(choice) {
    activeChoice = choice;
    window.gtag('consent', 'update', {
      analytics_storage: choice.analytics ? 'granted' : 'denied',
      ad_storage: choice.marketing ? 'granted' : 'denied',
      ad_user_data: choice.marketing ? 'granted' : 'denied',
      ad_personalization: choice.marketing ? 'granted' : 'denied'
    });
    const id = config && config.analytics && config.analytics.gtmId;
    const productionHost = config ? new URL(config.siteUrl).hostname : '';
    if (id && /^GTM-[A-Z0-9]+$/.test(id) && location.hostname === productionHost &&
        (choice.analytics || choice.marketing) && !document.querySelector('[data-ish-gtm]')) {
      const script = document.createElement('script');
      script.async = true;
      script.dataset.ishGtm = 'true';
      script.src = 'https://www.googletagmanager.com/gtm.js?id=' + encodeURIComponent(id);
      document.head.appendChild(script);
      pushEvent('gtm.js', { 'gtm.start': Date.now() });
    }
    if (choice.marketing) {
      loadReviewsWidget();
      loadLinkedInFeed();
      loadLocatorMap();
    }
  }

  function loadElfsightPlatform() {
    if (elfsightPlatformPromise) return elfsightPlatformPromise;
    const existing = document.querySelector('script[src="https://elfsightcdn.com/platform.js"]');
    if (existing) {
      if (existing.dataset.loaded === 'true') {
        elfsightPlatformPromise = Promise.resolve();
      } else {
        elfsightPlatformPromise = new Promise(function (resolve, reject) {
          existing.addEventListener('load', function () {
            existing.dataset.loaded = 'true';
            resolve();
          }, { once: true });
          existing.addEventListener('error', reject, { once: true });
        });
      }
      return elfsightPlatformPromise;
    }
    const script = document.createElement('script');
    script.src = 'https://elfsightcdn.com/platform.js';
    script.async = true;
    script.dataset.ishElfsight = 'true';
    elfsightPlatformPromise = new Promise(function (resolve, reject) {
      script.addEventListener('load', function () {
        script.dataset.loaded = 'true';
        resolve();
      }, { once: true });
      script.addEventListener('error', reject, { once: true });
    });
    document.head.appendChild(script);
    return elfsightPlatformPromise;
  }

  function loadReviewsWidget() {
    if (!document.getElementById('google-reviews') || document.querySelector('[data-ish-elfsight]')) return;
    loadElfsightPlatform().catch(function (error) {
      console.error('Elfsight platform could not be loaded.', error);
    });
  }

  function loadCommonNinjaPlatform() {
    if (commonNinjaPlatformPromise) return commonNinjaPlatformPromise;
    const existing = document.querySelector('script[src="https://cdn.commoninja.com/sdk/latest/commonninja.js"]');
    if (existing) {
      commonNinjaPlatformPromise = existing.dataset.loaded === 'true'
        ? Promise.resolve()
        : new Promise(function (resolve, reject) {
          existing.addEventListener('load', function () {
            existing.dataset.loaded = 'true';
            resolve();
          }, { once: true });
          existing.addEventListener('error', reject, { once: true });
        });
      return commonNinjaPlatformPromise;
    }
    const script = document.createElement('script');
    script.src = 'https://cdn.commoninja.com/sdk/latest/commonninja.js';
    script.defer = true;
    script.dataset.ishCommonNinja = 'true';
    commonNinjaPlatformPromise = new Promise(function (resolve, reject) {
      script.addEventListener('load', function () {
        script.dataset.loaded = 'true';
        resolve();
      }, { once: true });
      script.addEventListener('error', reject, { once: true });
    });
    document.head.appendChild(script);
    return commonNinjaPlatformPromise;
  }

  function loadLinkedInFeed() {
    const widget = document.querySelector('[data-li-feed-widget]');
    if (!widget || widget.dataset.loaded === 'true' || widget.dataset.failed === 'true') return;
    const app = document.createElement('div');
    app.className = 'commonninja_component pid-e9c18872-f74c-41a0-942d-3790a9d9c3e4';
    widget.replaceChildren(app);
    widget.hidden = false;
    widget.dataset.loaded = 'true';
    let rendered = false;
    let lastRenderedAt = 0;
    const hideWidget = function () {
      if (widget.hidden) return;
      widget.hidden = true;
      widget.dataset.failed = 'true';
      widget.dispatchEvent(new CustomEvent('ish-widget-hidden'));
    };
    const getRenderedNode = function () {
      if (app.shadowRoot) {
        const shadowNode = app.shadowRoot.querySelector('iframe, [class*="commoninja"], [data-commoninja], [class*="cn-"], .plugin-wrapper');
        if (shadowNode) return shadowNode;
      }
      return app.querySelector('iframe, [class*="commoninja"], [data-commoninja], [class*="cn-"], .plugin-wrapper');
    };
    const observer = new MutationObserver(function () {
      const renderedNode = getRenderedNode();
      if (renderedNode) {
        rendered = true;
        lastRenderedAt = Date.now();
        return;
      }
      const text = app.textContent || '';
      if (/monthly view limit|view limit|widget is off|free plan|temporarily unavailable/i.test(text)) hideWidget();
    });
    observer.observe(app, { childList: true, subtree: true });
    observer.observe(widget, { childList: true, subtree: true });
    const timeout = window.setTimeout(function () {
      if (!rendered && !getRenderedNode()) hideWidget();
    }, 8000);
    const healthCheck = window.setInterval(function () {
      if (!rendered) return;
      if (getRenderedNode()) {
        lastRenderedAt = Date.now();
        return;
      }
      if (lastRenderedAt && Date.now() - lastRenderedAt >= 30000) hideWidget();
    }, 1000);
    const stopChecks = function () {
      observer.disconnect();
      window.clearInterval(healthCheck);
    };
    widget.addEventListener('ish-widget-hidden', stopChecks, { once: true });
    loadCommonNinjaPlatform().catch(function (error) {
      window.clearTimeout(timeout);
      stopChecks();
      hideWidget();
      console.error('Common Ninja feed could not be loaded.', error);
    }).catch(function () {});
  }

  function loadLocatorMap() {
    const container = document.querySelector('[data-li-map-frame]');
    if (!container || container.dataset.loaded === 'true' || container.dataset.failed === 'true') return;
    const iframe = document.createElement('iframe');
    iframe.title = 'Locations map for ' + (config?.brand?.name || 'Island Shoreline Ltd');
    iframe.width = '100%';
    iframe.height = '100%';
    iframe.loading = 'lazy';
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    iframe.src = 'https://storage.googleapis.com/maps-solutions-2cvj9f0szs/locator-plus/gaox/locator-plus.html';
    let loaded = false;
    const timeout = window.setTimeout(function () {
      if (loaded) return;
      container.hidden = true;
      container.dataset.failed = 'true';
    }, 15000);
    iframe.addEventListener('load', function () {
      loaded = true;
      window.clearTimeout(timeout);
    }, { once: true });
    iframe.addEventListener('error', function () {
      window.clearTimeout(timeout);
      container.hidden = true;
      container.dataset.failed = 'true';
    }, { once: true });
    container.replaceChildren(iframe);
    container.hidden = false;
    container.dataset.loaded = 'true';
  }

  function saveChoice(analytics, marketing) {
    const choice = { essential: true, analytics: Boolean(analytics), marketing: Boolean(marketing), updatedAt: Date.now() };
    try {
      localStorage.setItem(CONSENT_KEY, JSON.stringify(choice));
    } catch (error) {
      console.error('Cookie preferences could not be saved.', error);
      const banner = document.getElementById('ish-cookie-banner');
      if (banner) {
        let warning = banner.querySelector('[data-consent-error]');
        if (!warning) {
          warning = document.createElement('p');
          warning.dataset.consentError = 'true';
          warning.setAttribute('role', 'alert');
          banner.querySelector('.ish-cookie-copy').appendChild(warning);
        }
        warning.textContent = 'Your choice could not be saved in this browser. Optional tools have not been enabled; please check your browser storage settings.';
      }
      return;
    }
    updateConsent(choice);
    const banner = document.getElementById('ish-cookie-banner');
    if (banner) banner.remove();
  }

  function showBanner(manage) {
    let banner = document.getElementById('ish-cookie-banner');
    if (!banner) {
      banner = document.createElement('section');
      banner.id = 'ish-cookie-banner';
      banner.className = 'ish-cookie-banner';
      banner.setAttribute('aria-label', 'Cookie preferences');
      document.body.appendChild(banner);
    }
    const saved = storedChoice() || {};
    banner.innerHTML = '<div class="ish-cookie-copy"><strong>Cookie preferences</strong><p>Essential storage supports core site functions. With your permission, optional analytics or marketing tools may also run.</p><a href="/privacy-policy/">Read our Privacy Policy</a></div>' +
      `<div class="ish-cookie-preferences" ${manage ? '' : 'hidden'}><label><input type="checkbox" checked disabled> Essential (always on)</label><label><input type="checkbox" name="analytics"${saved.analytics ? ' checked' : ''}> Analytics</label><label><input type="checkbox" name="marketing"${saved.marketing ? ' checked' : ''}> Marketing</label></div>` +
      '<div class="ish-cookie-actions">' +
      (manage ? '<button type="button" data-consent="save">Save preferences</button>' : '<button type="button" data-consent="accept">Accept all</button><button type="button" data-consent="reject">Reject non-essential</button><button type="button" data-consent="manage">Manage preferences</button>') +
      (manage ? '<button type="button" data-consent="back">Back</button>' : '') + '</div>';
    if (manage) banner.querySelector('.ish-cookie-preferences').hidden = false;
  }

  consentDefaults();
  const choice = storedChoice();
  if (choice) updateConsent(choice);
  else document.addEventListener('DOMContentLoaded', function () { showBanner(false); }, { once: true });

  document.addEventListener('click', function (event) {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const consentButton = target.closest('[data-consent]');
    if (consentButton) {
      const action = consentButton.dataset.consent;
      const banner = document.getElementById('ish-cookie-banner');
      if (action === 'accept') saveChoice(true, true);
      else if (action === 'reject') saveChoice(false, false);
      else if (action === 'manage') showBanner(true);
      else if (action === 'back') showBanner(false);
      else if (action === 'save' && banner) {
        saveChoice(banner.querySelector('[name="analytics"]').checked, banner.querySelector('[name="marketing"]').checked);
      }
      return;
    }
    if (target.closest('[data-li-feed-load]')) {
      loadLinkedInFeed();
      return;
    }
    if (target.closest('[data-li-map-load]')) {
      loadLocatorMap();
      return;
    }
    if (target.closest('[data-cookie-settings]')) {
      event.preventDefault();
      showBanner(true);
      document.getElementById('ish-cookie-banner')?.querySelector('[data-consent="save"]')?.focus();
      return;
    }
    const phone = target.closest('a[href^="tel:"]');
    const email = target.closest('a[href^="mailto:"]');
    const whatsapp = target.closest('a[href^="https://wa.me/"]');
    const propertyLink = target.closest('[data-listing-card] a, .ish-property-card a');
    if (phone) pushEvent('phone_click');
    if (email) pushEvent('email_click');
    if (whatsapp) pushEvent('whatsapp_click');
    if (propertyLink) pushEvent('listing_card_click', { listing_slug: new URL(propertyLink.href).searchParams.get('slug') || '' });
    if (target.closest('#google-reviews, .google-reviews-widget')) pushEvent('review_widget_click');
    if (target.closest('[data-property-enquire-link]')) pushEvent('property_enquiry_click');
  });

  document.addEventListener('DOMContentLoaded', function () {
    if (!config || !config.business) {
      console.error('Public business configuration is missing.');
      return;
    }
    {
      const business = config.business;
      const message = 'Hello ISH Properties, I would like to make an enquiry.';
      const whatsapp = document.createElement('a');
      whatsapp.className = 'ish-whatsapp-float';
      whatsapp.href = business.whatsappBase + '?text=' + encodeURIComponent(message);
      whatsapp.target = '_blank';
      whatsapp.rel = 'noopener noreferrer';
      whatsapp.setAttribute('aria-label', 'Chat with us on WhatsApp');
      whatsapp.title = 'Chat with us on WhatsApp';
      whatsapp.innerHTML = '<svg viewBox="0 0 32 32" aria-hidden="true"><path fill="currentColor" d="M16 3C8.83 3 3 8.82 3 15.98c0 2.3.61 4.55 1.77 6.54L3 29l6.65-1.74A13 13 0 1 0 16 3zm0 23.65c-1.97 0-3.9-.53-5.58-1.53l-.4-.24-3.95 1.04 1.05-3.85-.26-.4A10.58 10.58 0 1 1 16 26.65zm5.81-7.93c-.32-.16-1.9-.94-2.2-1.05-.3-.1-.51-.16-.73.16-.21.32-.83 1.05-1.02 1.27-.19.21-.38.24-.7.08-.32-.16-1.36-.5-2.6-1.6-.97-.86-1.62-1.92-1.81-2.24-.19-.32-.02-.49.14-.65.14-.14.32-.38.48-.57.16-.19.21-.32.32-.54.1-.21.05-.4-.03-.56-.08-.16-.73-1.76-1-2.4-.26-.63-.53-.54-.73-.55h-.62c-.21 0-.56.08-.86.4-.3.32-1.13 1.1-1.13 2.7s1.16 3.13 1.32 3.35c.16.21 2.28 3.48 5.52 4.88.77.33 1.37.53 1.84.68.77.24 1.47.2 2.03.12.62-.1 1.9-.78 2.17-1.54.27-.75.27-1.4.19-1.53-.08-.14-.3-.22-.62-.38z"/></svg>';
      document.body.appendChild(whatsapp);
      document.body.classList.toggle('ish-property-page', Boolean(document.querySelector('[data-property-page]')));
      document.querySelectorAll('footer').forEach(function (footer) {
        if (footer.querySelector('[data-cookie-settings]')) return;
        const contactList = footer.querySelector('.contact-list');
        if (contactList && !contactList.querySelector('[data-business-email]')) {
          const email = document.createElement('div');
          email.className = 'list-info';
          email.innerHTML = '<span>Email: </span><a data-business-email></a>';
          email.querySelector('a').href = 'mailto:' + business.email;
          email.querySelector('a').textContent = business.email;
          contactList.appendChild(email);
        }
        if (contactList && !contactList.querySelector('[data-call-us], a[href^="tel:"]')) {
          const call = document.createElement('div');
          call.className = 'list-info';
          call.innerHTML = '<span>Call us: </span><a data-call-us></a>';
          call.querySelector('a').href = 'tel:' + business.phoneLink;
          call.querySelector('a').textContent = business.phoneDisplay;
          contactList.appendChild(call);
        }
        const links = document.createElement('nav');
        links.className = 'ish-legal-footer-links';
        links.setAttribute('aria-label', 'Legal and cookie settings');
        links.innerHTML = '<a href="/privacy-policy/">Privacy Policy</a><a href="/terms-of-use/">Terms of Use</a><a href="/privacy-policy/#cookies" data-cookie-settings>Cookie Settings</a>';
        footer.appendChild(links);
      });
    }
  });
}());
