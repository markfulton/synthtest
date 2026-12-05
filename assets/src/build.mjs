// Rebuilds every image in assets/ from the pages in this folder. Run from the root of the project:
//   SHARP_FROM=<a package.json beside an installed sharp> node assets/src/build.mjs
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const run = (...a) => { const r = spawnSync(process.execPath, ['assets/src/render.mjs', ...a.map(String)], { stdio: 'inherit' }); if (r.status) process.exit(r.status); };
const sharp = createRequire(process.env.SHARP_FROM ? resolve(process.env.SHARP_FROM) : import.meta.url)('sharp');

// Wordmark: the lockup SVGs, 1080 wide, shown at 360.
for (const k of ['light', 'dark']) await sharp(`assets/src/lockup-${k}.svg`, { limitInputPixels: false }).resize({ width: 1080 }).png().toFile(`assets/logo-${k}.png`);
// Hero: the real overlay on the demo page, 1280 by 800 at two times, saved 1800 wide.
run('demo', 'assets/hero.png', 1280, 800, 2, '', 1800);
// Buttons: three times scale, cropped to their own edges.
for (const b of ['test', 'case', 'install', 'buy']) run(`assets/src/buttons.html#${b}`, `assets/btn-${b}.png`, 520, 72, 3, 'transparent', 'trim');
// Package chart, 900 by 400 at two times.
run('assets/src/packages.html', 'assets/packages.png', 900, 400, 2, 'transparent');
// Social preview, 1280 by 640.
run('assets/src/social-preview.html', 'assets/social-preview.png', 1280, 640, 2, '', 1280);
