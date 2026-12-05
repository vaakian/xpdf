<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { withBase } from 'vitepress';
import PdfMotionPreview from './PdfMotionPreview.vue';
import { exampleOrder, examples, type Example } from './pdf-motion-examples';

const props = defineProps<{ mode?: Example }>();
const selected = ref<Example>('search');
const current = computed(() => props.mode ?? selected.value);
const example = computed(() => examples[current.value]);
const preview = ref<HTMLElement | null>(null);
const revision = ref(0);
const visible = ref(false);
const paused = ref(false);
let observer: IntersectionObserver | undefined;

function restart() {
  paused.value = false;
  revision.value++;
}

function advance() {
  if (props.mode || paused.value || !visible.value) return;
  const next = (exampleOrder.indexOf(selected.value) + 1) % exampleOrder.length;
  selected.value = exampleOrder[next];
}

onMounted(() => {
  if (!preview.value) return;
  if (!('IntersectionObserver' in window)) {
    visible.value = true;
    return;
  }
  const threshold = 0.4;
  observer = new IntersectionObserver(([entry]) => {
    visible.value = entry.intersectionRatio >= threshold;
  }, { threshold });
  observer.observe(preview.value);
});

onUnmounted(() => observer?.disconnect());
</script>

<template>
  <figure class="pdf-motion-demo">
    <div class="toolbar">
      <span class="filename"><span class="file-icon" aria-hidden="true"></span>release-notes.pdf</span>
      <div class="playback">
        <button type="button" :aria-label="paused ? 'Resume animation' : 'Pause animation'" @click="paused = !paused">
          <span aria-hidden="true">{{ paused ? '▶' : 'Ⅱ' }}</span> {{ paused ? 'Play' : 'Pause' }}
        </button>
        <button class="restart" type="button" aria-label="Replay animation" title="Replay animation" @click="restart">
          <span aria-hidden="true">↻</span>
        </button>
      </div>
    </div>

    <div ref="preview" class="preview" :class="{ playing: visible && !paused }" aria-hidden="true">
      <PdfMotionPreview :key="`${current}-${revision}`" :mode="current" @cycle="advance" />
    </div>

    <figcaption class="caption">
      <div v-if="!mode" class="examples" role="group" aria-label="PDF examples">
        <button v-for="id in exampleOrder" :key="id" type="button"
          :aria-pressed="id === current" @click="selected = id">
          {{ examples[id].label }}
        </button>
      </div>
      <div class="result">{{ example.caption }}</div>
      <div v-if="!mode" class="api-example">
        <code>{{ example.code }}</code>
        <a :href="withBase(example.guide)" :aria-label="`${example.label} guide`">Guide →</a>
      </div>
    </figcaption>
  </figure>
</template>

<style scoped>
.pdf-motion-demo {
  margin: 20px 0 24px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 16px;
  background: var(--vp-c-bg);
  text-align: start;
  box-shadow: var(--vp-shadow-2);
  overflow: hidden;
}

.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 48px;
  padding: 6px 14px;
  border-bottom: 1px solid var(--vp-c-divider);
}

.filename {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--vp-c-text-1);
  font: 500 12px/1.4 var(--vp-font-family-mono);
}

.file-icon {
  width: 14px;
  height: 17px;
  border: 1px solid var(--vp-c-brand-1);
  border-radius: 3px;
  background: linear-gradient(var(--vp-c-brand-1), var(--vp-c-brand-1)) center 5px / 6px 1px no-repeat,
    linear-gradient(var(--vp-c-brand-1), var(--vp-c-brand-1)) center 9px / 6px 1px no-repeat;
}

button {
  min-height: 30px;
  padding: 3px 10px;
  border: 1px solid transparent;
  border-radius: 6px;
  color: var(--vp-c-text-2);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.5;
  cursor: pointer;
}

button:hover {
  background: var(--vp-c-default-soft);
  color: var(--vp-c-text-1);
}

button:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}

.playback {
  display: none;
}

.playback button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.playback .restart {
  padding-inline: 7px;
  font-size: 17px;
}

.preview {
  --play-state: paused;
}

.preview.playing {
  --play-state: running;
}

.pdf-motion-demo:has(.api-example a:is(:hover, :focus)) .preview {
  --play-state: paused;
}

.caption {
  padding: 12px 14px;
  border-top: 1px solid var(--vp-c-divider);
}

.examples {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px;
  margin-bottom: 10px;
}

.examples button {
  border-color: var(--vp-c-divider);
  padding-inline: 3px;
}

.examples [aria-pressed='true'] {
  border-color: var(--vp-c-brand-soft);
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}

.result {
  color: var(--vp-c-text-2);
  font-size: 12px;
  line-height: 1.5;
}

.examples + .result {
  min-height: 36px;
}

.api-example {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  min-height: 47px;
  padding: 7px 9px;
  border-radius: 6px;
  background: var(--vp-c-bg-soft);
  font-size: 11px;
  line-height: 1.5;
}

.api-example code {
  overflow-wrap: anywhere;
  color: var(--vp-c-text-1);
}

.api-example a {
  flex: none;
  color: var(--vp-c-brand-1);
  font-weight: 600;
}

.api-example a:hover {
  text-decoration: underline;
}

@media (max-width: 420px) {
  .api-example {
    min-height: 64px;
  }
}

@media (prefers-reduced-motion: no-preference) {
  .playback {
    display: flex;
    gap: 2px;
  }
}
</style>
