import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchForecast } from '@paraparp/open-meteo';
import { DAILY, HOURLY, homeLocation, shapeForecast } from '../lib/forecast';

const TTL_MS = 60 * 60 * 1000;
const KEY = 'ra:forecast';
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
 * Previsión de 7 días. Ubicación: la del dispositivo si el permiso ya está
 * concedido (o el usuario la pide con `useMyLocation`); si no, la zona habitual
 * de salida de sus actividades. Nunca lanza el aviso de permiso por su cuenta.
 */
export default function useForecast(activities) {
  const home = homeLocation(activities);
  const [gps, setGps] = useState(null);
  const [fetched, setFetched] = useState({ key: null, json: null });
  const geo = typeof navigator !== 'undefined' ? navigator.geolocation : null;

  const locate = useCallback(() => {
    geo?.getCurrentPosition(
      (p) => setGps({ lat: round(p.coords.latitude), lon: round(p.coords.longitude) }),
      () => { /* denegado o sin señal: se queda la zona habitual */ },
      { maximumAge: 30 * 60 * 1000, timeout: 10000 },
    );
  }, [geo]);

  useEffect(() => {
    navigator.permissions?.query({ name: 'geolocation' })
      .then((s) => { if (s.state === 'granted') locate(); })
      .catch(() => {});
  }, [locate]);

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

  const forecast = useMemo(() => (json ? shapeForecast(json) : null), [json]);
  return { forecast, usingGps: !!gps, useMyLocation: geo && !gps ? locate : null };
}
