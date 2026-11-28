import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchForecast } from '@paraparp/open-meteo';
import { DAILY, HOURLY, homeLocation, shapeForecast } from '../lib/forecast';
import { fetchPlaceName } from '../lib/placeName';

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
  const [fetched, setFetched] = useState({ key: null, json: null });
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

  // Cache leída en render; el efecto solo pide a la red lo que falta.
  const cached = useMemo(() => (locKey ? readCache(locKey) : null), [locKey]);
  const json = cached ?? (fetched.key === locKey ? fetched.json : null);

  useEffect(() => {
    if (!locKey || cached) return undefined;
    const [lat, lon] = locKey.split(',').map(Number);
    const ctrl = new AbortController();
    fetchForecast({ lat, lon, days: 7, hourly: HOURLY, daily: DAILY, signal: ctrl.signal })
      .then((j) => { writeCache(locKey, j); setFetched({ key: locKey, json: j }); })
      .catch(() => { /* el tiempo es accesorio: si falla no se pinta */ });
    return () => ctrl.abort();
  }, [locKey, cached]);

  const [place, setPlace] = useState({ key: null, name: null });
  useEffect(() => {
    if (!locKey) return undefined;
    const [lat, lon] = locKey.split(',').map(Number);
    const ctrl = new AbortController();
    fetchPlaceName({ lat, lon, signal: ctrl.signal })
      .then((name) => setPlace({ key: locKey, name }))
      .catch(() => { /* sin nombre: se enseñan coordenadas */ });
    return () => ctrl.abort();
  }, [locKey]);

  const forecast = useMemo(() => (json ? shapeForecast(json) : null), [json]);
  // De dónde sale la previsión, para decirlo en pantalla.
  const kind = gps ? 'gps' : 'activities';
  const placeName = place.key === locKey ? place.name : null;
  const source = loc ? { kind, lat: loc.lat, lon: loc.lon, provider: 'Open-Meteo', place: placeName } : null;
  return { forecast, source, usingGps: !!gps };
}
