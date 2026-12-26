import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile, readdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
const root = new URL('../', import.meta.url);
const files = ['index.html','behaviors.html','styles.css','zdkm-icon.svg','app.js','serial.js','backup.js','editors.js','demo.js','keycodes.js','extra-keycodes.js','bluetooth.js','trackball.js','unlock-guide.js'];
test('Cloudflare build is a byte-exact allowlist, with headers matching the bootstrap', async () => {
  execFileSync(process.execPath, ['tools/build-cloudflare.mjs'], { cwd: root, stdio: 'pipe' });
  const dir = new URL('dist/zdkm/', root);
  assert.deepEqual((await readdir(dir)).sort(), [...files, '_headers'].sort());
  for (const file of files) assert.deepEqual(await readFile(new URL(file, dir)), await readFile(new URL('docs/' + file, root)));
  const html = (await readFile(new URL('index.html', dir),'utf8')).replace(/\r\n/g,'\n');
  const hash = createHash('sha256').update(html.match(/<script type="module">([\s\S]*?)<\/script>/)[1]).digest('base64');
  const headers = await readFile(new URL('_headers',dir),'utf8');
  assert.match(headers, /frame-ancestors 'none'/);
  assert.ok(headers.includes("'sha256-"+hash+"'"));
  assert.match(headers,/serial=\(self\), usb=\(\), hid=\(\), bluetooth=\(\)/);
  assert.match(headers,/X-Content-Type-Options: nosniff/);
  assert.match(headers,/X-Frame-Options: DENY/);
  assert.match(headers,/Referrer-Policy: no-referrer/);
  const config=JSON.parse(await readFile(new URL('wrangler.json',root),'utf8'));
  assert.equal(config.assets.directory,'./dist/zdkm');
  assert.equal(config.preview_urls,false);
  assert.equal(config.assets.not_found_handling,'none');
  assert.equal(config.main,undefined);
});
test('migration notice is static and cannot run the old editor', async () => {
  for(const n of ['index.html','behaviors.html']){
    const html=await readFile(new URL('migration-notice/'+n,root),'utf8');
    assert.doesNotMatch(html,/<script\b|<form\b|<iframe\b|navigator\.serial/i);
    assert.match(html,/https:\/\/zmk-dynamic-keymapper\.askey\.workers\.dev\//);
    assert.match(html,/default-src 'none'/);
  }
});
