<script setup lang="ts">
import { examples, type Example } from './pdf-motion-examples';

defineProps<{ mode: Example }>();
defineEmits<{ cycle: [] }>();

const pages = ['Cover', 'Notes', 'Sign-off'];
</script>

<template>
  <div class="scene" :class="mode">
    <div class="workspace">
      <div class="operation">
        <span>{{ examples[mode].tool }}</span>
        <span class="operation-result">{{ examples[mode].result }}</span>
      </div>

      <div v-if="mode === 'reorder'" class="thumbnails">
        <div v-for="(page, index) in pages" :key="page" class="thumbnail">
          <div class="mini-page"><span>{{ index + 1 }}</span></div>
          <div>{{ page }}</div>
        </div>
      </div>

      <div v-else-if="mode === 'forms'" class="paper">
        <div class="paper-title">Release approval</div>
        <div class="form-label">Name</div>
        <div class="field"><span>Ada Lovelace</span></div>
        <div class="approval"><span class="checkbox"><span>✓</span></span> Approve release</div>
      </div>

      <div v-else class="paper">
        <div class="paper-title">Release notes</div>
        <div><span class="match first">PDFium</span> keeps pages <span class="marked">sharp at any zoom</span>.</div>
        <div>Export notes from <span class="match">PDFium</span>.</div>
        <div v-if="mode === 'edit'" class="paper-footer">
          Status <span class="editable"><span class="draft">Draft</span><span class="published">Published</span></span>
        </div>
        <div v-else class="paper-footer">Internal review <span class="private-text"><span>ACME Corp</span></span></div>
      </div>
    </div>
    <div class="progress" @animationiteration.self="$emit('cycle')"></div>
  </div>
</template>

<style scoped>
.scene {
  --cycle: 5s;
  --page-height: 166px;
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

.operation {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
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

.paper,
.mini-page {
  border: 1px solid #dedee7;
  border-radius: 5px;
  background: #fff;
  color: #303344;
  box-shadow: 0 2px 4px #161a2914, 0 12px 24px -12px #161a2940;
}

.paper {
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
.private-text {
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
.search .match.first { --mark-color: #ffc36f; }
.highlight .marked { --mark-color: #f9df69; }
.redact .private-text { --mark-color: #202333; }
.redact .private-text > span { opacity: 0; }

.editable {
  display: inline-grid;
  margin-left: 3px;
  color: #253677;
}

.editable > span {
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

.field span {
  display: inline-block;
  white-space: nowrap;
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
  border: 1px solid #b7c3e8;
  border-radius: 3px;
  background: #f1f4ff;
  color: #344ba9;
  font-weight: 700;
  line-height: 1;
}

.thumbnails {
  --page-gap: 10px;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  align-items: center;
  gap: var(--page-gap);
  min-height: var(--page-height);
  padding: 8px 5px 0;
}

.thumbnail {
  --shift: calc(100% + var(--page-gap));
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
  background: linear-gradient(#9baef1, #9baef1) top left / 52% 5px no-repeat,
    repeating-linear-gradient(to bottom, #e4e8f2 0 2px, transparent 2px 7px) bottom left / 100% 20px no-repeat;
  content: '';
}

.thumbnail:last-child .mini-page {
  border-color: #9baef1;
}

.progress {
  display: none;
}

@media (prefers-reduced-motion: no-preference) {
  .scene *, .scene *::before {
    animation-duration: var(--cycle);
    animation-iteration-count: infinite;
    animation-play-state: var(--play-state);
    animation-timing-function: linear;
  }

  .progress {
    position: absolute;
    inset: auto 0 0;
    display: block;
    height: 2px;
    background: var(--vp-c-brand-1);
    transform-origin: left;
    animation-name: progress;
  }

  .operation-result, .checkbox > span { animation-name: show-result; }
  .search .match.first::before { animation-name: first-match; }
  .search .match:not(.first)::before { animation-name: second-match; }
  .highlight .marked::before { animation-name: highlight; }
  .redact .private-text::before { animation-name: redact; }
  .redact .private-text > span { animation-name: remove-original; }
  .draft { animation-name: edit-draft; }
  .published { animation-name: show-result; }
  .field span { animation-name: fill-field; animation-timing-function: steps(12, end); }
  .thumbnail { animation-name: move-page; }
  .thumbnail:last-child { animation-name: move-to-front; }
}

@keyframes progress {
  from { transform: scaleX(0); }
  to { transform: scaleX(1); }
}

@keyframes first-match {
  0%, 10% { transform: scaleX(0); }
  21%, 100% { transform: scaleX(1); }
}

@keyframes second-match {
  0%, 25% { transform: scaleX(0); }
  37%, 100% { transform: scaleX(1); }
}

@keyframes highlight {
  0%, 10% { background: #bdd8ff; transform: scaleX(0); }
  28%, 32% { background: #bdd8ff; transform: scaleX(1); }
  43%, 100% { background: var(--mark-color); transform: scaleX(1); }
}

@keyframes redact {
  0%, 9% { opacity: 0; }
  18%, 33% { opacity: 1; background: #ffdbde; outline: 1px dashed #b63546; }
  45%, 100% { opacity: 1; background: var(--mark-color); outline: 1px solid var(--mark-color); }
}

@keyframes remove-original {
  0%, 34% { opacity: 1; }
  44%, 100% { opacity: 0; }
}

@keyframes edit-draft {
  0%, 10% { opacity: 1; background: transparent; }
  20%, 34% { opacity: 1; background: #d6e4ff; }
  44%, 100% { opacity: 0; }
}

@keyframes show-result {
  0%, 46% { opacity: 0; }
  52%, 100% { opacity: 1; }
}

@keyframes fill-field {
  0%, 15% { clip-path: inset(0 100% 0 0); }
  43%, 100% { clip-path: inset(0); }
}

@keyframes move-page {
  0%, 25% { transform: translateX(0); }
  43%, 100% { transform: translateX(var(--shift)); }
}

@keyframes move-to-front {
  0%, 12% { transform: translate(0); }
  24% { transform: translate(0, -14px); }
  43% { transform: translate(var(--shift), -14px); }
  52%, 100% { transform: translateX(var(--shift)); }
}
</style>
