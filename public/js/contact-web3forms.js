(function () {
  'use strict';

  const ENDPOINT = 'https://api.web3forms.com/submit';
  document.querySelectorAll('form[data-web3forms]').forEach(function (form) {
    const phoneInput = form.querySelector('input[name="phone"]');
    const formFields = Array.from(form.querySelectorAll('input:not([type="checkbox"]):not([type="hidden"]):not(.ish-honeypot), textarea'));

    function validateField(field) {
      const error = field.closest('label')?.querySelector('[data-field-error]');
      if (!error) return field.checkValidity();
      const validity = field.validity;
      let message = '';
      if (validity.valueMissing) {
        message = field.name === 'email' ? 'Please enter your email address.'
          : field.name === 'phone' ? 'Please enter your phone number.'
            : field.name === 'message' ? 'Please enter a message.'
              : 'Please enter your name.';
      } else if (validity.typeMismatch) {
        message = 'Please enter a valid email address.';
      } else if (!validity.valid) {
        message = 'Please check this field.';
      }
      error.textContent = message;
      field.setAttribute('aria-invalid', message ? 'true' : 'false');
      field.classList.toggle('is-invalid', Boolean(message));
      return !message;
    }

    function validateConsent() {
      const consent = form.querySelector('input[name="privacyConsent"]');
      const error = form.querySelector('[data-consent-error]');
      if (!consent || !error) return true;
      const invalid = consent.required && !consent.checked;
      error.textContent = invalid ? 'Please accept the privacy policy to continue' : '';
      consent.setAttribute('aria-invalid', invalid ? 'true' : 'false');
      consent.classList.toggle('is-invalid', invalid);
      return !invalid;
    }

    formFields.forEach(function (field) {
      field.addEventListener('blur', function () { validateField(field); });
      field.addEventListener('input', function () {
        if (field.getAttribute('aria-invalid') === 'true') validateField(field);
      });
    });
    const consentInput = form.querySelector('input[name="privacyConsent"]');
    if (consentInput) consentInput.addEventListener('change', validateConsent);

    if (phoneInput && form.hasAttribute('data-property-enquiry')) {
      phoneInput.addEventListener('input', function () {
        phoneInput.setCustomValidity('');
      });
    }

    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      const fieldsValid = formFields.map(validateField).every(Boolean);
      const consentValid = validateConsent();
      if (!fieldsValid || !consentValid) {
        form.querySelector('[aria-invalid="true"]')?.focus();
        return;
      }
      if (form.dataset.submitting === 'true') return;

      const button = form.querySelector('button[type="submit"]');
      const feedback = form.querySelector('[role="status"]');
      if (!button || !feedback) return;

      const originalText = button.textContent;
      form.dataset.submitting = 'true';
      button.disabled = true;
      button.textContent = 'Sending...';
      feedback.textContent = '';
      feedback.classList.remove('is-success', 'is-error');

      try {
        const formData = new FormData(form);
        const accessKey = window.ISH_SITE_CONFIG?.integrations?.web3formsAccessKey;
        if (!accessKey) throw new Error('Web3Forms is not configured.');
        formData.set('access_key', accessKey);
        formData.set('subject', form.dataset.propertyTitle
          ? 'Property enquiry: ' + form.dataset.propertyTitle
          : formData.get('subject') || 'New message from ' + (window.ISH_SITE_CONFIG?.brand?.name || 'Island Shoreline Ltd') + ' website');
        formData.set('from_name', (window.ISH_SITE_CONFIG?.brand?.name || 'Island Shoreline Ltd') + ' Website');
        if (form.hasAttribute('data-property-enquiry')) {
          const phone = String(formData.get('phone') || '').replace(/[^\d+]/g, '');
          if (!/^\+?[1-9]\d{6,14}$/.test(phone)) {
            phoneInput.setCustomValidity('Enter a valid phone number, including the country code if needed.');
            phoneInput.reportValidity();
            throw new Error('Enter a valid phone number.');
          }
          phoneInput.setCustomValidity('');
          formData.set('property_title', form.dataset.propertyTitle || '');
          formData.set('property_url', window.location.href);
          formData.set('property_price', form.dataset.propertyPrice || 'Call for price');
          formData.set('property_slug', form.dataset.propertySlug || '');
          formData.set('message', formData.get('message') || '');
        }

        const response = await fetch(ENDPOINT, { method: 'POST', body: formData });
        const data = await response.json();
        if (!response.ok || !data.success) {
          throw new Error('Something went wrong. Please try again.');
        }

        if (form.hasAttribute('data-property-enquiry')) {
          const slug = form.dataset.propertySlug || '';
          const title = form.dataset.propertyTitle || 'this property';
          const brandName = window.ISH_SITE_CONFIG?.brand?.name || 'Island Shoreline Ltd';
          const whatsapp = window.ISH_SITE_CONFIG.business.whatsappBase + '?text=' +
            encodeURIComponent('Hello ' + brandName + ', I am interested in ' + title + ' (' + window.location.href + '). Please send me more details.');
          const thanks = document.createElement('section');
          thanks.className = 'ish-form-success';
          thanks.setAttribute('aria-live', 'polite');
          const heading = document.createElement('h2');
          heading.textContent = 'Thank you. We will get back to you shortly.';
          heading.tabIndex = -1;
          const link = document.createElement('a');
          link.className = 'theme-btn btn-style-one';
          link.href = whatsapp;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.textContent = 'Chat on WhatsApp instead';
          thanks.append(heading, link);
          form.replaceWith(thanks);
          heading.focus();
          if (typeof window.ishTrackClick === 'function') window.ishTrackClick('enquiry_submit', { property_slug: slug });
        } else {
          feedback.textContent = 'Thank you. Your message has been sent.';
          feedback.classList.add('is-success');
          form.reset();
          feedback.focus();
          if (typeof window.ishTrackClick === 'function') window.ishTrackClick('contact_form_success');
        }
      } catch (error) {
        feedback.textContent = form.hasAttribute('data-property-enquiry')
          ? 'Something went wrong. Please try again or contact us on WhatsApp.'
          : 'Something went wrong. Please try again.';
        feedback.classList.add('is-error');
      } finally {
        form.dataset.submitting = 'false';
        if (button.isConnected) {
          button.disabled = false;
          button.textContent = originalText;
        }
      }
    });
  });
}());
