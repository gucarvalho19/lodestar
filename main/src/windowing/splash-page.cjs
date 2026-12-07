'use strict';
/**
 * Splash screen, in a TRANSPARENT window (no background: only the banner and the glow). Two moments:
 *  1. Still: the banner with the compass rose, as soon as the app starts.
 *  2. When the app finishes loading (class "go"): the rose spins, the name "LODESTAR" appears, the line draws itself
 *     and everything fades ("out") before the app opens.
 */
const fs = require('node:fs');
const path = require('node:path');

function fontBase64() {
  try {
    return fs.readFileSync(path.join(__dirname, 'splash', 'cinzel-600.woff2')).toString('base64');
  } catch {
    return '';
  }
}

const BANNER = `
<svg class="banner" viewBox="0 0 80 160" aria-hidden="true">
  <defs>
    <linearGradient id="cloth" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6a1b1b"/><stop offset="0.6" stop-color="#46100f"/><stop offset="1" stop-color="#2a0a0a"/></linearGradient>
    <linearGradient id="metal" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#6b4a30"/><stop offset="0.5" stop-color="#e2ad78"/><stop offset="1" stop-color="#6b4a30"/></linearGradient>
  </defs>
  <path d="M40 2 L36 10 L40 8 L44 10 Z" fill="url(#metal)"/>
  <rect x="6" y="14" width="68" height="4" rx="2" fill="url(#metal)"/>
  <circle cx="6" cy="16" r="3.2" fill="#b58355"/><circle cx="74" cy="16" r="3.2" fill="#b58355"/>
  <path d="M10 18 H70 V118 L64 126 L60 116 L54 140 L48 122 L40 152 L33 124 L26 138 L21 118 L15 128 L10 116 Z" fill="url(#cloth)" stroke="#8a3a2c" stroke-width="0.9"/>
  <path d="M10 18 H70 V30 H10 Z" fill="rgba(0,0,0,.25)"/>
  <g transform="translate(40 66)">
    <g class="spin" stroke="#e0a974" fill="none" stroke-width="1.2">
      <circle r="17" opacity=".8"/><circle r="9" opacity=".55"/>
      <path d="M0 -27 L4 -4 L0 0 L-4 -4 Z M0 27 L4 4 L0 0 L-4 4 Z M-27 0 L-4 -4 L0 0 L-4 4 Z M27 0 L4 -4 L0 0 L4 4 Z" fill="rgba(224,169,116,.3)"/>
      <path d="M-12 -12 L12 12 M12 -12 L-12 12" opacity=".6"/>
    </g>
  </g>
</svg>`;

/** Splash page. Without the "go" class it is the still frame (portable); with "go", the name animation. */
function splashHtml(o = {}) {
  const W = o.width ?? 520;
  const H = o.height ?? 330;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:Cinzel;font-weight:600;src:url(data:font/woff2;base64,${fontBase64()}) format('woff2')}
*{box-sizing:border-box}
html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden;background:transparent;-webkit-user-select:none;cursor:default}
body{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:Cinzel,Georgia,serif}
.glow{position:absolute;inset:0;background:radial-gradient(circle at 50% 38%,rgba(255,140,70,.30),rgba(200,90,40,.10) 28%,transparent 50%)}
.wrap{position:relative;display:flex;flex-direction:column;align-items:center}
.banner{width:92px;height:184px;transform-origin:50% 8%;overflow:visible;filter:drop-shadow(0 8px 16px rgba(0,0,0,.6))}
.title{margin-top:8px;font-size:34px;letter-spacing:.2em;color:#f3e7d3;text-shadow:0 0 5px rgba(0,0,0,.95),0 0 14px rgba(0,0,0,.9),0 3px 22px rgba(0,0,0,.8);white-space:nowrap;opacity:0;padding-left:.2em}
.rule{width:300px;height:2px;margin-top:12px;background:linear-gradient(90deg,transparent,#c2703c,#ff9b4a,#c2703c,transparent);box-shadow:0 0 8px rgba(0,0,0,.7);transform:scaleX(0)}
.spin{transform-box:fill-box;transform-origin:50% 50%}
body.go .glow{animation:pulse 1.6s ease-out}
body.go .banner{animation:sway 3.4s ease-in-out infinite}
body.go .spin{animation:spin 1.2s cubic-bezier(.3,.7,.2,1)}
body.go .title{animation:title 1s .25s cubic-bezier(.2,.8,.2,1) forwards}
body.go .rule{animation:rule .9s .6s cubic-bezier(.2,.8,.2,1) forwards}
body.out{animation:out .32s ease-in forwards}
@keyframes pulse{0%{filter:none}35%{filter:brightness(1.9)}100%{filter:none}}
@keyframes sway{0%,100%{transform:rotate(-1.2deg)}50%{transform:rotate(1.2deg)}}
@keyframes spin{from{transform:rotate(-200deg) scale(.55)}to{transform:none}}
@keyframes title{from{opacity:0;transform:translateY(10px);letter-spacing:.5em}to{opacity:1;transform:none;letter-spacing:.2em}}
@keyframes rule{to{transform:scaleX(1)}}
@keyframes out{to{opacity:0}}
</style></head><body><div class="glow"></div><div class="wrap">${BANNER}<div class="title">LODESTAR</div><div class="rule"></div></div></body></html>`;
}

module.exports = { splashHtml };
