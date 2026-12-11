'use strict';

/*
  Minimal i18n. Locale files (locales/<code>.js) call I18N.add(code, dict).
  Values are strings with {placeholders} or plural objects keyed by
  Intl.PluralRules categories ({one, few, many, other}) selected by {n}.
  HTML uses data-i18n (text), data-i18n-title and data-i18n-placeholder.
*/
(function () {
  const locales = {};
  let lang = 'en';
  let rules = new Intl.PluralRules('en');

  const LANGUAGES = [
    ['en', 'English'],
    ['de', 'Deutsch'],
    ['fr', 'Français'],
    ['it', 'Italiano'],
    ['es', 'Español'],
    ['pt', 'Português'],
    ['cs', 'Čeština'],
    ['pl', 'Polski'],
    ['hu', 'Magyar'],
    ['el', 'Ελληνικά'],
    ['sv', 'Svenska'],
    ['nb', 'Norsk (bokmål)'],
    ['da', 'Dansk']
  ];

  function add(code, dict) {
    locales[code] = dict;
  }

  function lookup(key) {
    const d = locales[lang];
    if (d && Object.prototype.hasOwnProperty.call(d, key)) return d[key];
    if (locales.en && Object.prototype.hasOwnProperty.call(locales.en, key)) return locales.en[key];
    return key;
  }

  function T(key, params = {}) {
    let v = lookup(key);
    if (v && typeof v === 'object') {
      const form = rules.select(Number(params.n) || 0);
      v = v[form] ?? v.other ?? Object.values(v)[0];
    }
    return String(v).replace(/\{(\w+)\}/g, (m, k) => (params[k] !== undefined ? params[k] : m));
  }

  function apply(root = document) {
    root.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = T(el.dataset.i18n);
    });
    root.querySelectorAll('[data-i18n-title]').forEach((el) => {
      el.title = T(el.dataset.i18nTitle);
    });
    root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      el.placeholder = T(el.dataset.i18nPlaceholder);
    });
    document.documentElement.lang = lang;
  }

  function setLang(code) {
    lang = locales[code] ? code : 'en';
    rules = new Intl.PluralRules(lang);
    apply();
    return lang;
  }

  window.I18N = {
    add,
    T,
    apply,
    setLang,
    get lang() {
      return lang;
    },
    languages: LANGUAGES.filter(([code]) => code === 'en' || true)
  };
  window.T = T;
})();
