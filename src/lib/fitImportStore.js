// Almacén de actividades importadas de .fit (`fit_imports` en cloudStorage).
// Separado de lib/fitImport para que App no arrastre el SDK de Garmin al
// arranque: el parser solo se carga al importar un archivo.
import cloudStorage from './cloudStorage';

export const FIT_IMPORTS_KEY = 'fit_imports';
export const FIT_IMPORTS_EVENT = 'fit_imports_changed';
const DUP_WINDOW_MS = 2 * 60 * 1000;

export function readFitImports() {
  try {
    const v = JSON.parse(cloudStorage.getItem(FIT_IMPORTS_KEY) || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function persist(list) {
  cloudStorage.setItem(FIT_IMPORTS_KEY, JSON.stringify(list));
  try { window.dispatchEvent(new Event(FIT_IMPORTS_EVENT)); } catch { /* sin window */ }
}

/** Añade (o sustituye por id) actividades importadas. Devuelve cuántas eran nuevas. */
export function saveFitImports(activities) {
  const list = readFitImports();
  let added = 0;
  for (const a of activities) {
    const i = list.findIndex((x) => x.id === a.id);
    if (i >= 0) list[i] = a; else { list.push(a); added++; }
  }
  list.sort((a, b) => new Date(b.start_date) - new Date(a.start_date));
  persist(list);
  return added;
}

export function deleteFitImport(id) {
  persist(readFitImports().filter((a) => a.id !== id));
}

/**
 * Actividades de Strava + importadas, sin duplicar: una importada cuyo inicio
 * cae a menos de 2 min de una de Strava es la misma salida y se descarta.
 * Devuelve la lista ordenada de más reciente a más antigua.
 */
export function mergeFitImports(stravaActivities, imports) {
  const base = Array.isArray(stravaActivities) ? stravaActivities : [];
  if (!Array.isArray(imports) || !imports.length) return base;
  const starts = base.map((a) => new Date(a.start_date).getTime()).filter(Number.isFinite);
  const extra = imports.filter((f) => {
    const t = new Date(f.start_date).getTime();
    return !starts.some((st) => Math.abs(st - t) < DUP_WINDOW_MS);
  });
  if (!extra.length) return base;
  return [...base, ...extra].sort((a, b) => new Date(b.start_date) - new Date(a.start_date));
}
