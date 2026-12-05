// Renders one page in headless Chrome and writes a PNG.
//   node assets/src/render.mjs <page.html[#hash] | demo> <out.png> <width> <height> [scale] [transparent] [resizeToWidth | trim]
// "demo" serves this folder tree on a local port and renders demo-page.html at "/", so the
// overlay sees an ordinary web address. Run from the root of the project.
// Needs Chrome, and the sharp package only for the last argument (trim crops to the drawn pixels). Set CHROME to the browser path if it is not found.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, renameSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, normalize, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [page, out, w, h, scale = '2', transparent = '', resize = ''] = process.argv.slice(2);
const chrome = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => p && existsSync(p));
if (!chrome) throw new Error('Chrome not found. Set CHROME to its path.');

let url, server;
if (page === 'demo') {
  const root = resolve('.');
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
  server = createServer((req, res) => {
    const path = req.url.split('?')[0];
    const file = path === '/' ? join(root, 'assets/src/demo-page.html') : join(root, normalize(path));
    if (!file.startsWith(root) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(Number(process.env.DEMO_PORT) || 4319, '127.0.0.1', r));
  url = `http://127.0.0.1:${server.address().port}/`;
} else {
  const [file, hash] = page.split('#');
  url = pathToFileURL(resolve(file)).href + (hash ? '#' + hash : '');
}
const target = resolve(out);
const args = ['--headless=new', '--hide-scrollbars', '--allow-file-access-from-files', `--force-device-scale-factor=${scale}`,
  `--window-size=${w},${h}`, '--virtual-time-budget=9000', `--screenshot=${target}`];
if (transparent === 'transparent') args.push('--default-background-color=00000000');
const code = await new Promise((r) => spawn(chrome, [...args, url], { stdio: 'ignore' }).on('exit', r));
if (server) server.close();
if (code) process.exit(code);
if (resize) {
  // sharp is not a dependency of this project. Point SHARP_FROM at any package.json whose folder has it installed.
  const sharp = createRequire(process.env.SHARP_FROM ? resolve(process.env.SHARP_FROM) : import.meta.url)('sharp');
  const img = resize === 'trim' ? sharp(target).trim() : sharp(target).resize({ width: Number(resize) });
  await img.png({ compressionLevel: 9 }).toFile(target + '.tmp');
  renameSync(target + '.tmp', target);
}
console.log(target);
