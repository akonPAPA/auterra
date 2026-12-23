/* AUTERRA guest portal — client-side form handling. No dependencies, no tracking. */
(function () {
  'use strict';

  var form = document.getElementById('guest-form');
  var formView = document.getElementById('form-view');
  var successView = document.getElementById('success-view');
  var submitButton = document.getElementById('submit-button');
  var submitLabel = submitButton.querySelector('.submit-button__label');
  var statusBox = document.getElementById('form-status');
  var anotherButton = document.getElementById('register-another');

  var FIELD_ORDER = ['email', 'company', 'position', 'phone', 'consent'];
  var EMAIL_RE = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/u;
  var PHONE_CHARS_RE = /^\+?[\d\s().-]+$/;
  var DEFAULT_LABEL = submitLabel.textContent;
  var wisprMeta = document.querySelector('meta[name="auterra-wispr-session"]');
  var WISPR_SESSION = wisprMeta ? wisprMeta.content : '';

  function cleanText(value) {
    return typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '';
  }

  function normalizedPhone(value) {
    if (typeof value !== 'string') return '';
    var trimmed = value.trim();
    if (!PHONE_CHARS_RE.test(trimmed)) return '';
    var plus = trimmed.charAt(0) === '+' ? '+' : '';
    return plus + trimmed.replace(/\D/gu, '');
  }

  function validate(values) {
    var errors = {};
    if (!values.email) errors.email = 'Укажите email.';
    else if (values.email.length > 254 || !EMAIL_RE.test(values.email)) errors.email = 'Проверьте email — например, name@company.kz.';

    if (!values.company) errors.company = 'Укажите название компании.';
    else if (values.company.length > 120) errors.company = 'Не более 120 символов.';

    if (!values.position) errors.position = 'Укажите должность.';
    else if (values.position.length > 100) errors.position = 'Не более 100 символов.';

    if (!values.phone) errors.phone = 'Укажите номер телефона.';
    else {
      var plain = normalizedPhone(values.phoneInput);
      var digits = plain.replace(/\D/gu, '');
      if (!plain || digits.length < 10 || digits.length > 15) errors.phone = 'Проверьте номер: нужно от 10 до 15 цифр.';
    }

    if (!values.consent) errors.consent = 'Нужно согласие на обработку персональных данных.';
    return errors;
  }

  function setFieldError(name, message) {
    var input = form.elements.namedItem(name);
    var errorNode = form.querySelector('[data-error-for="' + name + '"]');
    if (errorNode) errorNode.textContent = message || '';
    if (input && input.closest) {
      var field = input.closest('.field');
      if (field) field.classList.toggle('has-error', Boolean(message));
      if (message) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    }
  }

  function clearErrors() {
    FIELD_ORDER.forEach(function (name) { setFieldError(name, ''); });
    statusBox.textContent = '';
  }

  function showErrors(errors) {
    FIELD_ORDER.forEach(function (name) { setFieldError(name, errors[name] || ''); });
  }

  function focusFirstError(errors) {
    for (var i = 0; i < FIELD_ORDER.length; i++) {
      if (errors[FIELD_ORDER[i]]) {
        var input = form.elements.namedItem(FIELD_ORDER[i]);
        if (input && typeof input.focus === 'function') input.focus();
        return;
      }
    }
  }

  function readForm() {
    return {
      email: form.elements.email.value.trim().toLowerCase(),
      company: cleanText(form.elements.company.value),
      position: cleanText(form.elements.position.value),
      phoneInput: form.elements.phone.value,
      phone: normalizedPhone(form.elements.phone.value),
      consent: form.elements.consent.checked === true,
      website: form.elements.website.value,
      wisprSession: WISPR_SESSION
    };
  }

  function setLoading(loading) {
    form.classList.toggle('is-loading', loading);
    submitButton.disabled = loading;
    submitLabel.textContent = loading ? 'Подключаем…' : DEFAULT_LABEL;
    if (loading) form.setAttribute('aria-busy', 'true');
    else form.removeAttribute('aria-busy');
  }

  function showSuccess() {
    clearErrors();
    form.reset();
    formView.hidden = true;
    successView.hidden = false;
    successView.focus({ preventScroll: true });
    if (typeof window.scrollTo === 'function') window.scrollTo(0, 0);
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    if (form.classList.contains('is-loading')) return;

    var values = readForm();
    clearErrors();
    var errors = validate(values);
    if (Object.keys(errors).length > 0) {
      showErrors(errors);
      statusBox.textContent = 'Проверьте выделенные поля.';
      focusFirstError(errors);
      return;
    }

    setLoading(true);
    fetch('/api/leads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({
        email: values.email,
        company: values.company,
        position: values.position,
        phone: values.phoneInput.trim(),
        consent: values.consent,
        website: values.website,
        wispr_session: values.wisprSession
      })
    }).then(function (response) {
      return response.json().catch(function () { return null; }).then(function (body) {
        return { response: response, body: body };
      });
    }).then(function (result) {
      var response = result.response;
      var body = result.body;
      if (response.ok && body && body.ok) {
        if (typeof body.redirect_url === 'string' && body.redirect_url) {
          // WISPr hotspot: hand the browser back to the gateway's login_url.
          window.location.assign(body.redirect_url);
          return;
        }
        showSuccess();
        return;
      }
      if (response.status === 422 && body && body.errors) {
        showErrors(body.errors);
        statusBox.textContent = 'Проверьте выделенные поля.';
        focusFirstError(body.errors);
        return;
      }
      if (response.status === 429) {
        statusBox.textContent = 'Слишком много заявок подряд. Подождите немного и попробуйте снова.';
        return;
      }
      if (response.status === 409 && body && body.error === 'WISPR_SESSION_EXPIRED') {
        statusBox.textContent = 'Сессия подключения истекла. Переподключитесь к гостевой сети Wi‑Fi и заполните форму заново.';
        return;
      }
      statusBox.textContent = 'Не удалось отправить заявку. Попробуйте ещё раз.';
    }).catch(function () {
      statusBox.textContent = 'Нет связи с порталом. Проверьте, что вы всё ещё подключены к Wi‑Fi, и попробуйте снова.';
    }).then(function () {
      setLoading(false);
    });
  });

  // Clear the error of a field as soon as the guest starts correcting it.
  form.addEventListener('input', function (event) {
    var target = event.target;
    if (!target || !target.name || FIELD_ORDER.indexOf(target.name) === -1) return;
    setFieldError(target.name, '');
    if (!statusBox.textContent) return;
    var otherErrors = FIELD_ORDER.some(function (name) {
      var node = form.querySelector('[data-error-for="' + name + '"]');
      return Boolean(node && node.textContent);
    });
    if (!otherErrors) statusBox.textContent = '';
  });

  form.addEventListener('change', function (event) {
    if (event.target && event.target.name === 'consent') setFieldError('consent', '');
  });

  anotherButton.addEventListener('click', function () {
    clearErrors();
    form.reset();
    successView.hidden = true;
    formView.hidden = false;
    form.elements.email.focus();
  });
})();
