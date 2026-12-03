export const VIEWER_CSS = `
:where(.xpdf-viewer){--xpdf-accent:#0a6cff;position:relative}
.xpdf-viewer{overflow:auto;background:var(--xpdf-bg,#e8e8ec);-webkit-overflow-scrolling:touch;outline:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;touch-action:pan-x pan-y;overscroll-behavior:contain}
.xpdf-viewer *{box-sizing:border-box}
.xpdf-pages{display:flex;flex-direction:column;align-items:center;padding:var(--xpdf-gap,16px);gap:var(--xpdf-gap,16px);width:max-content;min-width:100%}
.xpdf-row{display:flex;align-items:center;gap:var(--xpdf-gap,16px)}
.xpdf-page{position:relative;background:#fff;box-shadow:var(--xpdf-page-shadow,0 0 0 1px rgba(0,0,0,.04),0 1px 2px rgba(0,0,0,.1),0 6px 20px rgba(0,0,0,.07));flex:none}
.xpdf-canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.xpdf-canvas,.xpdf-detail{pointer-events:none}
.xpdf-detail{position:absolute;display:block}
.xpdf-highlight{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;mix-blend-mode:multiply;z-index:1}
.xpdf-viewer[data-page-theme=dark] .xpdf-page{background:#1b1b1d}
.xpdf-viewer[data-page-theme=dark] :is(.xpdf-canvas,.xpdf-detail,.xpdf-ghost){filter:invert(.89) hue-rotate(180deg)}
.xpdf-viewer[data-page-theme=dark] .xpdf-highlight{mix-blend-mode:screen;opacity:.75}
.xpdf-viewer[data-page-theme=sepia] .xpdf-page{background:#f6ecd9}
.xpdf-viewer[data-page-theme=sepia] :is(.xpdf-canvas,.xpdf-detail){mix-blend-mode:multiply}
.xpdf-layer{position:absolute;inset:0;pointer-events:none}
.xpdf-link-layer{z-index:3;overflow:hidden}
.xpdf-link-layer a{position:absolute;pointer-events:auto;cursor:pointer;border-radius:2px;-webkit-user-drag:none}
.xpdf-link-layer a:hover{background:color-mix(in srgb,var(--xpdf-accent) 10%,transparent)}
.xpdf-viewer:not([data-tool=select],[data-tool=pan]) :is(.xpdf-link-layer a,.xpdf-field){pointer-events:none}
.xpdf-form-layer{z-index:3}
.xpdf-field{position:absolute;margin:0;border:0;border-radius:2px;appearance:none;-webkit-appearance:none;background:color-mix(in srgb,var(--xpdf-accent) 8%,transparent);color:transparent;font-family:Helvetica,Arial,sans-serif;line-height:1.2;outline:none;pointer-events:auto;resize:none;overflow:hidden;user-select:text;-webkit-user-select:text;touch-action:auto;transition:background .12s}
.xpdf-field:is(button,select){cursor:pointer}
.xpdf-field:is(:disabled,:read-only:not(button,select)){background:none;cursor:default}
.xpdf-field:hover:not(:disabled){background:color-mix(in srgb,var(--xpdf-accent) 14%,transparent)}
.xpdf-field:focus-visible{box-shadow:0 0 0 2px var(--xpdf-accent)}
.xpdf-field:is(input,textarea):focus:not(:read-only){background:#fff;color:#111}
.xpdf-field option{color:#111;background:#fff}
select.xpdf-field[size]{overflow:auto}
select.xpdf-field[size]:focus{background:#fff;color:#111}
.xpdf-ui-layer{z-index:4}
.xpdf-ui-layer>svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.xpdf-sel-box{position:absolute;outline:1.5px solid var(--xpdf-accent);outline-offset:1px;border-radius:1px}
.xpdf-sel-box:not([data-mode=none]){pointer-events:auto;cursor:move;touch-action:none}
.xpdf-sel-box[data-mode=line]{outline-color:transparent}
.xpdf-handle{position:absolute;width:9px;height:9px;margin:-4.5px;border-radius:2.5px;background:#fff;box-shadow:0 0 0 1.5px var(--xpdf-accent),0 1px 3px rgba(0,0,0,.25);touch-action:none}
.xpdf-handle::after{content:"";position:absolute;inset:-6px}
.xpdf-handle[data-grip*=n]{top:-1px}.xpdf-handle[data-grip*=s]{top:calc(100% + 1px)}
.xpdf-handle[data-grip*=w]{left:-1px}.xpdf-handle[data-grip*=e]{left:calc(100% + 1px)}
.xpdf-handle:is([data-grip=n],[data-grip=s]){left:50%;cursor:ns-resize}
.xpdf-handle:is([data-grip=e],[data-grip=w]){top:50%;cursor:ew-resize}
.xpdf-handle:is([data-grip=nw],[data-grip=se]){cursor:nwse-resize}
.xpdf-handle:is([data-grip=ne],[data-grip=sw]){cursor:nesw-resize}
.xpdf-handle:is([data-grip=start],[data-grip=end]){border-radius:50%;cursor:grab}
.xpdf-small .xpdf-handle:is([data-grip=n],[data-grip=s],[data-grip=e],[data-grip=w]){display:none}
.xpdf-ghost{position:absolute}
.xpdf-viewer:not([data-page-theme=dark]) .xpdf-ghost{mix-blend-mode:multiply}
.xpdf-stamp-ghost{position:absolute;opacity:.75;display:grid;place-items:center;text-transform:uppercase;font:700 13px/1.1 sans-serif;color:#555}
div.xpdf-stamp-ghost{border:1.5px dashed #777;border-radius:4px}
.xpdf-edit-outline{position:absolute;outline:1px solid color-mix(in srgb,var(--xpdf-accent) 70%,transparent);outline-offset:2px;border-radius:2px;background:color-mix(in srgb,var(--xpdf-accent) 7%,transparent)}
.xpdf-pin{position:absolute}
.xpdf-pin::after{content:"";position:absolute;left:0;top:0;width:18px;height:18px;border-radius:9px 9px 9px 2px;background:var(--xpdf-accent);box-shadow:0 1px 4px rgba(0,0,0,.3)}
.xpdf-inline{position:absolute;display:block;margin:0;padding:0;border:0;resize:none;overflow:hidden;outline:1.5px solid var(--xpdf-accent);outline-offset:3px;border-radius:1px;pointer-events:auto;user-select:text;-webkit-user-select:text;caret-color:var(--xpdf-accent);touch-action:auto}
.xpdf-inline::placeholder{color:#9a9aa2}
.xpdf-overlay{position:absolute;left:0;top:0;width:0;height:0;z-index:6}
.xpdf-card{--c-bg:var(--xpdf-card-bg,#fff);--c-fg:var(--xpdf-card-text,#18181b);--c-dim:color-mix(in srgb,var(--c-fg) 58%,var(--c-bg));--c-line:color-mix(in srgb,var(--c-fg) 13%,var(--c-bg));position:absolute;width:268px;padding:12px;border-radius:12px;background:var(--c-bg);color:var(--c-fg);box-shadow:0 0 0 1px color-mix(in srgb,var(--c-fg) 9%,transparent),0 2px 6px rgba(0,0,0,.08),0 16px 40px rgba(0,0,0,.16);font:13px/1.45 var(--xpdf-font,system-ui,-apple-system,"Segoe UI",sans-serif);cursor:default;animation:xpdf-in .14s cubic-bezier(.2,.8,.2,1)}
@keyframes xpdf-in{from{opacity:0;transform:translateY(4px) scale(.985)}}
.xpdf-card-head{display:flex;gap:8px;align-items:baseline;justify-content:space-between;margin-bottom:4px}
.xpdf-card-head:not(:has(:not(:empty))){display:none}
.xpdf-card-head b{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.xpdf-card-head time{font-size:11px;color:var(--c-dim);white-space:nowrap}
.xpdf-card :is(textarea,input){display:block;width:100%;border:0;padding:0;margin:0;background:none;color:inherit;font:inherit;outline:none;resize:none;user-select:text;-webkit-user-select:text}
.xpdf-card textarea{field-sizing:content;min-height:38px;max-height:200px}
.xpdf-card ::placeholder{color:var(--c-dim);opacity:.8}
.xpdf-card-item{border-top:1px solid var(--c-line);margin-top:10px;padding-top:10px}
.xpdf-card-item p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;-webkit-user-select:text}
.xpdf-card input.xpdf-card-reply{border-top:1px solid var(--c-line);margin-top:10px;padding-top:10px}
.xpdf-card-foot{display:flex;justify-content:flex-end;gap:6px;margin-top:10px}
.xpdf-card-foot button{border:0;border-radius:7px;padding:5px 11px;font:500 12px/1.4 inherit;font-family:inherit;cursor:pointer;background:var(--c-fg);color:var(--c-bg)}
.xpdf-card-foot button:focus-visible{outline:2px solid var(--xpdf-accent);outline-offset:2px}
.xpdf-card-foot .xpdf-card-delete{margin-right:auto;background:none;color:var(--c-dim);padding-left:0}
.xpdf-card-foot .xpdf-card-delete:hover{color:#dc2626}
.xpdf-menu-proxy{position:absolute;z-index:5;width:24px;height:24px;overflow:hidden;font:24px/24px sans-serif;white-space:pre;color:transparent;cursor:inherit;user-select:text;-webkit-user-select:text}
.xpdf-menu-proxy::selection{color:transparent;background:transparent}
.xpdf-viewer[data-tool=pan]{cursor:grab}
.xpdf-viewer.xpdf-panning{cursor:grabbing}
.xpdf-viewer:is([data-tool=ink],[data-tool=eraser],[data-tool=rect],[data-tool=ellipse],[data-tool=line],[data-tool=arrow],[data-tool=redact-area]) .xpdf-page{cursor:crosshair;touch-action:none}
.xpdf-viewer[data-tool=ink] .xpdf-page{cursor:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12'%3E%3Ccircle cx='6' cy='6' r='3.5' fill='%23111' stroke='%23fff' stroke-width='1.5'/%3E%3C/svg%3E") 6 6,crosshair}
.xpdf-viewer[data-tool=eraser] .xpdf-page{cursor:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='20' height='20'%3E%3Ccircle cx='10' cy='10' r='8' fill='%23fff' fill-opacity='.7' stroke='%23111' stroke-width='1.2'/%3E%3C/svg%3E") 10 10,cell}
.xpdf-viewer[data-tool=note] .xpdf-page{cursor:copy}
.xpdf-viewer[data-tool=stamp] .xpdf-page{cursor:none}
.xpdf-viewer[data-tool=text] .xpdf-page{cursor:text}
.xpdf-viewer:is([data-tool=highlight],[data-tool=underline],[data-tool=strikeout],[data-tool=squiggly],[data-tool=redact]) .xpdf-page{cursor:text;touch-action:none}
@media (prefers-reduced-motion:reduce){.xpdf-card{animation:none}}
`;

let injected = false;
export function injectStyles(doc: Document = document): void {
  if (injected || doc.getElementById('xpdf-viewer-styles')) return;
  const style = doc.createElement('style');
  style.id = 'xpdf-viewer-styles';
  style.textContent = VIEWER_CSS;
  doc.head.appendChild(style);
  injected = true;
}
