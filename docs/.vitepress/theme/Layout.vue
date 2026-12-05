<script setup lang="ts">
import DefaultTheme from 'vitepress/theme';
import PdfMotionDemo from './PdfMotionDemo.vue';
</script>

<template>
  <DefaultTheme.Layout>
    <template #home-hero-image>
      <PdfMotionDemo class="hero-preview" />
    </template>
  </DefaultTheme.Layout>
</template>

<style>
.VPHomeHero.has-image .image {
  order: 3;
  margin: 32px 0 0;
  min-width: 0;
}

.VPHomeHero .image-container {
  width: 100%;
  height: auto;
  transform: none;
}

.VPHomeHero .image-bg {
  display: none;
}

.VPHomeHero .hero-preview {
  width: 100%;
  max-width: 460px;
  margin: 0 auto;
}

@media (min-width: 960px) {
  .VPHome .VPHomeHero.has-image .container {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 0.85fr);
    align-items: center;
    gap: clamp(24px, 4vw, 64px);
  }

  .VPHome .VPHomeHero.has-image .container > .main {
    width: auto;
  }

  .VPHomeHero.has-image .image {
    margin: 0;
  }

  .VPHomeHero .hero-preview {
    margin-inline-end: 0;
  }
}
</style>
