'use strict';
let lang = 'pt-BR';

function setLang(l) {
  lang = l === 'en' ? 'en' : 'pt-BR';
}

function tr(pt, en) {
  return lang === 'en' ? en : pt;
}

module.exports = { setLang, tr, getLang: () => lang };
