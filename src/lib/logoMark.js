// Trazado del logo: LA fuente única. Lo usan el componente <Logo> y
// scripts/gen-icons.mjs (favicon e iconos de la PWA). La figura va en el color
// del texto y las líneas de velocidad en el color de la app (lib/brand.js).
export const LOGO_VIEWBOX = '26 26 460 460';

// Cuerpo del corredor: trazos gruesos; la diagonal se corta en horizontal.
export const LOGO_BODY = [
  'M226 162 H338 C392 162 404 214 372 244 L130 460',
  'M338 302 C392 302 410 334 396 354 C388 366 372 372 352 372 H274',
];
export const LOGO_STROKE = 44;
export const LOGO_CLIP_Y = 442;
export const LOGO_HEAD = { cx: 440, cy: 103, r: 37 };

// Las tres líneas de velocidad.
export const LOGO_SPEED = [
  'M116 234 L146 204 H328 L298 234 Z',
  'M36 280 L66 250 H284 L254 280 Z',
  'M62 330 L92 298 H236 L206 330 Z',
];

/** SVG completo como texto, para generar iconos fuera de React. */
export function logoSvg({ ink, speed, background = null, size = 512, padding = 0, radius = 0 }) {
  const [x, y, w] = LOGO_VIEWBOX.split(' ').map(Number);
  // `padding` amplía la caja alrededor del trazado (zona segura de los iconos maskable).
  const pad = (w * padding) / (1 - 2 * padding);
  const vb = `${x - pad} ${y - pad} ${w + 2 * pad} ${w + 2 * pad}`;
  const bg = background
    ? `<rect x="${x - pad}" y="${y - pad}" width="${w + 2 * pad}" height="${w + 2 * pad}" rx="${radius * (w + 2 * pad)}" fill="${background}"/>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${size}" height="${size}">${bg}`
    + `<defs><clipPath id="c"><rect x="0" y="0" width="512" height="${LOGO_CLIP_Y}"/></clipPath></defs>`
    + `<g clip-path="url(#c)" fill="none" stroke="${ink}" stroke-width="${LOGO_STROKE}" stroke-linejoin="round">`
    + LOGO_BODY.map((d) => `<path d="${d}"/>`).join('')
    + `</g><circle cx="${LOGO_HEAD.cx}" cy="${LOGO_HEAD.cy}" r="${LOGO_HEAD.r}" fill="${ink}"/>`
    + `<g fill="${speed}">${LOGO_SPEED.map((d) => `<path d="${d}"/>`).join('')}</g></svg>`;
}
