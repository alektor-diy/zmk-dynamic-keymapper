// Browser regression check for the static UI. Requires Playwright and Chrome.
// NODE_PATH may point at an existing Playwright installation; no app dependency
// or development server is needed. All device writes use the in-memory demo.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

test('renewed UI preserves demo editing and works at narrow widths', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // Serve only repository assets; do not send test traffic to analytics.
    const root = path.resolve(__dirname, '../docs');
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.hostname !== 'localhost') return route.abort();
      const file = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)));
      if (!file.startsWith(root + path.sep)) return route.fulfill({ status: 403, body: '' });
      const contentType = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' :
        file.endsWith('.svg') ? 'image/svg+xml' : 'text/html';
      await route.fulfill({ status: fs.existsSync(file) ? 200 : 404,
        body: fs.existsSync(file) ? fs.readFileSync(file) : 'Not found', contentType });
    });
    const screenshot = async name => {
      if (!process.env.ZDKM_SCREENSHOTS) return;
      fs.mkdirSync(process.env.ZDKM_SCREENSHOTS, { recursive: true });
      await page.evaluate(() => scrollTo(0, 0));
      await page.screenshot({ path: path.join(process.env.ZDKM_SCREENSHOTS, name + '.png'), fullPage: true });
    };
    const noOverflow = async label => {
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), label);
    };
    await page.goto('http://localhost:8766/');
    await page.locator('#connection-help').waitFor({ state: 'visible' });
    await screenshot('renewal-disconnected');
    for (const width of [320, 768, 1280, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await noOverflow('disconnected at ' + width);
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('#demo').click();
    await page.locator('#map-keyboard button').first().waitFor();
    assert.equal(await page.locator('#connection-help').isVisible(), false);
    const physicalKey = page.locator('#map-keyboard button[data-position="0"]');
    await physicalKey.click();
    assert.match(await page.locator('#map-current').innerText(), /Base \/ 位置 0/);
    assert.match(await page.locator('#map-mode-hint').innerText(), /クリックで保存/);
    const groups = page.locator('#map-extra-keys details');
    assert.ok(await groups.count() > 5);
    assert.equal(await page.locator('#map-extra-keys details[open]').count(), 0);
    const bluetooth = page.locator('#map-extra-keys details[data-key-group="Bluetooth"]');
    await bluetooth.locator('summary').click();
    assert.equal(await bluetooth.locator('button').first().isVisible(), true);
    await page.locator('#map-jis').click();
    assert.equal(await bluetooth.getAttribute('open'), '');
    await page.locator('#map-us').click();
    await bluetooth.locator('summary').click();
    // Automatic save and advance retain the existing default semantics.
    await page.locator('#map-palette button[data-code="458756"]').click(); // HID A
    await page.waitForFunction(() => document.querySelector('#map-result').textContent.includes('保存しました'));
    assert.equal(await page.locator('#map-keyboard button[data-position="1"]').getAttribute('aria-pressed'), 'true');
    await physicalKey.click();
    assert.match(await page.locator('#map-current').innerText(), /現在 A/);
    // Detailed edits require explicit save; the automatic-mode control explains
    // why it is unavailable while the details are open.
    await page.locator('#map-assignment-title').click();
    await page.waitForFunction(() => document.querySelector('#map-auto').disabled);
    assert.match(await page.locator('#map-mode-hint').innerText(), /保存ボタン/);
    await page.locator('#map-palette button[data-code="458757"]').click(); // HID B
    assert.match(await page.locator('#map-result').innerText(), /未保存/);
    await page.locator('#map-save').click();
    await page.waitForFunction(() => document.querySelector('#map-result').textContent.includes('保存しました'));
    assert.match(await page.locator('#map-current').innerText(), /現在 B/);
    await page.locator('#map-assignment-title').click();
    await page.waitForFunction(() => !document.querySelector('#map-auto').disabled);
    await screenshot('renewal-keymap');
    // A selected physical key remains reachable with the keyboard.
    await physicalKey.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    assert.ok(await physicalKey.evaluate(node => node.matches(':focus-visible')));
    // Sticky selection context must not cover the next keyboard-focused key.
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await page.locator('#map-palette button').first().focus();
    await page.keyboard.press('Tab');
    assert.ok(await page.evaluate(() => document.activeElement.getBoundingClientRect().top >=
      document.querySelector('.map-toolbar').getBoundingClientRect().bottom));

    for (const width of [320, 768, 1280, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await noOverflow('keymap at ' + width);
      for (const id of ['show-combos', 'show-macros', 'show-trackball']) {
        await page.locator('#' + id).click();
        await noOverflow(id + ' at ' + width);
      }
      await page.locator('#show-keymap').click();
    }
    await page.setViewportSize({ width: 320, height: 900 });
    await page.waitForFunction(() => document.querySelector('.map-keyboard-surface').tabIndex === 0);
    assert.equal(await page.locator('.map-keyboard-surface + .overflow-hint').isVisible(), true);
    await page.locator('#map-extra-keys summary').evaluateAll(nodes => nodes.forEach(node => node.parentElement.open = true));
    await noOverflow('expanded key groups at 320');
    // Long names wrap within the layer picker instead of widening the page.
    const layerButton = page.locator('#map-layers button').first();
    const originalLayer = await layerButton.innerText();
    await layerButton.evaluate(node => node.textContent = 'LongLayerName'.repeat(5));
    await noOverflow('long layer name at 320');
    await layerButton.evaluate((node, text) => node.textContent = text, originalLayer);
    await page.locator('#map-extra-keys details').evaluateAll(nodes => nodes.forEach(node => node.open = false));
    await screenshot('renewal-mobile');
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('#show-combos').click();
    await page.locator('#combo-new').click();
    await page.locator('#keyboard button[data-position="0"]').click();
    await page.locator('#keyboard button[data-position="1"]').click();
    await page.locator('#combo-pick-usage').click();
    await page.locator('#usage-search').fill('F13');
    await page.locator('#usage-extra-keys button').first().click();
    await page.locator('#save').click();
    await page.waitForFunction(() => document.querySelector('#combo-result').textContent.includes('保存'));
    assert.equal(await page.locator('#combo-list > li').count(), 3);
    await screenshot('renewal-combos');
    await page.locator('#show-macros').click();
    await page.locator('#macro-list button').first().click();
    await page.locator('#macro-add').click();
    assert.match(await page.locator('#macro-draft-state').innerText(), /未保存/);
    await page.locator('#macro-save').click();
    await page.waitForFunction(() => document.querySelector('#macro-draft-state').textContent === '保存済み');
    await screenshot('renewal-macros');
    await page.locator('#show-trackball').click();
    const ratio = page.locator('.trackball-ratio-number input').first();
    await ratio.fill('1.5');
    await ratio.dispatchEvent('change');
    await page.waitForFunction(() => !document.querySelector('#trackball-save').disabled);
    await page.locator('#trackball-save').click();
    await page.waitForFunction(() => document.querySelector('#trackball-result').textContent.includes('保存しました'));
    await screenshot('renewal-trackball');
    const download = page.waitForEvent('download');
    await page.locator('#backup-export').click();
    const backup = await download;
    assert.match(backup.suggestedFilename(), /\.json$/);
    // Text expansion is checked in addition to narrow viewport reflow.
    await page.evaluate(() => document.documentElement.style.zoom = '2');
    await noOverflow('200% CSS zoom');
    await page.evaluate(() => document.documentElement.style.zoom = '');
    await page.locator('#demo').click();
    await page.locator('#connection-help').waitFor({ state: 'visible' });
    assert.deepEqual(errors, []);
    console.log('Checked demo saves, explicit/automatic modes, category access, key focus, backup download, 4 widths and 200% CSS zoom. USB hardware and key test require a device.');
  } finally {
    await browser.close();
  }
});
