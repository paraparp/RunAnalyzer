// Previsión de Open-Meteo reducida a lo que pinta "Hoy": icono por día de la
// semana y, para hoy, la franja más fresca para correr y la hora de la lluvia.
import { wmoToCond } from '@paraparp/open-meteo';
import { startPoint } from './geoZones';
import { heatPenaltyPct, wbgtFromCelsius } from './weather';

export const HOURLY = ['temperature_2m', 'relative_humidity_2m', 'precipitation_probability', 'weather_code', 'is_day'];
export const DAILY = ['weather_code', 'temperature_2m_max', 'temperature_2m_min', 'precipitation_probability_max'];

const RAIN_PCT = 50;

/**
 * Ubicación habitual: la celda (~1 km) que más se repite entre las últimas
 * `last` salidas al aire libre. null si no hay ninguna con GPS.
 */
export function homeLocation(activities, last = 30) {
  const pts = [...(activities ?? [])]
    .sort((a, b) => new Date(b.start_date) - new Date(a.start_date))
    .map(startPoint).filter(Boolean).slice(0, last);
  if (!pts.length) return null;
  const cells = new Map();
  for (const [lat, lng] of pts) {
    const k = `${lat.toFixed(2)},${lng.toFixed(2)}`;
    cells.set(k, (cells.get(k) ?? 0) + 1);
  }
  const [best] = [...cells.entries()].sort((a, b) => b[1] - a[1])[0];
  const [lat, lon] = best.split(',').map(Number);
  return { lat, lon };
}

/**
 * Mejor franja de `len` horas entre `from` y `to` (horas locales) con menos WBGT y
 * sin lluvia probable; si todo es lluvia, la de menos lluvia. Solo horas >= `nowH`.
 */
export function bestWindow(hours, { nowH = 0, from = 6, to = 22, len = 2 } = {}) {
  let best = null;
  for (let s = Math.max(from, nowH); s + len <= to; s++) {
    const span = hours.filter((h) => h.h >= s && h.h < s + len);
    if (span.length < len || span.some((h) => h.wbgt == null)) continue;
    const wbgt = span.reduce((a, h) => a + h.wbgt, 0) / len;
    const rain = Math.max(...span.map((h) => h.p));
    const score = (rain >= RAIN_PCT ? 100 + rain : 0) + wbgt;
    if (!best || score < best.score) best = { start: s, end: s + len, wbgt, rain, score };
  }
  if (!best) return null;
  const { score: _, ...w } = best;
  return { ...w, penaltyPct: heatPenaltyPct(w.wbgt) };
}

/** Respuesta cruda de Open-Meteo → { days: {fecha: {cond, hi, lo, p}}, today: {...} }. */
export function shapeForecast(json, now = new Date()) {
  if (!json?.hourly?.time || !json?.daily?.time) return null;
  const d = json.daily, h = json.hourly;
  const days = {};
  d.time.forEach((date, i) => {
    days[date] = {
      cond: wmoToCond(d.weather_code[i], 1, { coarse: true }),
      hi: Math.round(d.temperature_2m_max[i]),
      lo: Math.round(d.temperature_2m_min[i]),
      p: d.precipitation_probability_max[i] ?? 0,
    };
  });
  const hoursOf = (date) => h.time.map((ts, i) => ({ ts, i })).filter(({ ts }) => ts.startsWith(date)).map(({ ts, i }) => ({
    h: Number(ts.slice(11, 13)),
    t: h.temperature_2m[i],
    p: h.precipitation_probability[i] ?? 0,
    cond: wmoToCond(h.weather_code[i], h.is_day[i], { coarse: true }),
    wbgt: wbgtFromCelsius(h.temperature_2m[i], h.relative_humidity_2m[i]),
  }));
  const nowH = now.getHours();
  const dayView = (date, fromH) => {
    const hours = hoursOf(date);
    if (!hours.length) return null;
    const current = fromH > 0 ? hours.find((x) => x.h === fromH) : null;
    return {
      date,
      ...days[date],
      t: current ? Math.round(current.t) : null,
      cond: current?.cond ?? days[date].cond,
      window: bestWindow(hours, { nowH: fromH }),
      rainFrom: hours.find((x) => x.h >= fromH && x.p >= RAIN_PCT)?.h ?? null,
    };
  };
  return {
    days,
    today: dayView(d.time[0], nowH),
    tomorrow: d.time[1] ? dayView(d.time[1], 0) : null,
  };
}
