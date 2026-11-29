import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchForecast } from '@paraparp/open-meteo';
import { DAILY, HOURLY, homeLocation, shapeForecast } from '../lib/forecast';
import { fetchPlaceName } from '../lib/placeName';
import { qk } from '../lib/queryClient';

const TTL_MS = 60 * 60 * 1000;
const KEY = 'ra:forecast';
const MAX_ACCURACY_M = 5000;
// ~1 km: suficiente para la previsión y no guarda la posición exacta.
const round = (x) => Math.round(x * 100) / 100;

function readCache(locKey) {
  try {
    const c = JSON.parse(sessionStorage.getItem(KEY));
    if (c && c.loc === locKey && Date.now() - c.at < TTL_MS) return c.json;
  } catch { /* sin cache */ }
  return null;
}

function readCacheAt(locKey) {
  try {
    const c = JSON.parse(sessionStorage.getItem(KEY));
    if (c && c.loc === locKey) return c.at;
  } catch { /* sin cache */ }
  return undefined;
}

function writeCache(locKey, json) {
  try { sessionStorage.setItem(KEY, JSON.stringify({ loc: locKey, at: Date.now(), json })); } catch { /* lleno o bloqueado */ }
}

/**
 * Previsión de 7 días en la ubicación real del dispositivo (se pide al abrir).
 * Si el navegador no la da o es imprecisa (> 5 km, típico de la ubicación por IP
 * en escritorio), se usa la zona habitual de salida de las actividades.
 */
export default function useForecast(activities) {
  const home = homeLocation(activities);
  const [gps, setGps] = useState(null);
  const geo = typeof navigator !== 'undefined' ? navigator.geolocation : null;

  const locate = useCallback(() => {
    geo?.getCurrentPosition(
      (p) => {
        // En escritorio sin GPS la posición sale de la IP: con muchas operadoras cae
        // en Madrid aunque estés en otro sitio. Si el margen es grande, no vale.
        if (!(p.coords.accuracy <= MAX_ACCURACY_M)) return;
        setGps({ lat: round(p.coords.latitude), lon: round(p.coords.longitude) });
      },
      () => { /* denegado o sin señal: se queda la zona habitual */ },
      { enableHighAccuracy: true, maximumAge: 30 * 60 * 1000, timeout: 10000 },
    );
  }, [geo]);

  // Se pide la ubicación al abrir (el navegador pregunta una sola vez). Si se
  // deniega o es imprecisa, queda la zona habitual de salida.
  useEffect(() => { locate(); }, [locate]);

  const loc = gps ?? home;
  const locKey = loc ? `${loc.lat},${loc.lon}` : null;

  // La copia de sessionStorage hace de dato inicial: recargar la página dentro de
  // la hora no repite la llamada. Si falla, el tiempo es accesorio: no se pinta.
  const [lat, lon] = locKey ? locKey.split(',').map(Number) : [];
  const { data: json } = useQuery({
    queryKey: qk.forecast(locKey),
    queryFn: async ({ signal }) => {
      const j = await fetchForecast({ lat, lon, days: 7, hourly: HOURLY, daily: DAILY, signal });
      writeCache(locKey, j);
      return j;
    },
    enabled: !!locKey,
    staleTime: TTL_MS,
    initialData: () => (locKey ? readCache(locKey) ?? undefined : undefined),
    initialDataUpdatedAt: () => readCacheAt(locKey),
  });

  // Sin nombre: se enseñan coordenadas.
  const { data: placeName = null } = useQuery({
    queryKey: qk.placeName(locKey),
    queryFn: ({ signal }) => fetchPlaceName({ lat, lon, signal }),
    enabled: !!locKey,
    staleTime: Infinity,
  });

  const forecast = useMemo(() => (json ? shapeForecast(json) : null), [json]);
  // De dónde sale la previsión, para decirlo en pantalla.
  const kind = gps ? 'gps' : 'activities';
  const source = loc ? { kind, lat: loc.lat, lon: loc.lon, provider: 'Open-Meteo', place: placeName } : null;
  return { forecast, source, usingGps: !!gps };
}
