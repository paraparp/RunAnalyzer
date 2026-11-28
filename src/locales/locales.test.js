import { describe, it, expect } from 'vitest';
import en from './en';
import es from './es';

// Solo se descarga el idioma activo y no hay respaldo (src/i18n.js): una clave que
// falte en un idioma saldría en pantalla tal cual. Este test lo impide.
const flat = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? flat(v, `${p}${k}.`) : [`${p}${k}`]));

describe('locales', () => {
  it('inglés y español tienen las mismas claves', () => {
    const E = new Set(flat(en.translation));
    const S = new Set(flat(es.translation));
    expect([...E].filter((k) => !S.has(k)), 'faltan en es').toEqual([]);
    expect([...S].filter((k) => !E.has(k)), 'faltan en en').toEqual([]);
  });
});
