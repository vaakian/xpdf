export const VIEWER_CSS = `
.xpdf-viewer{position:relative;overflow:auto;background:var(--xpdf-bg,#e8e8ec);-webkit-overflow-scrolling:touch;outline:none}
.xpdf-viewer *{box-sizing:border-box}
.xpdf-pages{display:flex;flex-direction:column;align-items:center;padding:var(--xpdf-gap,16px) 0;gap:var(--xpdf-gap,16px);min-width:min-content}
.xpdf-page{position:relative;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.18),0 4px 12px rgba(0,0,0,.08);flex:none;margin:0 var(--xpdf-gap,16px)}
.xpdf-page canvas.xpdf-canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.xpdf-layer{position:absolute;inset:0;overflow:hidden}
.xpdf-text-layer{line-height:1;user-select:text;-webkit-user-select:text;z-index:2}
.xpdf-text-layer span{position:absolute;white-space:pre;color:transparent;transform-origin:0 0;cursor:text}
.xpdf-text-layer span::selection{background:rgba(0,100,255,.28)}
.xpdf-text-layer ::selection{background:rgba(0,100,255,.28)}
.xpdf-search-layer{pointer-events:none;z-index:1}
.xpdf-search-layer div{position:absolute;background:rgba(255,200,0,.35);border-radius:2px}
.xpdf-search-layer div.current{background:rgba(255,120,0,.55);box-shadow:0 0 0 1px rgba(255,90,0,.8)}
.xpdf-link-layer{z-index:3;pointer-events:none}
.xpdf-link-layer a{position:absolute;pointer-events:auto;cursor:pointer}
.xpdf-link-layer a:hover{background:rgba(0,120,255,.08);outline:1px solid rgba(0,120,255,.35)}
.xpdf-ui-layer{z-index:4;pointer-events:none}
.xpdf-ui-layer svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.xpdf-ui-layer .xpdf-sel-box{position:absolute;outline:2px solid #1a73e8;outline-offset:2px;border-radius:2px}
.xpdf-ui-layer .xpdf-preview{position:absolute;background:rgba(255,235,59,.45)}
.xpdf-viewer[data-tool=pan]{cursor:grab}
.xpdf-viewer[data-tool=pan] .xpdf-text-layer span{cursor:grab}
.xpdf-viewer.xpdf-panning{cursor:grabbing}
.xpdf-viewer:not([data-tool=select]) .xpdf-text-layer{user-select:none;-webkit-user-select:none}
.xpdf-viewer[data-tool=ink] .xpdf-page,.xpdf-viewer[data-tool=rect] .xpdf-page,.xpdf-viewer[data-tool=ellipse] .xpdf-page,
.xpdf-viewer[data-tool=note] .xpdf-page,.xpdf-viewer[data-tool=text] .xpdf-page,.xpdf-viewer[data-tool=redact-area] .xpdf-page{cursor:crosshair}
.xpdf-viewer[data-tool=ink] .xpdf-text-layer span,.xpdf-viewer[data-tool=rect] .xpdf-text-layer span,.xpdf-viewer[data-tool=ellipse] .xpdf-text-layer span,
.xpdf-viewer[data-tool=note] .xpdf-text-layer span,.xpdf-viewer[data-tool=text] .xpdf-text-layer span,.xpdf-viewer[data-tool=redact-area] .xpdf-text-layer span{cursor:crosshair}
.xpdf-page-label{position:absolute;left:50%;bottom:-14px;transform:translateX(-50%);font:11px system-ui,sans-serif;color:#777;pointer-events:none}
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
