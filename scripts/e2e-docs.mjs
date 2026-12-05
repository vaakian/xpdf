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
  const scene = mode => demo.locator(`.scene.${mode}`);
  const progress = demo.locator('.progress');
  const button = name => demo.getByRole('button', { name, exact: true });
  const style = (locator, prop) => locator.evaluate((node, prop) => getComputedStyle(node)[prop], prop);
  await page.locator('.pdf-motion-demo.playing .scene.search').first().waitFor();
  assert.equal(await button('Search').getAttribute('aria-pressed'), 'true');
  assert.equal(await demo.getByRole('group').getByRole('button').count(), 8);
  assert.equal(await style(progress, 'animationIterationCount'), 'infinite');

  // Search types the query, then steps from the first match to the second.
  await seekCycle(scene('search'), 0.02);
  assert.equal(await style(scene('search').locator('.type-text'), 'clipPath'), 'inset(0px 100% 0px 0px)');
  await seekCycle(scene('search'), 0.45);
  assert.equal(await style(scene('search').locator('.type-text'), 'clipPath'), 'inset(0px)');
  assert.equal(await scene('search').locator('.match.first').evaluate(node => getComputedStyle(node, '::after').opacity), '1');
  await seekCycle(scene('search'), 0.8);
  assert.equal(await scene('search').locator('.match.first').evaluate(node => getComputedStyle(node, '::after').opacity), '0');

  await seekCycle(scene('search'), 0.99);
  await scene('highlight').waitFor();
  // The pointer drags across the text, then clicks the floating toolbar.
  const marked = scene('highlight').locator('.marked');
  await seekCycle(scene('highlight'), 0.3);
  const [selection, pointer] = await Promise.all([marked.boundingBox(), marked.locator('.cursor').boundingBox()]);
  assert.ok(pointer.x > selection.x + 10 && pointer.x < selection.x + selection.width - 10);
  await seekCycle(scene('highlight'), 0.52);
  assert.equal(await style(marked.locator('.popover'), 'opacity'), '1');
  await seekCycle(scene('highlight'), 0.8);
  assert.equal(await style(marked.locator('.popover'), 'opacity'), '0');

  await button('Reorder').click();
  await seekCycle(scene('reorder'), 0.75);
  const positions = await scene('reorder').locator('.thumbnail').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().x));
  assert.ok(positions[2] < positions[0] && positions[0] < positions[1]);
  await seekCycle(scene('reorder'), 0.99);
  await scene('merge').waitFor();
  await seekCycle(scene('merge'), 0.75);
  const [a, b] = await scene('merge').locator('.stack').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().x));
  assert.ok(Math.abs(a - b) < 16);
  await seekCycle(scene('merge'), 0.99);
  await scene('search').waitFor();

  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.locator('.pdf-motion-demo:not(.playing)').first().waitFor();
  assert.equal(await style(progress, 'animationPlayState'), 'paused');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator('.pdf-motion-demo.playing').first().waitFor();

  await button('Pause animation').click();
  assert.equal(await style(progress, 'animationPlayState'), 'paused');
  await button('Resume animation').click();
  assert.equal(await style(progress, 'animationPlayState'), 'running');

  const highlight = button('Highlight');
  await highlight.focus();
  await page.keyboard.press('Enter');
  assert.equal(await highlight.getAttribute('aria-pressed'), 'true');
  assert.match(await demo.locator('.result').innerText(), /highlight annotation/);
  const stage = await scene('highlight').elementHandle();
  await button('Replay animation').click();
  await page.waitForFunction(node => !node.isConnected, stage);
  await scene('highlight').waitFor();

  await button('Sign').click();
  await seekCycle(scene('sign'), 0.3);
  const drawn = await scene('sign').locator('.signature path').evaluate(node => parseFloat(getComputedStyle(node).strokeDashoffset));
  assert.ok(drawn > 0 && drawn < 1);
  await seekCycle(scene('sign'), 0.75);
  assert.equal(await style(scene('sign').locator('.stamp'), 'opacity'), '0.9');

  await button('Redact').click();
  await seekCycle(scene('redact'), 0.75);
  const opacities = await scene('redact').locator('.glyph').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).opacity));
  assert.ok(opacities.length === 9 && opacities.every(opacity => opacity === '0'));
  assert.match(await demo.locator('.result').innerText(), /Remove .* from the saved PDF/);
  assert.equal(await demo.getByRole('link', { name: 'Redact guide' }).getAttribute('href'), '/xpdf/guide/editing#redaction');
  // The snippet is highlighted with the same Shiki themes as the docs code blocks.
  const code = demo.locator('.api-example code');
  assert.equal(await code.innerText(), "await page.redact('ACME Corp')");
  const colors = await code.locator('span[style*="--shiki-light"]').evaluateAll(nodes => new Set(nodes.map(node => getComputedStyle(node).color)).size);
  assert.ok(colors >= 3);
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
    await page.locator('.pdf-motion-demo.playing').filter({ has: page.locator(`.scene.${mode}`) }).waitFor();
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
  assert.equal(await mobileDemo.locator('.type-text').evaluate(node => getComputedStyle(node).clipPath), 'none');
  assert.equal(await mobileDemo.locator('.checkbox path').evaluate(node => parseFloat(getComputedStyle(node).strokeDashoffset)), 0);
  assert.equal(await mobileDemo.locator('.cursor').evaluate(node => getComputedStyle(node).display), 'none');
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  const box = await mobileDemo.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 320);
  if (out) await mobile.screenshot({ path: `${out}/docs-mobile.png` });
  console.log('✓ Documentation motion, all eight examples, guide examples, and mobile reduced motion');
} finally {
  await browser?.close();
  server.close();
}
