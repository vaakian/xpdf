<script setup lang="ts">
import { examples, type Example } from './pdf-motion-examples';

defineProps<{ mode: Example }>();
defineEmits<{ cycle: [] }>();

const pages = ['Cover', 'Notes', 'Sign-off'];

// Each glyph flies off in its own direction when the redaction is applied.
const glyphs = [...'ACME Corp'].map((char, i) => ({
  char,
  style: {
    '--dx': `${(i - 4) * 4 + (i % 3) * 3}px`,
    '--dy': `${-12 - ((i * 7) % 13)}px`,
    '--r': `${(i % 2 ? 1 : -1) * (14 + i * 5)}deg`,
  },
}));

const signature = 'M6 28C10 10 18 6 20 18S14 34 16 24 30 12 32 24 38 30 42 20 48 14 48 22 54 28 58 20 66 14 66 24 '
  + '72 28 76 22L80 18C86 12 92 30 100 22S112 18 118 24M20 34C50 31 90 31 140 27';
</script>

<template>
  <div class="scene" :class="mode">
    <div class="workspace">
      <div class="operation">
        <span v-if="mode === 'search'" class="search-box">
          <svg viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3" /></svg>
          <span class="type"><span class="type-text">PDFium</span><span class="caret"></span></span>
          <kbd class="enter">↵</kbd>
        </span>
        <span v-else>{{ examples[mode].tool }}</span>
        <span class="operation-result">{{ examples[mode].result }}</span>
      </div>

      <div v-if="mode === 'reorder'" class="thumbnails">
        <span class="drop-indicator"></span>
        <div v-for="(page, index) in pages" :key="page" class="thumbnail">
          <div class="mini-page"><span>{{ index + 1 }}</span></div>
          <div>{{ page }}</div>
          <i v-if="index === pages.length - 1" class="cursor"></i>
        </div>
      </div>

      <div v-else-if="mode === 'merge'" class="merge-stage">
        <div class="stack a">
          <div class="mini-page"><span>A2</span></div>
          <div class="mini-page"><span>A1</span></div>
          <span class="stack-label">a.pdf</span>
        </div>
        <span class="plus">+</span>
        <div class="stack b">
          <div class="mini-page"><span>B1</span></div>
          <span class="stack-label">b.pdf</span>
        </div>
        <span class="merged-label">merged.pdf</span>
      </div>

      <div v-else-if="mode === 'forms'" class="paper">
        <div class="paper-title">Release approval</div>
        <div class="form-body">
          <div class="form-label">Name</div>
          <div class="field">
            <span class="type"><span class="type-text">Ada Lovelace</span><span class="caret"></span></span>
          </div>
          <div class="approval">
            <span class="checkbox"><svg viewBox="0 0 12 12"><path pathLength="1" d="M2.6 6.3 5 8.7l4.5-5" /></svg></span>
            Approve release
          </div>
          <i class="cursor"></i>
        </div>
      </div>

      <div v-else-if="mode === 'sign'" class="paper">
        <div class="paper-title">Sign-off</div>
        <div>Approved for release by</div>
        <div class="signature-line">
          <svg class="signature" viewBox="0 0 150 40"><path pathLength="1" :d="signature" /></svg>
          <i class="cursor pen"></i>
        </div>
        <div class="stamp">Approved</div>
      </div>

      <div v-else class="paper">
        <div class="paper-title">Release notes</div>
        <div>
          <span class="match first">PDFium</span> keeps pages
          <span class="marked">sharp at any zoom<template v-if="mode === 'highlight'"><span class="popover"><span class="swatch"></span>Highlight</span><i class="cursor"></i></template></span>.
        </div>
        <div>Export notes from <span class="match second">PDFium</span>.</div>
        <div v-if="mode === 'edit'" class="paper-footer">
          Status
          <span class="editable">
            <span class="draft">Draft</span>
            <span class="published"><span class="type"><span class="type-text">Published</span><span class="caret"></span></span></span>
            <span class="popover">Same font</span>
            <i class="cursor"></i>
          </span>
        </div>
        <div v-else class="paper-footer">
          Internal review
          <span class="private-text"><span v-for="(glyph, i) in glyphs" :key="i" class="glyph" :style="glyph.style">{{ glyph.char }}</span><template v-if="mode === 'redact'"><span class="popover danger">Apply redaction</span><i class="cursor"></i></template></span>
        </div>
      </div>
    </div>
    <div class="progress" @animationiteration.self="$emit('cycle')"></div>
  </div>
</template>

<style scoped>
.scene {
  --page-height: 166px;
  --ease: cubic-bezier(0.45, 0, 0.25, 1);
  position: relative;
  display: grid;
  place-items: center;
  padding: 12px clamp(12px, 3vw, 24px) 18px;
  background: radial-gradient(circle, var(--vp-c-divider) 1px, transparent 1px) 0 0 / 14px 14px,
    var(--vp-c-bg-soft);
  user-select: none;
}

.workspace {
  width: 100%;
  max-width: 330px;
}

/* Toolbar above the page */

.operation {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-height: 26px;
  margin-bottom: 8px;
  color: var(--vp-c-text-2);
  font: 600 11px/1.5 var(--vp-font-family-base);
}

.operation-result {
  padding: 3px 6px;
  border-radius: 4px;
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}

.search-box {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  width: 140px;
  padding: 3px 6px;
  border: 1px solid var(--vp-c-brand-1);
  border-radius: 6px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
  font-weight: 500;
}

.search-box svg {
  width: 12px;
  height: 12px;
  fill: none;
  stroke: var(--vp-c-text-2);
  stroke-width: 1.6;
  stroke-linecap: round;
}

.enter {
  margin-left: auto;
  padding: 0 4px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 3px;
  color: var(--vp-c-text-3);
  font: 600 10px/1.4 var(--vp-font-family-mono);
}

/* Typing: the text is revealed with a clip and the caret rides on its edge. */

.type {
  position: relative;
  display: inline-block;
  white-space: nowrap;
}

.type-text {
  display: inline-block;
}

.caret {
  position: absolute;
  top: 12%;
  bottom: 12%;
  left: 100%;
  display: none;
  width: 1.5px;
  margin-left: 1px;
  background: currentColor;
}

/* Pages */

.paper,
.mini-page {
  border: 1px solid #dedee7;
  border-radius: 5px;
  background: #fff;
  color: #303344;
  box-shadow: 0 2px 4px #161a2914, 0 12px 24px -12px #161a2940;
}

.paper {
  position: relative;
  min-height: var(--page-height);
  padding: 15px clamp(11px, 3vw, 22px) 12px;
  font-size: 12px;
  line-height: 1.75;
}

.paper-title {
  margin-bottom: 8px;
  color: #1e2337;
  font-size: 22px;
  font-weight: 700;
  letter-spacing: -0.025em;
  line-height: 1.25;
}

.paper-footer {
  margin-top: 12px;
  padding-top: 8px;
  border-top: 1px solid #e7e8ed;
  color: #52566a;
}

.match,
.marked,
.private-text,
.editable {
  position: relative;
  display: inline-block;
  isolation: isolate;
  white-space: nowrap;
}

.search .match::before,
.highlight .marked::before,
.redact .private-text::before {
  position: absolute;
  z-index: -1;
  inset: 2px -2px;
  border-radius: 3px;
  background: var(--mark-color);
  content: '';
  transform-origin: left;
}

.search .match { --mark-color: #ffedac; }
.search .match.second { --mark-color: #ffc36f; }
.search .match.second::after {
  position: absolute;
  inset: 1px -3px;
  border-radius: 4px;
  outline: 2px solid #f08c00;
  content: '';
}
.highlight .marked { --mark-color: #f9df69; }
.redact .private-text { --mark-color: #202333; }
.redact .glyph { opacity: 0; }

.glyph {
  display: inline-block;
  white-space: pre;
}

/* Floating toolbar shown over a selection */

.popover {
  position: absolute;
  z-index: 2;
  bottom: calc(100% + 4px);
  left: 50%;
  display: none;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 6px;
  background: #1e2337;
  color: #fff;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.6;
  box-shadow: 0 6px 14px -6px #161a2980;
  transform: translateX(-50%);
}

.popover.danger {
  background: #c0283c;
}

.swatch {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: #f9df69;
}

/* The pointer and its click ripple */

.cursor {
  position: absolute;
  z-index: 3;
  top: 60%;
  left: 0;
  display: none;
  width: 14px;
  height: 18px;
  background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 14 18'%3E%3Cpath d='M1 1v14l3.6-3.4 2.6 5.6 2.4-1.1-2.5-5.4H12z' fill='%231e2337' stroke='%23fff' stroke-width='1.2' stroke-linejoin='round'/%3E%3C/svg%3E") no-repeat;
  filter: drop-shadow(0 1px 1px #0003);
  pointer-events: none;
}

.cursor::after {
  position: absolute;
  top: -9px;
  left: -9px;
  width: 20px;
  height: 20px;
  border: 2px solid var(--vp-c-brand-1);
  border-radius: 50%;
  content: '';
  opacity: 0;
}

.cursor.pen {
  top: 0;
  width: 18px;
  height: 18px;
  margin-top: -17px;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 18 18'%3E%3Cpath d='M1 17l1.2-4.6L12.6 2a1.6 1.6 0 0 1 2.3 0l1.1 1.1a1.6 1.6 0 0 1 0 2.3L5.6 15.8z' fill='%23fff' stroke='%231e2337' stroke-width='1.3' stroke-linejoin='round'/%3E%3Cpath d='M1 17l1.2-4.6 3.4 3.4z' fill='%231e2337'/%3E%3C/svg%3E");
}

.cursor.pen::after {
  top: auto;
  bottom: -10px;
}

/* Edit */

.editable {
  display: inline-grid;
  margin-left: 3px;
  color: #253677;
}

.editable > span:not(.popover) {
  grid-area: 1 / 1;
  justify-self: start;
  padding: 0 3px;
}

.draft {
  opacity: 0;
  background: #d6e4ff;
}

.published {
  font-weight: 700;
}

.editable .popover {
  background: #253677;
}

/* Forms */

.form-body {
  position: relative;
}

.form-label {
  font-size: 11px;
  font-weight: 600;
}

.field {
  width: min(190px, 100%);
  min-height: 26px;
  padding: 1px 7px;
  border: 1px solid #b7c3e8;
  border-radius: 4px;
  background: #f1f4ff;
}

.approval {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 7px;
}

.checkbox {
  display: grid;
  width: 15px;
  height: 15px;
  place-items: center;
  border: 1px solid #344ba9;
  border-radius: 3px;
  background: #344ba9;
}

.checkbox svg {
  width: 11px;
  height: 11px;
  fill: none;
  stroke: #fff;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-dasharray: 1;
}

/* Sign */

.signature-line {
  position: relative;
  width: 150px;
  height: 40px;
  margin-top: 2px;
  border-bottom: 1px solid #c9ccd8;
}

.signature {
  display: block;
  width: 150px;
  height: 40px;
  fill: none;
  stroke: #2c3fa0;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-dasharray: 1;
}

.stamp {
  position: absolute;
  right: clamp(10px, 4vw, 22px);
  bottom: 22px;
  padding: 1px 8px;
  border: 2px solid #1f8a4c;
  border-radius: 5px;
  color: #1f8a4c;
  font: 800 13px/1.5 var(--vp-font-family-base);
  letter-spacing: 0.08em;
  text-transform: uppercase;
  opacity: 0.9;
  transform: rotate(-8deg);
}

/* Reorder */

.thumbnails {
  --page-gap: 10px;
  position: relative;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  align-items: center;
  gap: var(--page-gap);
  min-height: var(--page-height);
  padding: 8px 5px 0;
}

.thumbnail {
  --shift: calc(100% + var(--page-gap));
  position: relative;
  min-width: 0;
  color: var(--vp-c-text-2);
  font-size: 11px;
  font-weight: 600;
  text-align: center;
  transform: translateX(var(--shift));
}

.thumbnail:last-child {
  --shift: calc(-200% - 2 * var(--page-gap));
  z-index: 1;
}

.thumbnail .cursor {
  top: 35%;
  left: 50%;
}

.mini-page {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  height: 95px;
  margin-bottom: 6px;
  padding: 11px 9px 7px;
  font: 700 12px/1.5 var(--vp-font-family-mono);
  text-align: start;
}

.mini-page::before {
  height: 34px;
  background: linear-gradient(var(--accent, #9baef1), var(--accent, #9baef1)) top left / 52% 5px no-repeat,
    repeating-linear-gradient(to bottom, #e4e8f2 0 2px, transparent 2px 7px) bottom left / 100% 20px no-repeat;
  content: '';
}

.thumbnail:last-child .mini-page {
  border-color: #9baef1;
}

.drop-indicator {
  position: absolute;
  top: 8px;
  left: 0;
  width: 2px;
  height: 95px;
  border-radius: 1px;
  background: var(--vp-c-brand-1);
  opacity: 0;
}

/* Merge */

.merge-stage {
  position: relative;
  display: grid;
  grid-template-columns: 64px 40px 64px;
  justify-content: center;
  align-items: center;
  min-height: var(--page-height);
  padding-bottom: 18px;
}

.stack {
  position: relative;
  z-index: 2;
  width: 64px;
  height: 84px;
  transform: translate(46px, 0);
}

.stack.b {
  --accent: #7fcf9e;
  z-index: 1;
  transform: translate(-46px, 12px);
}

.stack .mini-page {
  position: absolute;
  inset: 0;
  height: auto;
  margin: 0;
  padding: 9px 7px 5px;
  font-size: 11px;
}

.stack.a .mini-page:first-child {
  transform: translate(6px, 6px);
}

.stack-label,
.merged-label {
  position: absolute;
  color: var(--vp-c-text-2);
  font: 600 11px/1.5 var(--vp-font-family-mono);
  white-space: nowrap;
}

.stack-label {
  top: calc(100% + 12px);
  left: 50%;
  opacity: 0;
  transform: translateX(-50%);
}

.merged-label {
  bottom: 4px;
  left: 50%;
  transform: translateX(-50%);
}

.plus {
  color: var(--vp-c-text-3);
  font-size: 20px;
  font-weight: 600;
  text-align: center;
  opacity: 0;
}

.progress {
  display: none;
}

/*
 * Motion. Every animation shares one cycle, so the percentages below form a
 * single timeline per example: the pointer arrives by ~16%, works until ~55%,
 * and the result lands at ~60%. Without motion the scene shows the end state.
 */
@media (prefers-reduced-motion: no-preference) {
  .scene *,
  .scene *::before,
  .scene *::after {
    animation-duration: var(--cycle, 6s);
    animation-iteration-count: infinite;
    animation-play-state: var(--play-state);
    animation-timing-function: var(--ease);
  }

  .cursor,
  .caret {
    display: block;
  }

  .popover {
    display: inline-flex;
  }

  .progress {
    position: absolute;
    inset: auto 0 0;
    display: block;
    height: 2px;
    background: var(--vp-c-brand-1);
    transform-origin: left;
    animation-name: progress;
    animation-timing-function: linear;
  }

  .operation-result { animation-name: result; }
  .search .operation-result { animation-name: result-early; }
  .type-text { animation-timing-function: steps(var(--steps), end); }
  .caret {
    animation-duration: var(--cycle, 6s), 1s;
    animation-timing-function: steps(var(--steps), end), step-end;
  }

  /* Search */
  .search .type { --steps: 6; }
  .search .caret { animation-name: caret-search, blink; }
  .search .type-text { animation-name: type-search; }
  .search .enter { animation-name: press-enter; }
  .search .match.first::before { animation-name: first-match; }
  .search .match.second::before { animation-name: second-match; }
  .search .match.first::after {
    position: absolute;
    inset: 1px -3px;
    border-radius: 4px;
    outline: 2px solid #f08c00;
    content: '';
    animation-name: first-ring;
  }
  .search .match.second::after { animation-name: second-ring; }

  /* Highlight */
  .highlight .cursor { animation-name: cursor-highlight; }
  .highlight .cursor::after { animation-name: ripple-highlight; }
  .highlight .marked::before { animation-name: highlight; }
  .highlight .popover { animation-name: popover-highlight; }

  /* Redact */
  .redact .cursor { animation-name: cursor-redact; }
  .redact .cursor::after { animation-name: ripple-redact; }
  .redact .private-text::before { animation-name: redact; }
  .redact .glyph { animation-name: scatter; }
  .redact .popover { animation-name: popover-redact; }

  /* Edit */
  .edit .cursor { animation-name: cursor-edit; }
  .edit .cursor::after { animation-name: ripple-edit; }
  .edit .draft { animation-name: edit-draft; }
  .edit .published { animation-name: show-published; }
  .edit .type { --steps: 9; }
  .edit .caret { animation-name: caret-edit, blink; }
  .edit .type-text { animation-name: type-edit; }
  .edit .popover { animation-name: popover-edit; }

  /* Forms */
  .forms .cursor { top: 0; animation-name: cursor-forms; }
  .forms .cursor::after { animation-name: ripple-forms; }
  .forms .field { animation-name: focus-field; }
  .forms .type { --steps: 12; }
  .forms .caret { animation-name: caret-forms, blink; }
  .forms .type-text { animation-name: type-forms; }
  .forms .checkbox { animation-name: check-box; }
  .forms .checkbox path { animation-name: draw-check; }

  /* Sign */
  .sign .cursor { animation-name: cursor-sign; }
  .sign .cursor::after { animation-name: none; }
  .sign .signature path { animation-name: draw-signature; animation-timing-function: linear; }
  .sign .stamp { animation-name: stamp; }
  .sign .paper { animation-name: thud; }

  /* Reorder */
  .reorder .cursor { animation-name: cursor-reorder; }
  .reorder .cursor::after { animation-name: ripple-reorder; }
  .thumbnail { animation-name: move-page; }
  .thumbnail:last-child { animation-name: move-to-front; }
  .thumbnail:last-child .mini-page { animation-name: lift-shadow; }
  .drop-indicator { animation-name: drop-indicator; }

  /* Merge */
  .stack.a { animation-name: merge-a; }
  .stack.b { animation-name: merge-b; }
  .stack-label { animation-name: stack-label; }
  .plus { animation-name: plus; }
  .merged-label { animation-name: merged-label; }
}

@keyframes progress {
  from { transform: scaleX(0); }
  to { transform: scaleX(1); }
}

@keyframes blink {
  0%, 50% { opacity: 1; }
  50.01%, 100% { opacity: 0; }
}

@keyframes result {
  0%, 57% { opacity: 0; transform: scale(0.8); }
  61% { opacity: 1; transform: scale(1.08); }
  64%, 100% { opacity: 1; transform: scale(1); }
}

@keyframes result-early {
  0%, 38% { opacity: 0; transform: scale(0.8); }
  42% { opacity: 1; transform: scale(1.08); }
  45%, 100% { opacity: 1; transform: scale(1); }
}

/* Search */

@keyframes type-search {
  0%, 6% { clip-path: inset(0 100% 0 0); }
  24%, 100% { clip-path: inset(0); }
}

@keyframes caret-search {
  0%, 4% { left: 0; visibility: hidden; }
  6% { left: 0; visibility: visible; }
  24%, 34% { left: 100%; visibility: visible; }
  34.01%, 100% { left: 100%; visibility: hidden; }
}

@keyframes press-enter {
  0%, 52% { background: transparent; transform: scale(1); }
  55% { background: var(--vp-c-brand-soft); transform: scale(0.88); }
  60%, 100% { background: transparent; transform: scale(1); }
}

@keyframes first-match {
  0%, 26% { background: #ffc36f; transform: scaleX(0); }
  32%, 54% { background: #ffc36f; transform: scaleX(1); }
  58%, 100% { background: #ffedac; transform: scaleX(1); }
}

@keyframes second-match {
  0%, 32% { background: #ffedac; transform: scaleX(0); }
  38%, 54% { background: #ffedac; transform: scaleX(1); }
  58%, 100% { background: #ffc36f; transform: scaleX(1); }
}

@keyframes first-ring {
  0%, 32% { opacity: 0; transform: scale(1.3); }
  36%, 54% { opacity: 1; transform: scale(1); }
  57%, 100% { opacity: 0; transform: scale(1); }
}

@keyframes second-ring {
  0%, 55% { opacity: 0; transform: scale(1.3); }
  60%, 100% { opacity: 1; transform: scale(1); }
}

/* Highlight */

@keyframes cursor-highlight {
  0% { left: 0; opacity: 0; transform: translate(-36px, 46px); }
  6% { opacity: 1; }
  16%, 20% { left: 0; transform: translate(0, 0); }
  40%, 45% { left: 100%; transform: translate(0, 0); }
  52%, 58% { left: 50%; opacity: 1; transform: translate(6px, -28px); }
  72% { left: 50%; opacity: 1; transform: translate(34px, 20px); }
  80%, 100% { left: 50%; opacity: 0; transform: translate(40px, 26px); }
}

@keyframes ripple-highlight {
  0%, 19%, 55% { opacity: 0; transform: scale(0.3); }
  20%, 56% { opacity: 0.9; transform: scale(0.3); }
  25%, 54%, 61%, 100% { opacity: 0; transform: scale(1.2); }
}

@keyframes highlight {
  0%, 20% { background: #bdd8ff; transform: scaleX(0); }
  40%, 56% { background: #bdd8ff; transform: scaleX(1); }
  62%, 100% { background: var(--mark-color); transform: scaleX(1); }
}

@keyframes popover-highlight {
  0%, 43% { opacity: 0; transform: translate(-50%, 5px) scale(0.9); }
  48%, 56% { opacity: 1; transform: translate(-50%, 0) scale(1); }
  57% { opacity: 1; transform: translate(-50%, 0) scale(0.94); }
  61%, 100% { opacity: 0; transform: translate(-50%, -3px) scale(0.96); }
}

/* Redact */

@keyframes cursor-redact {
  0% { left: 0; opacity: 0; transform: translate(-40px, 40px); }
  6% { opacity: 1; }
  16%, 20% { left: 0; transform: translate(0, 0); }
  36%, 41% { left: 100%; transform: translate(0, 0); }
  48%, 54% { left: 50%; opacity: 1; transform: translate(10px, -28px); }
  70% { left: 50%; opacity: 1; transform: translate(34px, 18px); }
  78%, 100% { left: 50%; opacity: 0; transform: translate(40px, 24px); }
}

@keyframes ripple-redact {
  0%, 19%, 52% { opacity: 0; transform: scale(0.3); }
  20%, 53% { opacity: 0.9; transform: scale(0.3); }
  25%, 51%, 58%, 100% { opacity: 0; transform: scale(1.2); }
}

@keyframes redact {
  0%, 20% { background: #ffdbde; outline: 1px dashed #b63546; transform: scaleX(0); }
  36%, 54% { background: #ffdbde; outline: 1px dashed #b63546; transform: scale(1); }
  60% { background: var(--mark-color); outline: 1px solid var(--mark-color); transform: scale(1.05, 1.15); }
  65%, 100% { background: var(--mark-color); outline: 1px solid var(--mark-color); transform: scale(1); }
}

@keyframes scatter {
  0%, 55% { opacity: 1; filter: none; transform: none; }
  67%, 100% { opacity: 0; filter: blur(1px); transform: translate(var(--dx), var(--dy)) rotate(var(--r)) scale(0.6); }
}

@keyframes popover-redact {
  0%, 40% { opacity: 0; transform: translate(-50%, 5px) scale(0.9); }
  45%, 53% { opacity: 1; transform: translate(-50%, 0) scale(1); }
  54% { opacity: 1; transform: translate(-50%, 0) scale(0.94); }
  58%, 100% { opacity: 0; transform: translate(-50%, -3px) scale(0.96); }
}

/* Edit */

@keyframes cursor-edit {
  0% { left: 50%; opacity: 0; transform: translate(-30px, 40px); }
  6% { opacity: 1; }
  15%, 24% { left: 50%; opacity: 1; transform: translate(0, 0); }
  32% { left: 50%; opacity: 0.8; transform: translate(18px, 18px); }
  40%, 100% { left: 50%; opacity: 0; transform: translate(24px, 24px); }
}

@keyframes ripple-edit {
  0%, 17%, 20.5% { opacity: 0; transform: scale(0.3); }
  17.5%, 21% { opacity: 0.9; transform: scale(0.3); }
  20%, 24%, 100% { opacity: 0; transform: scale(1.2); }
}

@keyframes edit-draft {
  0%, 21% { opacity: 1; background: transparent; }
  22%, 30% { opacity: 1; background: #bdd8ff; }
  30.5%, 100% { opacity: 0; background: #bdd8ff; }
}

@keyframes show-published {
  0%, 30% { opacity: 0; }
  30.5%, 100% { opacity: 1; }
}

@keyframes type-edit {
  0%, 31% { clip-path: inset(0 100% 0 0); }
  49%, 100% { clip-path: inset(0); }
}

@keyframes caret-edit {
  0%, 30% { left: 0; visibility: hidden; }
  31% { left: 0; visibility: visible; }
  49%, 80% { left: 100%; visibility: visible; }
  80.01%, 100% { left: 100%; visibility: hidden; }
}

@keyframes popover-edit {
  0%, 54% { opacity: 0; transform: translate(-50%, 5px) scale(0.9); }
  59%, 88% { opacity: 1; transform: translate(-50%, 0) scale(1); }
  94%, 100% { opacity: 0; transform: translate(-50%, 0) scale(1); }
}

/* Forms */

@keyframes cursor-forms {
  0% { opacity: 0; transform: translate(170px, 110px); }
  6% { opacity: 1; }
  16%, 46% { opacity: 1; transform: translate(160px, 30px); }
  54%, 58% { opacity: 1; transform: translate(7px, 60px); }
  72% { opacity: 1; transform: translate(50px, 100px); }
  80%, 100% { opacity: 0; transform: translate(56px, 106px); }
}

@keyframes ripple-forms {
  0%, 18%, 56% { opacity: 0; transform: scale(0.3); }
  19%, 57% { opacity: 0.9; transform: scale(0.3); }
  24%, 55%, 62%, 100% { opacity: 0; transform: scale(1.2); }
}

@keyframes focus-field {
  0%, 19% { border-color: #b7c3e8; box-shadow: 0 0 0 0 #344ba900; }
  21%, 52% { border-color: #344ba9; box-shadow: 0 0 0 3px #344ba92e; }
  56%, 100% { border-color: #b7c3e8; box-shadow: 0 0 0 0 #344ba900; }
}

@keyframes type-forms {
  0%, 22% { clip-path: inset(0 100% 0 0); }
  44%, 100% { clip-path: inset(0); }
}

@keyframes caret-forms {
  0%, 20% { left: 0; visibility: hidden; }
  22% { left: 0; visibility: visible; }
  44%, 52% { left: 100%; visibility: visible; }
  52.01%, 100% { left: 100%; visibility: hidden; }
}

@keyframes check-box {
  0%, 57% { border-color: #b7c3e8; background: #f1f4ff; transform: scale(1); }
  59% { border-color: #344ba9; background: #344ba9; transform: scale(0.82); }
  63% { transform: scale(1.12); }
  66%, 100% { border-color: #344ba9; background: #344ba9; transform: scale(1); }
}

@keyframes draw-check {
  0%, 59% { stroke-dashoffset: 1; }
  66%, 100% { stroke-dashoffset: 0; }
}

/* Sign: the pen follows the signature path drawn between 14% and 54%. */

@keyframes cursor-sign {
  0% { left: 150px; top: -20px; opacity: 0; }
  6% { opacity: 1; }
  14% { left: 6px; top: 28px; }
  19% { left: 20px; top: 18px; }
  24% { left: 32px; top: 24px; }
  29% { left: 48px; top: 22px; }
  34% { left: 66px; top: 24px; }
  38% { left: 80px; top: 18px; }
  42% { left: 100px; top: 22px; }
  46% { left: 118px; top: 24px; }
  48% { left: 20px; top: 34px; }
  54% { left: 140px; top: 27px; opacity: 1; }
  64% { left: 165px; top: 6px; opacity: 1; }
  70%, 100% { left: 170px; top: 2px; opacity: 0; }
}

@keyframes draw-signature {
  0%, 14% { stroke-dashoffset: 1; }
  54%, 100% { stroke-dashoffset: 0; }
}

@keyframes stamp {
  0%, 57% { opacity: 0; transform: rotate(-16deg) scale(2.2); }
  61% { opacity: 0.9; transform: rotate(-8deg) scale(0.92); }
  64%, 100% { opacity: 0.9; transform: rotate(-8deg) scale(1); }
}

@keyframes thud {
  0%, 60.5% { transform: none; }
  61.5% { transform: translateY(1.5px) scale(0.995); }
  64%, 100% { transform: none; }
}

/* Reorder */

@keyframes cursor-reorder {
  0% { opacity: 0; transform: translate(40px, 60px); }
  6% { opacity: 1; }
  14%, 52% { opacity: 1; transform: translate(0, 0); }
  66% { opacity: 1; transform: translate(26px, 40px); }
  74%, 100% { opacity: 0; transform: translate(30px, 44px); }
}

@keyframes ripple-reorder {
  0%, 15%, 51% { opacity: 0; transform: scale(0.3); }
  16%, 52% { opacity: 0.9; transform: scale(0.3); }
  21%, 50%, 57%, 100% { opacity: 0; transform: scale(1.2); }
}

@keyframes move-page {
  0%, 26% { transform: translateX(0); }
  44%, 100% { transform: translateX(var(--shift)); }
}

@keyframes move-to-front {
  0%, 16% { transform: translate(0, 0) rotate(0) scale(1); }
  22% { transform: translate(0, -12px) rotate(-4deg) scale(1.05); }
  46% { transform: translate(var(--shift), -12px) rotate(-4deg) scale(1.05); }
  52%, 100% { transform: translate(var(--shift), 0) rotate(0) scale(1); }
}

@keyframes lift-shadow {
  0%, 16%, 52%, 100% { box-shadow: 0 2px 4px #161a2914, 0 12px 24px -12px #161a2940; }
  22%, 46% { box-shadow: 0 6px 10px #161a291f, 0 22px 30px -12px #161a2966; }
}

@keyframes drop-indicator {
  0%, 28% { opacity: 0; transform: scaleY(0.4); }
  33%, 46% { opacity: 1; transform: scaleY(1); }
  52%, 100% { opacity: 0; transform: scaleY(1); }
}

/* Merge */

@keyframes merge-a {
  0%, 20% { transform: translate(0, 0); }
  44% { transform: translate(50px, 0); }
  50%, 100% { transform: translate(46px, 0); }
}

@keyframes merge-b {
  0%, 22% { transform: translate(0, 0); }
  46% { transform: translate(-50px, 12px); }
  52%, 100% { transform: translate(-46px, 12px); }
}

@keyframes stack-label {
  0%, 18% { opacity: 1; }
  28%, 100% { opacity: 0; }
}

@keyframes plus {
  0%, 18% { opacity: 1; transform: scale(1); }
  28%, 100% { opacity: 0; transform: scale(0.5); }
}

@keyframes merged-label {
  0%, 52% { opacity: 0; transform: translate(-50%, 4px); }
  58%, 100% { opacity: 1; transform: translate(-50%, 0); }
}
</style>
