'use strict';

function looksLikeItem(text) {
  return (/^Item Class: /m.test(text) && /^Rarity: /m.test(text)) || (/^Classe do Item: /m.test(text) && /^Raridade: /m.test(text));
}

function isPtItem(text) {
  return /^Classe do Item: /m.test(text);
}

Object.assign(exports, { looksLikeItem, isPtItem });
