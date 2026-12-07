import { useEffect, useState } from 'react';
import { reverseGeocodeBatch } from '../lib/reverseGeocode';

// Nombres de lugar para puntos de salida, con caché persistente.
// La clave redondea a 3 decimales (~100 m): salidas desde casa comparten nombre
// y no repiten consulta a Nominatim (1 req/s, ver reverseGeocode.js).
const STORAGE_KEY = 'placeNames:v1';
export const placeKey = (latlng) =>
  latlng?.length >= 2 ? `${latlng[0].toFixed(3)},${latlng[1].toFixed(3)}` : null;

function loadCache() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {}; } catch { return {}; }
}

/** latlngs: [[lat,lng], ...] → { [placeKey]: "Barrio, Ciudad" } */
export function usePlaceNames(latlngs, lang = 'es') {
  const [names, setNames] = useState(loadCache);

  const missing = [...new Set(latlngs.map(placeKey).filter((k) => k && !(k in names)))];
  const missingSig = missing.join('|');

  useEffect(() => {
    if (!missing.length) return;
    const controller = new AbortController();
    const points = missing.map((key) => ({ key, centroid: key.split(',').map(Number) }));
    reverseGeocodeBatch(points, { lang, signal: controller.signal })
      .then((found) => {
        const next = { ...loadCache() };
        for (const p of points) next[p.key] = null; // no reintentar fallos en bucle
        for (const f of found) next[f.key] = f.area ? `${f.local}, ${f.area}` : f.local;
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* cuota */ }
        setNames(next);
      })
      .catch(() => {});
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missingSig, lang]);

  return names;
}
