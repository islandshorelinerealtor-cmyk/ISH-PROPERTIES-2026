(() => {
  const sidebar = document.querySelector('.sidebar');
  const menuToggle = document.getElementById('menu-toggle');
  const backdrop = document.querySelector('.sidebar-backdrop');
  const viewTitle = document.getElementById('view-title');
  const breadcrumb = document.getElementById('breadcrumb-current');
  const description = document.getElementById('page-description');

  if (!sidebar || !menuToggle || !backdrop) return;

  const descriptions = {
    Overview: 'Your website content and activity at a glance.',
    'Home page': 'Manage the content shown on your home page.',
    'About page': 'Manage your company story and profile.',
    'Site settings': 'Manage your website details and contact information.',
    Listings: 'Manage property listings and their publication status.',
    'Blog posts': 'Manage articles and updates for your website.',
    Citizenship: 'Manage citizenship programme pages.',
    Residency: 'Manage residency programme pages.',
    'Media library': 'Manage images and documents used across the website.',
    Enquiries: 'Review and follow up on messages from prospective clients.',
    'Google reviews': 'Manage the reviews displayed on your website.',
    'SEO & redirects': 'Manage search settings and website redirects.',
    'Admin access': 'Review how administrator access is configured.',
    'Activity log': 'Review recent changes made by administrators.',
    Brochures: 'Manage brochures available to website visitors.',
    'Upload brochure': 'Add a brochure to the website library.',
    'Edit brochure': 'Update brochure details and availability.'
  };

  function updateHeader() {
    if (!viewTitle) return;
    const currentTitle = viewTitle.textContent.trim();
    if (breadcrumb) breadcrumb.textContent = currentTitle;
    if (description) description.textContent = descriptions[currentTitle] || 'Manage your website content and settings.';
  }

  function closeMenu(restoreFocus) {
    sidebar.classList.remove('open');
    document.body.classList.remove('admin-menu-open');
    backdrop.hidden = true;
    menuToggle.setAttribute('aria-expanded', 'false');
    menuToggle.setAttribute('aria-label', 'Open menu');
    if (restoreFocus) menuToggle.focus();
  }

  function openMenu() {
    sidebar.classList.add('open');
    document.body.classList.add('admin-menu-open');
    backdrop.hidden = false;
    menuToggle.setAttribute('aria-expanded', 'true');
    menuToggle.setAttribute('aria-label', 'Close menu');
    const firstItem = sidebar.querySelector('nav button:not([hidden])');
    if (firstItem) firstItem.focus();
  }

  menuToggle.addEventListener('click', event => {
    event.stopImmediatePropagation();
    if (sidebar.classList.contains('open')) closeMenu(true);
    else openMenu();
  }, true);
  backdrop.addEventListener('click', () => closeMenu(true));
  sidebar.querySelector('nav')?.addEventListener('click', event => {
    if (event.target.closest('button[data-view]')) closeMenu(false);
  });
  document.addEventListener('keydown', event => {
    if (!sidebar.classList.contains('open')) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu(true);
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = [...sidebar.querySelectorAll('a[href], button:not([disabled]):not([hidden]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
      .filter(element => element.getClientRects().length);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  new MutationObserver(() => {
    if (!sidebar.classList.contains('open') && !backdrop.hidden) closeMenu(false);
  }).observe(sidebar, { attributes: true, attributeFilter: ['class'] });

  const desktopViewport = window.matchMedia('(min-width: 1024px)');
  desktopViewport.addEventListener?.('change', event => {
    if (event.matches) closeMenu(false);
  });
  if (viewTitle && !window.SupabaseDashboardRouter) {
    updateHeader();
    new MutationObserver(updateHeader).observe(viewTitle, { childList: true, characterData: true, subtree: true });
  }
})();
