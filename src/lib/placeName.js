// Nombre del pueblo/ciudad de unas coordenadas (redondeadas a ~1 km), para decir
// de dónde sale la previsión. BigDataCloud: gratis, sin clave, pensado para cliente.
// Se cachea en localStorage por coordenada: el nombre de un sitio no cambia.
const URL = 'https://api.bigdatacloud.net/data/reverse-geocode-client';
const KEY = 'ra:place:';

export function pickPlace(json) {
  if (!json) return null;
  const name = json.city || json.locality || json.principalSubdivision || null;
  return name ? String(name).trim() : null;
}

export async function fetchPlaceName({ lat, lon, signal, fetchImpl = fetch }) {
  const k = `${KEY}${lat},${lon}`;
  try {
    const hit = localStorage.getItem(k);
    if (hit) return hit;
  } catch { /* sin storage */ }
  const q = new URLSearchParams({ latitude: lat, longitude: lon, localityLanguage: 'es' });
  const res = await fetchImpl(`${URL}?${q}`, { signal });
  if (!res.ok) return null;
  const name = pickPlace(await res.json());
  if (name) try { localStorage.setItem(k, name); } catch { /* lleno */ }
  return name;
}
