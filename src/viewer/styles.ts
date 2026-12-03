export const VIEWER_CSS = `
.xpdf-viewer{position:relative;overflow:auto;background:var(--xpdf-bg,#e8e8ec);-webkit-overflow-scrolling:touch;outline:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
.xpdf-viewer *{box-sizing:border-box}
.xpdf-pages{display:flex;flex-direction:column;align-items:center;padding:var(--xpdf-gap,16px) 0;gap:var(--xpdf-gap,16px);min-width:min-content}
.xpdf-page{position:relative;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.18),0 4px 12px rgba(0,0,0,.08);flex:none;margin:0 var(--xpdf-gap,16px)}
.xpdf-page canvas.xpdf-canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.xpdf-highlight{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;mix-blend-mode:multiply;z-index:1}
.xpdf-layer{position:absolute;inset:0;overflow:hidden}
.xpdf-link-layer{z-index:3;pointer-events:none}
.xpdf-link-layer a{position:absolute;pointer-events:auto;cursor:pointer;-webkit-user-drag:none}
.xpdf-link-layer a:hover{background:rgba(0,120,255,.08);outline:1px solid rgba(0,120,255,.35)}
.xpdf-ui-layer{z-index:4;pointer-events:none}
.xpdf-ui-layer svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.xpdf-ui-layer .xpdf-sel-box{position:absolute;outline:2px solid #1a73e8;outline-offset:2px;border-radius:2px}
.xpdf-menu-proxy{position:absolute;z-index:5;width:24px;height:24px;overflow:hidden;font:24px/24px sans-serif;white-space:pre;color:transparent;cursor:inherit;user-select:text;-webkit-user-select:text}
.xpdf-menu-proxy::selection{color:transparent;background:transparent}
.xpdf-viewer[data-tool=pan]{cursor:grab}
.xpdf-viewer.xpdf-panning{cursor:grabbing}
.xpdf-viewer[data-tool=ink] .xpdf-page,.xpdf-viewer[data-tool=rect] .xpdf-page,.xpdf-viewer[data-tool=ellipse] .xpdf-page,
.xpdf-viewer[data-tool=note] .xpdf-page,.xpdf-viewer[data-tool=text] .xpdf-page,.xpdf-viewer[data-tool=redact-area] .xpdf-page{cursor:crosshair}
.xpdf-viewer[data-tool=highlight] .xpdf-page,.xpdf-viewer[data-tool=underline] .xpdf-page,.xpdf-viewer[data-tool=strikeout] .xpdf-page,
.xpdf-viewer[data-tool=squiggly] .xpdf-page,.xpdf-viewer[data-tool=redact] .xpdf-page{cursor:text}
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
