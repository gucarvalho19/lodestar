'use strict';
// Start screen: the Lodestar mark and name on a dark card, in the colours of the interface (ui/src/index.css).
// No file and no font from outside: the page is one data: URL and uses the system font.

const MARK = `
<svg class="mark" viewBox="0 0 48 48" aria-hidden="true">
  <circle class="ring" cx="24" cy="24" r="21" fill="none" stroke="#7fd3e6" stroke-width="1" opacity=".28"/>
  <path class="star" d="M24 4 27.6 20.4 44 24 27.6 27.6 24 44 20.4 27.6 4 24 20.4 20.4Z" fill="#7fd3e6"/>
</svg>`;

// Without "go" it is the still frame; with "go", the name animation; "out" fades the window away.
function splashHtml(o = {}) {
  const W = o.width ?? 520;
  const H = o.height ?? 330;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box}
html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden;background:transparent;-webkit-user-select:none;cursor:default}
body{display:flex;align-items:center;justify-content:center;font-family:"Segoe UI Variable Display","Segoe UI",system-ui,sans-serif}
.card{display:flex;flex-direction:column;align-items:center;gap:18px;width:340px;padding:40px 32px 34px;border-radius:16px;background:#0f1216;border:1px solid #262b33;box-shadow:0 18px 48px rgba(0,0,0,.45)}
.mark{width:56px;height:56px;overflow:visible}
.star,.ring{transform-box:fill-box;transform-origin:50% 50%}
.title{font-size:22px;font-weight:600;letter-spacing:-.01em;color:#e8eaee;opacity:.001}
.bar{width:120px;height:2px;border-radius:2px;background:#262b33;overflow:hidden}
.bar i{display:block;width:40%;height:100%;border-radius:2px;background:#7fd3e6;animation:slide 1.1s ease-in-out infinite}
body.go .star{animation:turn 1s cubic-bezier(.2,.8,.2,1)}
body.go .ring{animation:ring 1.4s ease-out}
body.go .title{animation:title .6s .15s cubic-bezier(.2,.8,.2,1) forwards}
body.out{animation:out .32s ease-in forwards}
@keyframes slide{0%{transform:translateX(-110%)}100%{transform:translateX(260%)}}
@keyframes turn{from{transform:rotate(-90deg) scale(.6)}to{transform:none}}
@keyframes ring{0%{transform:scale(.6);opacity:.6}100%{transform:scale(1.25);opacity:0}}
@keyframes title{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@keyframes out{to{opacity:0}}
@media (prefers-reduced-motion:reduce){*{animation-duration:.01s!important}}
</style></head><body><div class="card">${MARK}<div class="title">Lodestar</div><div class="bar"><i></i></div></div></body></html>`;
}

module.exports = { splashHtml };
