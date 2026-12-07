// Color de la app: LA fuente única. Cambiar aquí la escala recolorea todo:
//  · Tailwind: clases `brand-*` (y `teal-*`, alias de las clases antiguas).
//  · CSS: `--accent` de cada tema y `--brand-*` (los genera tailwind.config.js).
//  · Gráficos y SVG: `COLORS.signal*` en lib/palette.js y `BRAND` directamente.
//
// Escala aguamarina: 300 es el aguamarina puro. Los tonos para texto y botones
// están elegidos para pasar 4,5:1 de contraste en cada tema.
export const BRAND = {
  50: '#effdf8',
  100: '#d3f9ec',
  200: '#a9f1db',
  300: '#7fe6c8',
  400: '#4dd3b0',
  500: '#25b994',
  600: '#12977a',
  700: '#0f7a64',
  800: '#116152',
  900: '#124f44',
  950: '#042e28',
};

// El acento por tema: profundo sobre blanco, claro sobre negro.
export const ACCENT = {
  light: BRAND[700],
  dark: BRAND[300],
};

/** '#12977a' → '18 151 122' (canales para `rgb(var(--x) / <alpha>)`). */
export const hexChannels = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
};
