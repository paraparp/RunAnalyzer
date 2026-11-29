// La fuente de Material Symbols se pide recortada a los iconos que usa la app
// (index.html, `icon_names`). Un icono que no esté en esa lista se pinta como
// texto ("healing" en vez del icono), sin error en ningún sitio: este test lo caza.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const listed = (html.match(/icon_names=([a-z_,]+)/)?.[1] ?? '').split(',').filter(Boolean);

const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = join(dir, e.name);
  if (e.isDirectory()) return e.name === 'node_modules' ? [] : files(p);
  return /\.jsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [p] : [];
});

// Nombres usados: el texto de un <span className="material-symbols-outlined">,
// las props `icon="…"`/`icon: '…'` y las cadenas de las líneas que montan el
// icono a partir de un mapa o un ternario (…_ICON, material-symbols).
function usedIcons() {
  const used = new Set();
  for (const f of files(join(ROOT, 'src'))) {
    const src = readFileSync(f, 'utf8');
    // Las props `icon="…"` llegan a un componente que pinta el span en otro archivo.
    for (const m of src.matchAll(/\bicon(?:=|:\s*)['"]([a-z_]+)['"]/g)) used.add(m[1]);
    if (!src.includes('material-symbols-outlined')) continue;
    for (const m of src.matchAll(/material-symbols-outlined[^>]*>([a-z_]+)</g)) used.add(m[1]);
    for (const line of src.split('\n')) {
      if (!/_ICON\s*=|material-symbols-outlined[^>]*>\{/.test(line)) continue;
      for (const m of line.matchAll(/['"]([a-z]+(?:_[a-z]+)*)['"]/g)) used.add(m[1]);
    }
  }
  return used;
}

describe('fuente de iconos recortada', () => {
  it('index.html pide todos los iconos que usa la app', () => {
    expect(usedIcons().size).toBeGreaterThanOrEqual(listed.length);
    const missing = [...usedIcons()].filter((n) => !listed.includes(n));
    expect(missing, 'Añádelos a icon_names en index.html').toEqual([]);
  });
  it('icon_names va en orden alfabético (Google Fonts lo exige)', () => {
    expect(listed).toEqual([...listed].sort());
  });
});
