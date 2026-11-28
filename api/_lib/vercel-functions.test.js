// Vercel (plan Hobby) admite como mucho 12 funciones serverless por despliegue:
// cada .js de `api/` fuera de carpetas/archivos con `_` cuenta como una. Pasar de
// 12 no rompe nada en local ni en los tests, solo el despliegue de producción
// (ya pasó con /api/push/test). Este test lo detecta antes del push.
// Si hace falta un endpoint nuevo: añadir una acción a una función existente
// (p. ej. los `[action].js` o `?action=` en api/sync.js) más un rewrite en vercel.json.
import { describe, it, expect } from 'vitest';
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const API = fileURLToPath(new URL('..', import.meta.url));
const MAX_FUNCTIONS = 12;

function functionsIn(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name.startsWith('_') || e.name.startsWith('.')) return [];
    const path = join(dir, e.name);
    if (e.isDirectory()) return functionsIn(path);
    return /\.(js|ts|mjs)$/.test(e.name) && !/\.test\./.test(e.name) ? [relative(API, path)] : [];
  });
}

describe('límite de funciones de Vercel Hobby', () => {
  it(`api/ no pasa de ${MAX_FUNCTIONS} funciones serverless`, () => {
    const fns = functionsIn(API);
    expect(fns.length, `Hay ${fns.length} funciones:\n${fns.join('\n')}`).toBeLessThanOrEqual(MAX_FUNCTIONS);
  });
});
