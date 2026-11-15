/**
 * Build the web bundle Capacitor ships inside the Android app.
 *
 * The PWA has no bundler and no build step, so this copies the static app into
 * `www/` — the one thing Capacitor needs. Paths stay relative, which is why the
 * same files work both from a web server and from the app's local origin.
 *
 * It also bundles the Capacitor plugins (the app itself cannot import npm
 * packages without a bundler) and records whether an Adhan file was dropped
 * into android/app/src/main/res/raw.
 *
 *   npm run build:web
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'www');

/** Everything the app needs at runtime — nothing from server/, tests/ or node_modules. */
const ENTRIES = [
  'index.html',
  'sw.js',
  'manifest.webmanifest',
  'css',
  'js',
  'icons',
  'assets',
];

/** Raw resources Android can play as a notification sound. */
const ADHAN_CANDIDATES = ['adhan.mp3', 'adhan.ogg', 'adhan.m4a', 'adhan.wav'];

async function countFiles(dir) {
  let total = 0;
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) total += await countFiles(path.join(dir, entry.name));
    else total += 1;
  }
  return total;
}

async function copyApp() {
  for (const entry of ENTRIES) {
    const from = path.join(ROOT, entry);
    const to = path.join(OUT, entry);
    try {
      const stat = await fs.stat(from);
      if (stat.isDirectory()) await fs.cp(from, to, { recursive: true });
      else await fs.copyFile(from, to);
    } catch (error) {
      if (error.code === 'ENOENT') {
        console.error(`[build:web] missing ${entry}`);
        process.exitCode = 1;
        continue;
      }
      throw error;
    }
  }
}

async function bundlePlugins() {
  await build({
    entryPoints: [path.join(ROOT, 'src/native-plugins.js')],
    outfile: path.join(OUT, 'js/native-plugins.js'),
    bundle: true,
    format: 'iife',
    target: 'es2019',
    minify: true,
    legalComments: 'none',
    logLevel: 'silent',
  });
}

async function detectAdhan() {
  const rawDir = path.join(ROOT, 'android/app/src/main/res/raw');
  for (const name of ADHAN_CANDIDATES) {
    try {
      await fs.access(path.join(rawDir, name));
      return { adhanSound: 'adhan', file: name };
    } catch {
      /* try the next extension */
    }
  }
  return { adhanSound: null, file: null };
}

async function main() {
  await fs.rm(OUT, { recursive: true, force: true });
  await fs.mkdir(OUT, { recursive: true });

  await copyApp();
  await bundlePlugins();

  const adhan = await detectAdhan();
  await fs.writeFile(
    path.join(OUT, 'native-config.json'),
    JSON.stringify({ platform: 'android', adhanSound: adhan.adhanSound, adhanFile: adhan.file }, null, 2),
  );

  const files = await countFiles(OUT);
  console.log(
    `[build:web] www/ ready — ${files} files · adhan: ${adhan.file || 'none (device notification sound)'}`,
  );
}

main().catch((error) => {
  console.error('[build:web] failed', error);
  process.exit(1);
});
