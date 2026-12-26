import { createHash } from 'node:crypto';
import { copyFile, lstat, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
const source = join(root, 'docs');
const dist = join(root, 'dist');
const output = join(dist, 'zdkm');

export const assets = Object.freeze([
  'index.html', 'behaviors.html', 'styles.css', 'zdkm-icon.svg',
  'app.js', 'serial.js', 'backup.js', 'editors.js', 'demo.js',
  'keycodes.js', 'extra-keycodes.js', 'bluetooth.js', 'trackball.js', 'unlock-guide.js',
]);

// Fail closed on symlinks or unexpected files. Never recursively delete files.
async function directory(path) {
  await mkdir(path, { recursive: true });
  const stat = await lstat(path);
  if (!stat.isDirectory() || stat.isSymbolicLink() || await realpath(path) !== path)
    throw new Error('Unsafe directory: ' + path);
}
await directory(dist);
await directory(output);
const allowed = new Set([...assets, '_headers']);
for (const name of await readdir(output)) {
  const entry = await lstat(join(output, name));
  if (!allowed.has(name) || !entry.isFile() || entry.isSymbolicLink())
    throw new Error('Unexpected file in deployment output: ' + name);
}
for (const name of assets) {
  const from = join(source, name);
  const entry = await lstat(from);
  if (!entry.isFile() || entry.isSymbolicLink() || await realpath(from) !== from)
    throw new Error('Invalid asset: ' + name);
}
const html = (await readFile(join(source, 'index.html'), 'utf8')).replace(/\r\n/g, '\n');
const script = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)];
if (script.length !== 1 || script[0][1] !== ' type="module"') throw new Error('Unexpected bootstrap scripts');
const hash = createHash('sha256').update(script[0][2], 'utf8').digest('base64');
const policy = "default-src 'none'; script-src 'self' 'sha256-" + hash + "'; style-src 'self'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; worker-src 'none'";
const meta = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)?.[1];
if (meta !== policy) throw new Error('Bootstrap CSP mismatch. Review docs/index.html before deploying.');
const guide = (await readFile(join(source, 'behaviors.html'), 'utf8')).replace(/\r\n/g, '\n');
if (!guide.includes("script-src 'none'") || /<script\b/i.test(guide)) throw new Error('Guide CSP mismatch');
for (const name of assets) await copyFile(join(source, name), join(output, name));
await writeFile(join(output, '_headers'), [
  '/*',
  '  Content-Security-Policy: ' + policy + "; frame-ancestors 'none'",
  '  Permissions-Policy: serial=(self), usb=(), hid=(), bluetooth=(), camera=(), microphone=(), geolocation=()',
  '  X-Content-Type-Options: nosniff',
  '  X-Frame-Options: DENY',
  '  Referrer-Policy: no-referrer',
  '  Strict-Transport-Security: max-age=31536000',
  '  Cross-Origin-Opener-Policy: same-origin',
  '',
].join('\n'), 'utf8');
console.log('Built ' + assets.length + ' explicitly allowlisted assets plus _headers.');
