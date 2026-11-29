// ============================================================================
// yearOverYear — tú ahora frente a ti hace un año.
//
// La misma ventana de semanas (por defecto las 8 últimas) comparada con la de
// hace exactamente un año: volumen, constancia, tirada más larga, fitness (CTL
// del PMC al final de cada ventana) y eficiencia aeróbica en rodajes suaves
// (metros por latido, la misma fórmula que el resto de la app). La eficiencia es
// la que dice si a igual pulso vas más rápido; el volumen solo dice cuánto.
//
// Si hay carrera principal en el horizonte, la ventana acaba hoy igual: se
// compara "a estas alturas del bloque" con el año anterior en las mismas fechas.
// Puro: recibe las carreras y la serie del PMC.
// ============================================================================
import { activityDayKey } from './trainingLoad.js';
import { classifyHR } from './hrZones.js';
import { efficiencyMPerBeat } from './efficiencyFactor.js';

const DAY = 86400000;
const RUN_TYPES = ['Run', 'TrailRun', 'VirtualRun'];
const isRun = (a) => RUN_TYPES.includes(a?.sport_type) || RUN_TYPES.includes(a?.type);
const round1 = (x) => Math.round(x * 10) / 10;

const iso = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Cifras de una ventana [fromISO, toISO]. */
export function windowStats(runs, pmcByDate, fromISO, toISO, weeks, bounds = null) {
  const inWin = runs.filter((a) => {
    const k = activityDayKey(a);
    return k && k >= fromISO && k <= toISO;
  });
  const km = inWin.reduce((s, a) => s + (Number(a.distance) || 0), 0) / 1000;
  // Suaves: FC media en Z1-Z2 si hay zonas; sin zonas, todas las que traen FC.
  const easy = inWin.filter((a) => a.average_heartrate && a.average_speed > 0
    && (!bounds || classifyHR(a.average_heartrate, bounds) <= 1));
  const ef = median(easy.map((a) => efficiencyMPerBeat(a.average_speed, a.average_heartrate)).filter(Boolean));
  const easyPace = median(easy.map((a) => 1000 / a.average_speed));
  // CTL del último día de la ventana que tenga dato (el PMC puede no llegar a hoy).
  let ctl = null;
  for (let t = Date.parse(`${toISO}T12:00:00`), n = 0; n < 7 && ctl == null; n++, t -= DAY) {
    const p = pmcByDate.get(iso(t));
    if (p?.ctl != null) ctl = Math.round(p.ctl);
  }
  return {
    from: fromISO,
    to: toISO,
    runs: inWin.length,
    km: round1(km),
    weeklyKm: round1(km / weeks),
    longestKm: round1(Math.max(0, ...inWin.map((a) => (Number(a.distance) || 0) / 1000))),
    ctl,
    easyEf: ef != null ? Math.round(ef * 100) / 100 : null,
    easyPaceSec: easyPace != null ? Math.round(easyPace) : null,
    easySessions: easy.length,
  };
}

/**
 * `{ now, before, deltas }` o null si hace un año no hay ninguna carrera en esa
 * ventana (no hay con qué comparar). `deltas` en la unidad de cada cifra; en la
 * eficiencia y el ritmo suave, el porcentaje (positivo = mejor).
 */
export function yearOverYear(activities, pmcSeries, { now = Date.now(), weeks = 8, bounds = null } = {}) {
  const runs = (activities ?? []).filter(isRun);
  const pmcByDate = new Map((pmcSeries ?? []).map((d) => [d.date, d]));
  const toNow = iso(now);
  const fromNow = iso(now - (weeks * 7 - 1) * DAY);
  const yearAgo = new Date(now);
  yearAgo.setFullYear(yearAgo.getFullYear() - 1);
  const toBefore = iso(yearAgo.getTime());
  const fromBefore = iso(yearAgo.getTime() - (weeks * 7 - 1) * DAY);

  const cur = windowStats(runs, pmcByDate, fromNow, toNow, weeks, bounds);
  const before = windowStats(runs, pmcByDate, fromBefore, toBefore, weeks, bounds);
  if (!before.runs) return null;

  const diff = (a, b) => (a != null && b != null ? round1(a - b) : null);
  const pct = (a, b) => (a != null && b ? Math.round(((a - b) / b) * 1000) / 10 : null);
  return {
    weeks,
    now: cur,
    before,
    deltas: {
      weeklyKm: diff(cur.weeklyKm, before.weeklyKm),
      runs: cur.runs - before.runs,
      longestKm: diff(cur.longestKm, before.longestKm),
      ctl: diff(cur.ctl, before.ctl),
      easyEfPct: pct(cur.easyEf, before.easyEf),
      // Ritmo: menos segundos es mejor, así que se invierte el signo.
      easyPacePct: cur.easyPaceSec && before.easyPaceSec ? Math.round(((before.easyPaceSec - cur.easyPaceSec) / before.easyPaceSec) * 1000) / 10 : null,
    },
  };
}

/** Lectura de una línea: qué dice la comparación en conjunto. */
export function yoyVerdict(yoy) {
  if (!yoy) return null;
  const { easyEfPct, ctl } = yoy.deltas;
  if (easyEfPct != null && easyEfPct >= 2) {
    return 'A igual pulso vas más rápido que hace un año: tu base aeróbica ha mejorado.';
  }
  if (easyEfPct != null && easyEfPct <= -2) {
    return ctl != null && ctl > 0
      ? 'Entrenas más que hace un año pero rindes menos a igual pulso: vigila la fatiga acumulada.'
      : 'A igual pulso vas algo más lento que hace un año: falta continuidad de base.';
  }
  if (ctl != null && ctl >= 5) return 'Más fitness que hace un año con una eficiencia parecida: la carga está entrando.';
  if (ctl != null && ctl <= -5) return 'Menos fitness acumulado que hace un año por estas fechas.';
  return 'Estás en un punto muy parecido al de hace un año.';
}
