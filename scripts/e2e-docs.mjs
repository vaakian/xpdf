// Run npm run docs:build before testing the built documentation.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { serve } from 'vitepress';

const root = fileURLToPath(new URL('../docs', import.meta.url));
const out = process.argv[2];
const { server } = await serve({ root, port: 0 });
let browser;

function seekCycle(scene, fraction) {
  return scene.evaluate((node, fraction) => {
    for (const animation of node.getAnimations({ subtree: true })) {
      animation.currentTime = animation.effect.getTiming().duration * fraction;
    }
  }, fraction);
}

try {
  if (!server.listening) await once(server, 'listening');
  const url = `http://localhost:${server.address().port}/xpdf/`;
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  assert.equal((await page.goto(url)).status(), 200);

  const demo = page.locator('.pdf-motion-demo').first();
  const scene = demo.locator('.scene');
  const progress = demo.locator('.progress');
  const button = name => demo.getByRole('button', { name, exact: true });
  await demo.locator('.preview.playing .search').waitFor();
  assert.equal(await button('Search').getAttribute('aria-pressed'), 'true');
  assert.equal(await button('Reorder').count(), 1);
  assert.equal(await demo.getByRole('group').getByRole('button').count(), 6);
  assert.equal(await progress.evaluate(node => getComputedStyle(node).animationIterationCount), 'infinite');

  await seekCycle(scene, 0.99);
  await demo.locator('.scene.highlight').waitFor();
  await button('Reorder').click();
  await seekCycle(scene, 0.75);
  const positions = await scene.locator('.thumbnail').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().x));
  assert.ok(positions[2] < positions[0] && positions[0] < positions[1]);
  await seekCycle(scene, 0.99);
  await demo.locator('.scene.search').waitFor();

  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await demo.locator('.preview:not(.playing)').waitFor();
  assert.equal(await progress.evaluate(node => getComputedStyle(node).animationPlayState), 'paused');
  await page.evaluate(() => window.scrollTo(0, 0));
  await demo.locator('.preview.playing').waitFor();

  await button('Pause animation').click();
  assert.equal(await progress.evaluate(node => getComputedStyle(node).animationPlayState), 'paused');
  await button('Resume animation').click();
  assert.equal(await progress.evaluate(node => getComputedStyle(node).animationPlayState), 'running');

  const highlight = button('Highlight');
  await highlight.focus();
  await page.keyboard.press('Enter');
  assert.equal(await highlight.getAttribute('aria-pressed'), 'true');
  assert.match(await demo.locator('.result').innerText(), /highlight annotation/);
  const stage = await scene.elementHandle();
  await button('Replay animation').click();
  assert.equal(await stage.evaluate(node => node.isConnected), false);

  await button('Redact').click();
  await seekCycle(scene, 0.75);
  assert.equal(await demo.locator('.private-text > span').evaluate(node => getComputedStyle(node).opacity), '0');
  assert.match(await demo.locator('.result').innerText(), /Remove .* from the saved PDF/);
  assert.equal(await demo.getByRole('link', { name: 'Redact guide' }).getAttribute('href'), '/xpdf/guide/editing#redaction');
  if (out) await page.screenshot({ path: `${out}/docs-home.png` });

  for (const [path, mode] of [
    ['text-and-search#search', 'search'],
    ['annotations#shortcuts', 'highlight'],
    ['editing#rewriting-text', 'edit'],
    ['editing#redaction', 'redact'],
    ['forms', 'forms'],
    ['pages', 'reorder'],
  ]) {
    const response = await page.goto(`${url}guide/${path}`);
    if (response) assert.equal(response.status(), 200);
    const guideDemo = page.locator('.pdf-motion-demo').filter({ has: page.locator(`.scene.${mode}`) });
    await guideDemo.scrollIntoViewIfNeeded();
    await guideDemo.locator('.preview.playing').waitFor();
    assert.equal(await guideDemo.getByRole('group', { name: 'PDF examples' }).count(), 0);
    assert.equal(await guideDemo.locator('.progress').evaluate(node => getComputedStyle(node).animationIterationCount), 'infinite');
  }
  assert.deepEqual(errors, []);

  const mobile = await browser.newPage({
    viewport: { width: 320, height: 720 },
    colorScheme: 'dark',
    reducedMotion: 'reduce',
  });
  await mobile.goto(url);
  const mobileDemo = mobile.locator('.pdf-motion-demo');
  await mobileDemo.getByRole('button', { name: 'Fill form' }).click();
  assert.equal(await mobileDemo.getByRole('button', { name: 'Replay animation' }).isVisible(), false);
  assert.equal(await mobileDemo.locator('.scene').evaluate(node => node.getAnimations({ subtree: true }).length), 0);
  assert.equal(await mobileDemo.locator('.field span').evaluate(node => getComputedStyle(node).clipPath), 'none');
  assert.equal(await mobileDemo.locator('.checkbox > span').evaluate(node => getComputedStyle(node).opacity), '1');
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  const box = await mobileDemo.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 320);
  if (out) await mobile.screenshot({ path: `${out}/docs-mobile.png` });
  console.log('✓ Documentation motion, guide examples, and mobile reduced motion');
} finally {
  await browser?.close();
  server.close();
}
