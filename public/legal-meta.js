(function () {
  'use strict';
  var I18N = window.BarnyardI18n;
  if (!I18N) return;
  var lang = document.documentElement.lang === 'es' ? 'es' : 'en';
  I18N.setLang(lang);
  document.querySelectorAll('meta[name="description"][data-i18n-content]').forEach(function (el) {
    el.setAttribute('content', I18N.t(el.getAttribute('data-i18n-content')));
  });
})();