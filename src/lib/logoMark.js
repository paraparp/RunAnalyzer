// Trazado del logo: LA fuente única. Lo usan el componente <Logo> y
// scripts/gen-icons.mjs (favicon e iconos de la PWA). La figura va en el color
// del texto y las líneas de velocidad en el color de la app (lib/brand.js).
export const LOGO_VIEWBOX = '26 26 460 460';

// Cuerpo del corredor, calcado del logo original. La curva y la diagonal van
// como trazo grueso (la diagonal se corta en horizontal con LOGO_CLIP_Y); el
// arranque de la barra superior y la pierna trasera, como relleno, porque sus
// extremos van en bisel, paralelos a las líneas de velocidad.
export const LOGO_BODY = [
  'M346 163 C398 163 410 191 384 216 L127.8 466',
];
export const LOGO_FILLS = [
  'M219 185 L247 141 H350 V185 Z',
  'M373 279 C399 286 418 305 418 335 C418 364 404 378 378 378 H274 L319 333 L366 331 L342 311 Z',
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
    + `</g>${LOGO_FILLS.map((d) => `<path d="${d}" fill="${ink}"/>`).join('')}<circle cx="${LOGO_HEAD.cx}" cy="${LOGO_HEAD.cy}" r="${LOGO_HEAD.r}" fill="${ink}"/>`
    + `<g fill="${speed}">${LOGO_SPEED.map((d) => `<path d="${d}"/>`).join('')}</g></svg>`;
}
