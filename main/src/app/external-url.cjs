'use strict';
/**
 * Links the app hands to the system browser (shell:openExternal). Only https: URLs without credentials pass; http:,
 * file:, javascript: and the rest are refused, so a link in a model answer or in game data cannot open anything else.
 */
function safeExternalUrl(url) {
  if (typeof url !== 'string' || !/^https:\/\//i.test(url) || /[\s\\]/.test(url)) return '';
  const target = URL.parse(url);
  return target && target.protocol === 'https:' && !target.username && !target.password ? target.href : '';
}

module.exports = { safeExternalUrl };
