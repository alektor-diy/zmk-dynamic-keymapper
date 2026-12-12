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
    assert.match(await page.locator('#map-mode-hint').innerText(), /すぐに保存/);
    const singleColumn = async prefix => {
      const rows = page.locator('#' + prefix + '-extra-keys details');
      assert.ok(await rows.count() > 1);
      assert.ok(await rows.evaluateAll(nodes => nodes.every(node => node.clientWidth >= node.parentElement.clientWidth - 2)));
    };
    await singleColumn('map');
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
    await page.setViewportSize({ width: 1366, height: 768 });
    const paletteTop = () => page.locator('#map-palette').evaluate(node => node.getBoundingClientRect().top + scrollY);
    // The sticky header and the entire search row should travel together.
    for (const offset of [7, 52, 190]) {
      await page.evaluate(delta => scrollTo(0, document.querySelector('#map-form').offsetTop + delta), offset);
      assert.ok(await page.evaluate(() => {
        const header = document.querySelector('.map-toolbar').getBoundingClientRect();
        const input = document.querySelector('#map-search');
        const box = input.getBoundingClientRect();
        return header.top === 0 && box.top > 0 && box.bottom <= header.bottom &&
          [box.top + 1, box.bottom - 1].every(y => document.elementFromPoint(box.left + 20, y) === input);
      }), 'search field is fully exposed at scroll offset ' + offset);
    }
    await page.locator('#map-assignment-title').click();
    await page.waitForFunction(() => document.querySelector('#map-assignment-title').getBoundingClientRect().top >= 0);
    await page.locator('#map-assignment-title').click();
    await page.evaluate(() => scrollTo(0, 0));
    const beforeSave = await paletteTop();
    assert.ok(await page.locator('#map-palette').evaluate(node =>
      node.getBoundingClientRect().bottom + scrollY <= innerHeight), 'basic keys fit at 1366×768');
    await page.locator('#map-palette button[data-code="458756"]').click(); // HID A
    await page.waitForFunction(() => document.querySelector('#map-result').textContent.includes('保存しました'));
    assert.equal(await page.locator('#map-keyboard button[data-position="1"]').getAttribute('aria-pressed'), 'true');
    assert.ok(Math.abs(await paletteTop() - beforeSave) < 1, 'save feedback moved the palette');
    await page.locator('#rename-layer').click();
    await page.locator('#layer-name').fill('Work');
    await page.locator('#save-layer-name').click();
    await page.locator('#map-layers button[aria-pressed="true"]').filter({ hasText: 'Work' }).waitFor();
    assert.match(await page.locator('#map-current').innerText(), /Work \/ 位置 1/);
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
    await physicalKey.focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.position), '1');
    assert.equal(await physicalKey.getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('Enter');
    await page.keyboard.press('/');
    const search = page.locator('#map-search');
    assert.ok(await search.evaluate(node => node === document.activeElement));
    await search.fill('音量');
    const results = page.locator('#map-match-list button');
    assert.equal(await results.count(), 2);
    const quick = page.locator('#map-modifiers input');
    await quick.first().check();
    await quick.nth(1).check();
    assert.equal(await page.locator('#map-assignment').evaluate(node => node.open), false);
    await search.fill('Ｆ１３');
    await search.press('Enter');
    assert.equal(await page.locator('#map-keyboard [aria-pressed="true"]').getAttribute('data-position'), '1');
    assert.ok(await results.first().evaluate(node => node === document.activeElement));
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('#map-keyboard [data-position="1"]').title.includes('F13'));
    assert.equal(await page.locator('#map-keyboard [aria-pressed="true"]').getAttribute('data-position'), '2');
    assert.match(await page.locator('#map-keyboard [data-position="1"]').getAttribute('title'), /LC\(LS\(F13\)\)/);
    assert.equal(await page.locator('#map-modifiers input:checked').count(), 0);
    await page.waitForFunction(() => document.activeElement.closest('#map-match-list') !== null);
    await page.locator('#map-auto').uncheck();
    await quick.last().check();
    await search.fill('C_VOL_UP');
    await results.first().click();
    await page.locator('#map-save:enabled').waitFor();
    assert.match(await page.locator('#map-result').innerText(), /未保存/);
    assert.ok(await page.locator('#map-parameters [data-key-modifier]').last().isChecked());
    await search.fill('no-such-key-123');
    await search.press('Enter');
    assert.match(await page.locator('#map-match-count').innerText(), /一致するキーがありません/);
    assert.ok(await page.locator('#map-save').isEnabled());
    await page.locator('#map-search-clear').click();
    await page.locator('#map-save').click();
    await page.waitForFunction(() => document.querySelector('#map-keyboard [data-position="2"]').title.includes('C_VOL_UP'));
    await page.locator('#map-assignment-title').click();
    await page.locator('#map-auto').check();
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
    await page.setViewportSize({ width: 1366, height: 768 });
    const checkSavePosition = async selector => {
      await page.evaluate(() => scrollTo(0, 0));
      assert.ok(await page.locator(selector).evaluate(button => {
        const box = button.getBoundingClientRect();
        return box.top >= 0 && box.bottom <= innerHeight &&
          document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === button;
      }), selector + ' visible on laptop');
    };
    await page.locator('#show-combos').click();
    await page.locator('#combo-new').click();
    await checkSavePosition('#save');
    await page.locator('#keyboard button[data-position="0"]').click();
    await page.locator('#keyboard button[data-position="1"]').click();
    await page.locator('#combo-pick-usage').click();
    const picker = page.locator('#usage-picker');
    const usageSearch = page.locator('#usage-search');
    const usageResults = page.locator('#usage-match-list button');
    const originalUsage = await page.locator('#usage').inputValue();
    await singleColumn('usage');
    await page.locator('#usage-extra-keys summary').first().click();
    await usageSearch.fill('音量');
    assert.equal(await usageResults.count(), 2);
    await page.locator('#usage-search-clear').click();
    assert.ok(await page.locator('#usage-extra-keys details').first().evaluate(node => node.open));
    await page.mouse.click(5, 5);
    assert.equal(await picker.isVisible(), false);
    assert.equal(await page.locator('#usage').inputValue(), originalUsage);
    await page.locator('#combo-pick-usage').click();
    await usageSearch.fill('F13');
    await usageSearch.press('Enter');
    assert.ok(await picker.isVisible());
    await page.keyboard.press('Enter');
    assert.equal(await picker.isVisible(), false);
    await page.locator('#save').click();
    await page.waitForFunction(() => document.querySelector('#combo-result').textContent.includes('保存'));
    assert.equal(await page.locator('#combo-list > li').count(), 3);
    await screenshot('renewal-combos');
    await page.locator('#show-macros').click();
    await page.locator('#macro-list button').first().click();
    await checkSavePosition('#macro-save');
    const macroRows = page.locator('#macro-steps li');
    const rowCount = await macroRows.count();
    await page.locator('#macro-add').click();
    await macroRows.last().getByRole('button', { name: /上へ/ }).click();
    assert.match(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), /上へ/);
    await macroRows.nth(rowCount - 1).getByRole('button', { name: /削除/ }).click();
    assert.equal(await macroRows.count(), rowCount);
    assert.ok(await macroRows.last().locator('select').first().evaluate(n => n === document.activeElement));
    assert.ok((await page.locator('#macro-step-count').innerText()).startsWith(rowCount + ' /'));
    await page.locator('#macro-cancel').click();
    const macroPick = page.locator('#macro-steps').getByText('キーを選ぶ').first();
    const macroBefore = await page.locator('#macro-steps').innerText();
    await macroPick.click();
    await page.locator('#usage-modifiers input').first().check();
    await page.mouse.click(5, 5);
    assert.equal(await picker.isVisible(), false);
    assert.equal(await page.locator('#macro-steps').innerText(), macroBefore);
    await macroPick.click();
    await page.locator('#usage-modifiers input').first().check();
    await usageSearch.fill('Ｆ１３');
    await usageResults.first().click();
    assert.match(await page.locator('#macro-steps').innerText(), /LC\(F13\)/);
    await page.locator('#macro-add').click();
    assert.match(await page.locator('#macro-draft-state').innerText(), /未保存/);
    await page.locator('#macro-save').click();
    await page.waitForFunction(() => document.querySelector('#macro-draft-state').textContent === '保存済み');
    await screenshot('renewal-macros');
    await page.locator('#show-trackball').click();
    await checkSavePosition('#trackball-save');
    const modes = page.locator('.trackball-card fieldset');
    assert.equal(await modes.count(), 2);
    assert.ok(await modes.evaluateAll(([a, b]) => a.offsetTop === b.offsetTop));
    await page.setViewportSize({ width: 320, height: 800 });
    assert.ok(await modes.evaluateAll(([a, b]) => a.offsetTop < b.offsetTop));
    await page.setViewportSize({ width: 1366, height: 768 });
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
