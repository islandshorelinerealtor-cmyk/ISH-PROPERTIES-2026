(function () {
  'use strict';

  const section = document.querySelector('.ish-success-story');
  if (!section) return;

  const numbers = [...section.querySelectorAll('.ish-count-number')];
  let hasRun = false;

  function setFinalValues() {
    numbers.forEach(function (number) {
      const target = Number(number.dataset.target || 0);
      number.textContent = `${target}${number.dataset.suffix || ''}`;
    });
  }

  function animateNumber(number) {
    const target = Number(number.dataset.target || 0);
    const suffix = number.dataset.suffix || '';
    const duration = 1800;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) {
      number.textContent = `${target}${suffix}`;
      return;
    }

    const startedAt = performance.now();
    function update(now) {
      const progress = Math.min((now - startedAt) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      const value = Math.round(target * eased);
      number.textContent = `${value}${suffix}`;
      if (progress < 1) requestAnimationFrame(update);
      else number.textContent = `${target}${suffix}`;
    }
    requestAnimationFrame(update);
  }

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    setFinalValues();
    return;
  }

  if (!('IntersectionObserver' in window)) {
    numbers.forEach(animateNumber);
    return;
  }

  const observer = new IntersectionObserver(function (entries) {
    if (hasRun || !entries[0].isIntersecting) return;
    hasRun = true;
    numbers.forEach(animateNumber);
    observer.disconnect();
    window.removeEventListener('scroll', checkVisibility);
    document.removeEventListener('scroll', checkVisibility, true);
  }, { threshold: 0.4 });

  function checkVisibility() {
    if (hasRun) return;
    const rect = section.getBoundingClientRect();
    const visible = Math.max(0, Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0));
    if (rect.height > 0 && visible / rect.height >= 0.4) {
      hasRun = true;
      numbers.forEach(animateNumber);
      observer.disconnect();
      window.removeEventListener('scroll', checkVisibility);
      document.removeEventListener('scroll', checkVisibility, true);
    }
  }

  observer.observe(section);
  window.addEventListener('scroll', checkVisibility, { passive: true });
  document.addEventListener('scroll', checkVisibility, true);
  window.requestAnimationFrame(checkVisibility);
}());
