(function () {
  'use strict';

  const closeTimers = new WeakMap();
  const desktopHover = window.matchMedia('(hover: hover) and (pointer: fine)');

  function clearClose(item) {
    const timer = closeTimers.get(item);
    if (timer) window.clearTimeout(timer);
    closeTimers.delete(item);
  }

  function closeBranch(item) {
    clearClose(item);
    delete item.dataset.ishFocusOpen;
    item.querySelectorAll('li.dropdown').forEach(function (child) {
      clearClose(child);
      child.classList.remove('is-open');
      const childLink = child.querySelector(':scope > a[aria-haspopup="true"]');
      if (childLink) childLink.setAttribute('aria-expanded', 'false');
      const childButton = child.querySelector(':scope > .dropdown-btn');
      if (childButton) {
        childButton.classList.remove('active');
        childButton.setAttribute('aria-expanded', 'false');
      }
      const childSubmenu = child.querySelector(':scope > ul');
      if (childSubmenu) childSubmenu.hidden = true;
    });
    item.classList.remove('is-open');
    const button = item.querySelector(':scope > .dropdown-btn');
    if (button) {
      button.classList.remove('active');
      button.setAttribute('aria-expanded', 'false');
    }
    const link = item.querySelector(':scope > a[aria-haspopup="true"]');
    if (link) link.setAttribute('aria-expanded', 'false');
    const submenu = item.querySelector(':scope > ul');
    if (submenu) submenu.hidden = true;
  }

  function openBranch(item) {
    clearClose(item);
    item.classList.remove('is-escape-closed');
    item.classList.add('is-open');
    const link = item.querySelector(':scope > a[aria-haspopup="true"]');
    if (link) link.setAttribute('aria-expanded', 'true');
    const button = item.querySelector(':scope > .dropdown-btn');
    if (button) {
      button.classList.add('active');
      button.setAttribute('aria-expanded', 'true');
    }
    const submenu = item.querySelector(':scope > ul');
    if (submenu) submenu.hidden = false;
  }

  function scheduleClose(item) {
    if (!desktopHover.matches || item.contains(document.activeElement)) return;
    clearClose(item);
    closeTimers.set(item, window.setTimeout(function () {
      if (!item.matches(':hover') && !item.contains(document.activeElement)) closeBranch(item);
    }, 120));
  }

  function updateFlyouts(root) {
    if (!root || !desktopHover.matches) return;
    root.querySelectorAll('li.dropdown > ul').forEach(function (submenu) {
      submenu.classList.remove('from-right');
      if (submenu.parentElement.parentElement.closest('.mobile-menu')) return;
      const bounds = submenu.getBoundingClientRect();
      if (bounds.right > window.innerWidth) submenu.classList.add('from-right');
    });
  }

  document.addEventListener('click', function (event) {
    const target = event.target instanceof Element ? event.target : null;
    const link = target && target.closest('a[aria-haspopup="true"]');
    if (link) {
      event.preventDefault();
      const item = link.parentElement;
      const opening = !item.classList.contains('is-open');
      item.parentElement.querySelectorAll(':scope > li.dropdown.is-open').forEach(function (sibling) {
        if (sibling !== item) closeBranch(sibling);
      });
      if (opening || item.dataset.ishFocusOpen === 'true') openBranch(item);
      else closeBranch(item);
      delete item.dataset.ishFocusOpen;
      updateFlyouts(item.closest('.navigation'));
      return;
    }

    const toggle = target && target.closest('.mobile-menu li.dropdown > .dropdown-btn');
    if (!toggle) {
      if (!target || !target.closest('.main-menu .navigation, .mobile-menu .navigation')) {
        document.querySelectorAll('.main-menu .navigation li.dropdown.is-open, .mobile-menu .navigation li.dropdown.is-open').forEach(closeBranch);
      }
      return;
    }
    const item = toggle.parentElement;
    const focusOpened = item.dataset.ishFocusOpen === 'true';
    delete item.dataset.ishFocusOpen;
    const opening = !item.classList.contains('is-open');
    if (opening || focusOpened) {
      item.parentElement.querySelectorAll(':scope > li.dropdown').forEach(function (sibling) {
        if (sibling !== item) {
          if (sibling.classList.contains('is-open')) closeBranch(sibling);
        }
      });
      openBranch(item);
    } else {
      closeBranch(item);
    }
  }, true);

  document.addEventListener('keydown', function (event) {
    const target = event.target instanceof Element ? event.target : null;
    const mobileToggle = target && target.closest('.mobile-menu li.dropdown > .dropdown-btn');
    if (mobileToggle && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      mobileToggle.click();
      return;
    }
    if (event.key === 'Escape') {
      const item = (target && target.closest('.mobile-menu li.dropdown, .main-menu .navigation li.dropdown'))
        || document.querySelector('.mobile-menu li.dropdown.is-open, .main-menu .navigation li.dropdown.is-open');
      if (item) {
        event.preventDefault();
        closeBranch(item);
        item.classList.add('is-escape-closed');
        const link = item.querySelector(':scope > a[aria-haspopup="true"]');
        if (link) link.focus();
        return;
      }
    }
    if (!target) return;
    const link = target.closest('a[aria-haspopup="true"]');
    if (!link) return;
    const item = link.parentElement;
    if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) {
      event.preventDefault();
      if (item.classList.contains('is-open')) closeBranch(item);
      else openBranch(item);
      updateFlyouts(item.closest('.navigation'));
    }
  });

  document.addEventListener('focusin', function (event) {
    const target = event.target instanceof Element ? event.target : null;
    let item = target && target.closest('li.dropdown');
    while (item) {
      if (!item.classList.contains('is-escape-closed')) {
        openBranch(item);
        item.dataset.ishFocusOpen = 'true';
      }
      item = item.parentElement.closest('li.dropdown');
    }
    if (target) updateFlyouts(target.closest('.navigation'));
  });

  document.addEventListener('focusout', function (event) {
    const target = event.target instanceof Element ? event.target : null;
    const item = target && target.closest('li.dropdown');
    if (item && !item.contains(event.relatedTarget)) scheduleClose(item);
  });

  document.addEventListener('pointerover', function (event) {
    if (!desktopHover.matches) return;
    const target = event.target instanceof Element ? event.target : null;
    const item = target && target.closest('.main-menu .navigation li.dropdown');
    if (!item) return;
    openBranch(item);
    updateFlyouts(item.closest('.navigation'));
  });

  document.addEventListener('pointerout', function (event) {
    if (!desktopHover.matches) return;
    const target = event.target instanceof Element ? event.target : null;
    const item = target && target.closest('.main-menu .navigation li.dropdown');
    if (!item || item.contains(event.relatedTarget)) return;
    scheduleClose(item);
  });

  document.addEventListener('click', function (event) {
    if (event.target.closest('.ish-enquiry-form')) return;
    const share = event.target.closest('[data-share-property]');
    const copy = event.target.closest('[data-copy-property]');
    if (!share && !copy) return;
    const status = event.target.closest('.ish-share-box').querySelector('[role="status"]');
    if (share && navigator.share) {
      navigator.share({ title: document.title, url: window.location.href }).catch(function (error) {
        if (error.name !== 'AbortError') status.textContent = 'Sharing is not available right now.';
      });
    } else if (navigator.clipboard) {
      navigator.clipboard.writeText(window.location.href).then(function () {
        status.textContent = 'Link copied.';
      }).catch(function () {
        status.textContent = 'Could not copy the link.';
      });
    } else {
      status.textContent = 'Sharing is not available in this browser.';
    }
  });

  document.addEventListener('DOMContentLoaded', function () {
    document.querySelectorAll('.main-footer .footer-bottom .copyright-text').forEach(function (copyright) {
      if (copyright.parentElement.querySelector('[data-footer-brochures-link]')) return;
      if (copyright.closest('.main-footer').querySelector('a[href="/brochures/"]')) return;
      const separator = document.createTextNode(' · ');
      const link = document.createElement('a');
      link.href = '/brochures/';
      link.textContent = 'Brochures';
      link.dataset.footerBrochuresLink = 'true';
      copyright.append(separator, link);
    });
    document.querySelectorAll('.mobile-menu li.dropdown > .dropdown-btn').forEach(function (button) {
      button.setAttribute('role', 'button');
      button.setAttribute('tabindex', '0');
      button.setAttribute('aria-expanded', 'false');
    });
    document.querySelectorAll('.main-menu .navigation').forEach(updateFlyouts);
    window.addEventListener('resize', function () {
      document.querySelectorAll('.main-menu .navigation').forEach(updateFlyouts);
    });

    const word = document.querySelector('.ish-typewriter-word');
    const cursor = document.querySelector('.ish-typewriter-cursor');
    if (!word) return;
    const words = (word.dataset.words || 'Property|Investments|Citizenship|Luxury').split('|');
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      word.textContent = words[0];
      if (cursor) cursor.hidden = true;
      return;
    }
    let wordIndex = 0;
    let characterIndex = words[0].length;
    let deleting = false;
    const animateWord = function () {
      const current = words[wordIndex];
      if (!deleting && characterIndex < current.length) {
        characterIndex += 1;
        word.textContent = current.slice(0, characterIndex);
        window.setTimeout(animateWord, 85);
        return;
      }
      if (!deleting) {
        deleting = true;
        window.setTimeout(animateWord, 1500);
        return;
      }
      if (characterIndex > 0) {
        characterIndex -= 1;
        word.textContent = current.slice(0, characterIndex);
        window.setTimeout(animateWord, 55);
        return;
      }
      wordIndex = (wordIndex + 1) % words.length;
      deleting = false;
      window.setTimeout(animateWord, 180);
    };
    window.setTimeout(animateWord, 1500);
  });
}());
