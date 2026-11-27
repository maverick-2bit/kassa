// Baut public/index.html: eine einzelne, ohne Internet/Server nutzbare Datei
// (auch per Doppelklick lokal öffenbar). Bettet den QR-Generator (aus dem
// installierten `qrcode`-Paket) und das Logo ein.
//   node scripts/tischnummern/build.mjs
// Veröffentlichen (Cloudflare Workers, Konfiguration: wrangler.jsonc):
//   npx wrangler deploy --config scripts/tischnummern/wrangler.jsonc
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const pnpm = join(root, 'node_modules', '.pnpm');
const pick = (prefix) => {
  const d = readdirSync(pnpm).filter((n) => n.startsWith(prefix)).sort().pop();
  if (!d) throw new Error(`${prefix} nicht in node_modules/.pnpm gefunden (pnpm install ausführen)`);
  return join(pnpm, d, 'node_modules', prefix.split('@')[0]);
};

const { buildSync } = createRequire(import.meta.url)(pick('esbuild@'));
const qrcodeDir = pick('qrcode@');

const bundle = buildSync({
  stdin: {
    contents: `window.QR = require('./lib/core/qrcode');`,
    resolveDir: qrcodeDir,
  },
  bundle: true,
  minify: true,
  format: 'iife',
  platform: 'browser',
  write: false,
}).outputFiles[0].text;

const logo = readFileSync(join(here, 'logo.webp')).toString('base64');
const html = readFileSync(join(here, 'template.html'), 'utf8')
  .replace('/*__QR_LIB__*/', () => bundle.replace(/<\/script/gi, '<\\/script'))
  .replace('__LOGO_BASE64__', () => logo);

mkdirSync(join(here, 'public'), { recursive: true });
writeFileSync(join(here, 'public', 'index.html'), html);
console.log(`public/index.html geschrieben (${(html.length / 1024).toFixed(0)} KB)`);
