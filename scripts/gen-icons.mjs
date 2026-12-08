// Genera el favicon y los iconos de la PWA desde el trazado del logo
// (src/lib/logoMark.js) y el color de la app (src/lib/brand.js).
// Uso: node scripts/gen-icons.mjs
import sharp from 'sharp';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { logoSvg } from '../src/lib/logoMark.js';
import { BRAND } from '../src/lib/brand.js';

const out = (f) => fileURLToPath(new URL(`../public/${f}`, import.meta.url));
// Icono de app: baldosa oscura, figura clara y líneas en aguamarina.
const tile = { ink: '#f7f8f8', speed: BRAND[300], background: '#0f1011' };

const png = (svg, file) => sharp(Buffer.from(svg)).png().toFile(out(file));

// Favicon vectorial con esquinas redondeadas.
await writeFile(out('logo.svg'), logoSvg({ ...tile, padding: 0.12, radius: 0.22 }));

const jobs = [
  ['logo.png', 512, { padding: 0.12, radius: 0.22 }],
  ['pwa-64x64.png', 64, { padding: 0.12 }],
  ['pwa-192x192.png', 192, { padding: 0.12 }],
  ['pwa-512x512.png', 512, { padding: 0.12 }],
  ['apple-touch-icon-180x180.png', 180, { padding: 0.14 }],
  // Maskable: el sistema recorta en círculo, el trazado va dentro del 80 % central.
  ['maskable-icon-192x192.png', 192, { padding: 0.22 }],
  ['maskable-icon-512x512.png', 512, { padding: 0.22 }],
];
for (const [file, size, opts] of jobs) {
  await png(logoSvg({ ...tile, size, ...opts }), file);
  console.log('ok', file);
}
