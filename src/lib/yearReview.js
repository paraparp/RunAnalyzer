// ============================================================================
// yearReview — el resumen de un año de carrera, para la vista "Tu año" y su
// imagen para compartir.
//
// Todo sale de lo que ya hay: actividades (con `start_date_local`, el día y la
// hora del atleta), el PMC calibrado, los planes y las carreras objetivo. Nada
// se redondea aquí: redondear es cosa de quien lo pinta.
//
// Un año en curso se compara con el MISMO tramo del año anterior (1 de enero →
// misma fecha), igual que lib/seasonTotals: contra el año entero cualquier
// temporada a medias parecería un desplome.
//
// Idea tomada de OpenAthlete (year-review); implementación propia.
// ============================================================================

import { activityDayKey, dayKey } from './trainingLoad.js';
import { buildMeanMaxCurve } from './criticalSpeed.js';
import { isRestWorkout } from './planActuals.js';
import { findRaceActivity, buildRaceResult } from './raceResults.js';

const RUN_TYPES = new Set(['Run', 'TrailRun', 'VirtualRun']);
const isRun = (a) => RUN_TYPES.has(a?.type) || RUN_TYPES.has(a?.sport_type);

/** Distancias que se enseñan como marcas del año. */
export const RECORD_IDS = ['1k', '5k', '10k', 'half-marathon', 'marathon'];

/** Franjas para la hora favorita. */
const DAYPARTS = [
  { key: 'early', from: 4, to: 9 },
  { key: 'morning', from: 9, to: 13 },
  { key: 'midday', from: 13, to: 17 },
  { key: 'evening', from: 17, to: 21 },
  { key: 'night', from: 21, to: 28 }, // hasta las 4 de la madrugada
];

/** Hora local (0-23) de una actividad: de `start_date_local`, que ya viene en la zona del atleta. */
export function localHour(a) {
  const m = String(a?.start_date_local || a?.start_date || '').match(/T(\d{2}):/);
  return m ? Number(m[1]) : null;
}

/** Días del año, de '01-01' a '12-31', como claves YYYY-MM-DD. */
export function yearDays(year) {
  const out = [];
  for (const d = new Date(year, 0, 1); d.getFullYear() === year; d.setDate(d.getDate() + 1)) out.push(dayKey(d));
  return out;
}

function sumRuns(runs) {
  let distM = 0, timeS = 0, elevM = 0;
  for (const a of runs) {
    distM += a.distance || 0;
    timeS += a.moving_time || 0;
    elevM += a.total_elevation_gain || 0;
  }
  return { count: runs.length, distKm: distM / 1000, timeH: timeS / 3600, elevM };
}

/**
 * Nivel 0-3 por día: 0 sin correr y, entre los días con carrera, 1-3 por tercios
 * de TUS kilómetros de ese año. Así un año tranquilo también enseña sus días grandes.
 */
export function dayLevels(kmByDay, days) {
  const vals = days.map((d) => kmByDay.get(d) || 0).filter((v) => v > 0).sort((a, b) => a - b);
  if (!vals.length) return days.map(() => 0);
  const q1 = vals[Math.floor(vals.length / 3)];
  const q2 = vals[Math.floor((2 * vals.length) / 3)];
  return days.map((d) => {
    const v = kmByDay.get(d) || 0;
    if (!v) return 0;
    return v < q1 ? 1 : v < q2 ? 2 : 3;
  });
}

/** Racha más larga de días seguidos corriendo: { days, from, to } o null. */
export function longestStreak(days, kmByDay) {
  let best = null, start = null, len = 0;
  days.forEach((d) => {
    if (kmByDay.get(d) > 0) {
      if (!len) start = d;
      len++;
      if (!best || len > best.days) best = { days: len, from: start, to: d };
    } else {
      len = 0;
    }
  });
  return best;
}

/**
 * Un rasgo del año, por orden de rareza: lo primero que encaja es lo que define.
 * Devuelve una clave de i18n (`year.persona.*`).
 */
export function persona({ totals, hours, longShare, activeWeeksShare }) {
  const elevPerKm = totals.distKm > 0 ? totals.elevM / totals.distKm : 0;
  const n = totals.count || 1;
  if (elevPerKm >= 25) return 'mountain';
  if ((hours.early || 0) / n >= 0.5) return 'early_bird';
  if (((hours.evening || 0) + (hours.night || 0)) / n >= 0.6) return 'night_owl';
  if (longShare >= 0.25) return 'long_hauler';
  if (activeWeeksShare >= 0.85) return 'metronome';
  return 'all_rounder';
}

/**
 * La carrera del año: la objetivo (la principal primero) que se corrió ese año;
 * si no, la carrera (workout_type 1) más larga; si no, la salida más larga.
 */
function highlight(runs, races, year, toKey) {
  const goals = (races ?? [])
    .filter((r) => String(r.date || '').startsWith(`${year}-`) && r.date <= toKey)
    .sort((a, b) => Number(!!b.primary) - Number(!!a.primary));
  for (const r of goals) {
    const res = buildRaceResult(r, findRaceActivity(r, runs));
    if (!res) continue;
    return {
      kind: 'goal',
      activity_id: res.activity_id,
      name: r.name || res.activity_name || null,
      date: r.date,
      distance_km: res.distance_m / 1000,
      moving_time_s: res.time_min * 60,
      achieved: res.achieved,
    };
  }
  const pick = (list) => list.reduce((best, a) => (!best || (a.distance || 0) > (best.distance || 0) ? a : best), null);
  const race = pick(runs.filter((a) => a.workout_type === 1));
  const a = race ?? pick(runs);
  if (!a) return null;
  return {
    kind: race ? 'race' : 'longest',
    activity_id: a.id,
    name: a.name || null,
    date: activityDayKey(a),
    distance_km: (a.distance || 0) / 1000,
    moving_time_s: a.moving_time || 0,
  };
}

/** Mejor marca del año en cada distancia de RECORD_IDS y si mejora todo lo anterior. */
function records(activities, year, toKey) {
  const inYear = buildMeanMaxCurve(activities, { from: `${year}-01-01`, to: toKey });
  const before = new Map(buildMeanMaxCurve(activities, { to: `${year - 1}-12-31` }).map((p) => [p.id, p]));
  return inYear
    .filter((p) => RECORD_IDS.includes(p.id))
    .map((p) => {
      const prev = before.get(p.id);
      return {
        id: p.id,
        time_s: p.time_s,
        date: p.date,
        activity_id: p.activity_id,
        is_pr: !prev || p.time_s < prev.time_s,
        prev_best_s: prev?.time_s ?? null,
      };
    });
}

/** % de sesiones planificadas del año (hasta hoy) que se hicieron. */
function planCompletion(plans, year, toKey) {
  let done = 0, total = 0;
  for (const w of (plans ?? []).flatMap((p) => p?.workouts ?? [])) {
    if (!w?.date?.startsWith(`${year}-`) || w.date > toKey || isRestWorkout(w)) continue;
    total++;
    if (w.status === 'done') done++;
  }
  return total ? { done, total, pct: (100 * done) / total } : null;
}

/** Años con al menos una carrera a pie, del más reciente al más antiguo. */
export function availableYears(activities) {
  const ys = new Set();
  for (const a of activities ?? []) {
    if (!isRun(a)) continue;
    const k = activityDayKey(a);
    if (k) ys.add(Number(k.slice(0, 4)));
  }
  return [...ys].sort((a, b) => b - a);
}

/**
 * Resumen de `year`.
 *
 * @param {Array} activities  historial (se filtran las carreras a pie)
 * @param {object} [opts]
 *   @param {number} [opts.year]   por defecto, el año de `now`
 *   @param {Date}   [opts.now]
 *   @param {Array}  [opts.pmcSeries] serie del PMC calibrado ({date, ctl})
 *   @param {Array}  [opts.plans]  planes de lib/trainingPlans
 *   @param {Array}  [opts.races]  carreras de lib/targetRaces
 * @returns {null | object} null si ese año no hay ni una carrera a pie
 */
export function buildYearReview(activities, { year, now = new Date(), pmcSeries = null, plans = null, races = null } = {}) {
  const y = year ?? now.getFullYear();
  const todayKey = dayKey(now);
  const inProgress = y === now.getFullYear();
  const toKey = inProgress ? todayKey : `${y}-12-31`;
  // Mismo tramo del año anterior: 1 de enero → misma fecha (29-F → 28-F).
  const sameDayPrev = (() => {
    const md = toKey.slice(5);
    const d = new Date(y - 1, Number(md.slice(0, 2)) - 1, Number(md.slice(3)));
    return dayKey(d.getMonth() + 1 === Number(md.slice(0, 2)) ? d : new Date(y - 1, 1, 28));
  })();

  const runs = [], prevRuns = [];
  for (const a of activities ?? []) {
    if (!isRun(a)) continue;
    const k = activityDayKey(a);
    if (!k) continue;
    if (k >= `${y}-01-01` && k <= toKey) runs.push(a);
    else if (k >= `${y - 1}-01-01` && k <= sameDayPrev) prevRuns.push(a);
  }
  if (!runs.length) return null;

  const totals = sumRuns(runs);
  const prev = prevRuns.length ? sumRuns(prevRuns) : null;

  const days = yearDays(y);
  const kmByDay = new Map();
  for (const a of runs) {
    const k = activityDayKey(a);
    kmByDay.set(k, (kmByDay.get(k) || 0) + (a.distance || 0) / 1000);
  }

  const months = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, km: 0, count: 0 }));
  const weekdays = Array(7).fill(0); // 0 = lunes
  const hours = {};
  const weeks = new Set();
  let longRuns = 0;
  for (const a of runs) {
    const k = activityDayKey(a);
    const m = months[Number(k.slice(5, 7)) - 1];
    m.km += (a.distance || 0) / 1000;
    m.count++;
    const [yy, mm, dd] = k.split('-').map(Number);
    const date = new Date(yy, mm - 1, dd);
    weekdays[(date.getDay() + 6) % 7]++;
    // Semana ISO aproximada por el lunes de esa semana: basta para contar semanas activas.
    const monday = new Date(yy, mm - 1, dd - ((date.getDay() + 6) % 7));
    weeks.add(dayKey(monday));
    const h = localHour(a);
    if (h != null) {
      const hh = h < 4 ? h + 24 : h;
      const part = DAYPARTS.find((p) => hh >= p.from && hh < p.to);
      if (part) hours[part.key] = (hours[part.key] || 0) + 1;
    }
    if ((a.moving_time || 0) >= 90 * 60) longRuns++;
  }
  // Semanas transcurridas del año, para el % de semanas con carrera.
  const elapsedDays = days.filter((d) => d <= toKey).length;
  const elapsedWeeks = Math.max(1, Math.ceil(elapsedDays / 7));

  const favoriteDaypart = Object.entries(hours).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const favoriteWeekday = weekdays.indexOf(Math.max(...weekdays));
  const biggestMonth = months.reduce((b, m) => (m.km > b.km ? m : b), months[0]);

  let peakCtl = null;
  for (const p of pmcSeries ?? []) {
    if (!p?.date?.startsWith(`${y}-`) || p.date > toKey) continue;
    if (!peakCtl || p.ctl > peakCtl.ctl) peakCtl = { date: p.date, ctl: p.ctl };
  }

  const activeWeeksShare = Math.min(1, weeks.size / elapsedWeeks);
  const longShare = runs.length ? longRuns / runs.length : 0;

  return {
    year: y,
    in_progress: inProgress,
    to: toKey,
    totals,
    prev,
    prev_to: prev ? sameDayPrev : null,
    days,
    levels: dayLevels(kmByDay, days),
    active_days: kmByDay.size,
    streak: longestStreak(days, kmByDay),
    active_weeks: weeks.size,
    active_weeks_share: activeWeeksShare,
    months,
    biggest_month: biggestMonth.km > 0 ? biggestMonth : null,
    weekdays,
    favorite_weekday: favoriteWeekday,
    hours,
    favorite_daypart: favoriteDaypart,
    persona: persona({ totals, hours, longShare, activeWeeksShare }),
    highlight: highlight(runs, races, y, toKey),
    records: records(activities, y, toKey),
    peak_ctl: peakCtl,
    plan: planCompletion(plans, y, toKey),
  };
}

