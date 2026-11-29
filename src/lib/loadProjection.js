// ============================================================================
// loadProjection — CTL/ATL/TSB prolongados sobre las sesiones planificadas.
//
// Responde a "¿cómo llego el día de la carrera?": se parte del estado de hoy
// del PMC calibrado y se avanza día a día con la carga ESTIMADA de cada sesión
// planificada, en la misma unidad (TSS sobre TRIMP de Banister) y con la misma
// calibración que las corridas.
//
// Estimación de una sesión, de mejor a peor dato:
//   1. pasos con FC objetivo ("145-155", "<150"): TSS de cada paso a su FC;
//   2. pasos sin FC: su `intensity` (1-5) pasada a fracción de FC de reserva;
//   3. sin pasos: la categoría (suave, larga, calidad…) a una FC típica.
// La duración sale de `duration_min`, de la suma de los pasos o, si solo hay
// distancia, del ritmo habitual del atleta. Cada sesión dice qué método usó:
// una proyección hecha a base de categorías es una orientación, no una medida.
//
// Idea tomada de OpenAthlete (TRIMP de sesiones planificadas); implementación propia.
// ============================================================================

import { ewmaStep, PMC_TAU, tssAtHr, dayKey } from './trainingLoad.js';
import { expandSteps, workoutCategory } from './workoutProtocol.js';
import { isRestWorkout } from './planActuals.js';

/** Fracción de FC de reserva asumida por intensidad de paso (1-5). */
const HRR_BY_INTENSITY = { 1: 0.55, 2: 0.65, 3: 0.75, 4: 0.85, 5: 0.92 };
/** Fracción de FC de reserva asumida por categoría, cuando no hay pasos. */
const HRR_BY_CATEGORY = { easy: 0.62, long: 0.66, quality: 0.74, test: 0.85, race: 0.84 };
/** Ritmo de reserva si el historial no da uno (min/km). */
const DEFAULT_PACE_MIN_KM = 6;
/** Tope de días proyectados: más allá, el plan casi nunca se cumple tal cual. */
const MAX_DAYS = 200;

const hrAt = (fraction, params) => params.hrrest + fraction * params.hrr;

/**
 * FC de un objetivo escrito a mano: "145-155" → 150, "<150" → 147, ">165" → 168,
 * "~150" → 150. null si no es una FC (zona "Z2", ritmo, texto libre).
 */
export function parseHrTarget(text) {
  if (typeof text === 'number') return text >= 80 && text <= 220 ? text : null;
  if (typeof text !== 'string') return null;
  const m = text.match(/^\s*(<|≤|>|≥|↑|↓|~)?\s*(\d{2,3})(?:\s*[-–]\s*(\d{2,3}))?\s*(?:ppm|bpm|lpm)?\s*$/i);
  if (!m) return null;
  const a = Number(m[2]);
  const b = m[3] ? Number(m[3]) : null;
  if (a < 80 || a > 220 || (b != null && (b < 80 || b > 220))) return null;
  if (b != null) return (a + b) / 2;
  if (m[1] === '<' || m[1] === '≤' || m[1] === '↓') return a - 3;
  if (m[1] === '>' || m[1] === '≥' || m[1] === '↑') return a + 3;
  return a;
}

/** Ritmo habitual (min/km): mediana de las últimas salidas de 30-120 min. */
export function typicalPace(activities) {
  const paces = (activities ?? [])
    .filter((a) => a?.average_speed > 0 && a.moving_time >= 1800 && a.moving_time <= 7200)
    .sort((a, b) => String(b.start_date).localeCompare(String(a.start_date)))
    .slice(0, 40)
    .map((a) => 1000 / a.average_speed / 60)
    .sort((x, y) => x - y);
  if (!paces.length) return DEFAULT_PACE_MIN_KM;
  return paces[Math.floor(paces.length / 2)];
}

/**
 * Carga estimada (TSS) de una sesión planificada.
 * @returns {{ load:number, method:'steps_hr'|'steps_intensity'|'category'|'rest'|'none', minutes:number }}
 */
export function plannedSessionLoad(workout, params, { paceMinKm = DEFAULT_PACE_MIN_KM } = {}) {
  if (!workout || isRestWorkout(workout)) return { load: 0, method: 'rest', minutes: 0 };
  const category = workoutCategory(workout);
  if (category === 'rest') return { load: 0, method: 'rest', minutes: 0 };

  const { rows, totalMin } = expandSteps(workout.structured_workout);
  const timed = rows.filter((r) => r.min > 0);
  if (timed.length) {
    let load = 0;
    let anyHr = false;
    for (const r of timed) {
      const hr = parseHrTarget(r.hr);
      if (hr) anyHr = true;
      const frac = HRR_BY_INTENSITY[Math.round(Number(r.intensity))]
        ?? (r.kind === 'work' ? HRR_BY_INTENSITY[4] : HRR_BY_INTENSITY[2]);
      load += tssAtHr(r.min, hr ?? hrAt(frac, params), params);
    }
    // Pasos que no cubren la sesión (p. ej. solo el bloque central): el resto,
    // a ritmo suave, para no infravalorarla.
    const total = Number(workout.duration_min) || 0;
    if (total > totalMin) load += tssAtHr(total - totalMin, hrAt(HRR_BY_INTENSITY[2], params), params);
    return { load, method: anyHr ? 'steps_hr' : 'steps_intensity', minutes: Math.max(total, totalMin) };
  }

  const minutes = Number(workout.duration_min)
    || (Number(workout.distance_km) > 0 ? Number(workout.distance_km) * paceMinKm : 0);
  if (!minutes) return { load: 0, method: 'none', minutes: 0 };
  const frac = HRR_BY_CATEGORY[category] ?? HRR_BY_CATEGORY.easy;
  return { load: tssAtHr(minutes, hrAt(frac, params), params), method: 'category', minutes };
}

const addDays = (key, n) => {
  const [y, m, d] = key.split('-').map(Number);
  return dayKey(new Date(y, m - 1, d + n));
};

/**
 * Proyección del PMC.
 *
 * @param {object} pmc       salida de computePMC / computeCalibratedPMC (`.series`, `.params`)
 * @param {Array}  plans     planes de lib/trainingPlans
 * @param {object} [opts]
 *   @param {string} [opts.raceDate]  'YYYY-MM-DD': la proyección termina ahí
 *   @param {Array}  [opts.activities] historial, para el ritmo habitual
 *   @param {string} [opts.today]     'YYYY-MM-DD' (por defecto, el último día del PMC)
 *
 * @returns {null | {
 *   series: Array<{date, load, ctl, atl, tsb, sessions}>,
 *   race_day: {date, ctl, atl, tsb} | null,
 *   peak: {date, ctl} | null,
 *   n_planned, methods: {steps_hr, steps_intensity, category, none},
 * }}
 * null si no hay PMC o ninguna sesión futura que proyectar.
 */
export function projectPMC(pmc, plans, opts = {}) {
  const series = pmc?.series;
  const params = pmc?.params;
  if (!series?.length || !params) return null;

  const today = opts.today ?? series[series.length - 1].date;
  const todayIdx = series.findIndex((p) => p.date === today);
  if (todayIdx === -1) return null;
  const paceMinKm = typicalPace(opts.activities);

  const workouts = (plans ?? [])
    .flatMap((p) => p?.workouts ?? [])
    .filter((w) => w?.date >= today && (w.status ?? 'planned') === 'planned');
  // Lo planificado para hoy solo cuenta si hoy no hay nada corrido todavía.
  const todayDone = (series[todayIdx].load ?? 0) > 0;
  const pending = workouts.filter((w) => w.date > today || !todayDone);
  if (!pending.length) return null;

  const methods = { steps_hr: 0, steps_intensity: 0, category: 0, none: 0 };
  const byDay = new Map();
  for (const w of pending) {
    const est = plannedSessionLoad(w, params, { paceMinKm });
    if (est.method in methods) methods[est.method]++;
    const d = byDay.get(w.date) ?? { load: 0, sessions: [] };
    d.load += est.load;
    d.sessions.push({ id: w.id, type: w.type, load: est.load, method: est.method });
    byDay.set(w.date, d);
  }

  const lastPlanned = [...byDay.keys()].sort().pop();
  let end = opts.raceDate && opts.raceDate >= today ? opts.raceDate : lastPlanned;
  const cap = addDays(today, MAX_DAYS);
  if (end > cap) end = cap;

  // Si hoy se proyecta, se parte del estado de ayer; si no, del de hoy.
  const startFromToday = todayDone || !byDay.has(today);
  const base = startFromToday ? series[todayIdx] : series[todayIdx - 1] ?? { ctl: 0, atl: 0 };
  let ctl = base.ctl;
  let atl = base.atl;
  let key = startFromToday ? addDays(today, 1) : today;

  const out = [];
  let peak = null;
  for (; key <= end; key = addDays(key, 1)) {
    const day = byDay.get(key);
    const load = day?.load ?? 0;
    ctl = ewmaStep(ctl, load, PMC_TAU.ctl);
    atl = ewmaStep(atl, load, PMC_TAU.atl);
    const point = { date: key, load, ctl, atl, tsb: ctl - atl, sessions: day?.sessions ?? [] };
    out.push(point);
    if (!peak || ctl > peak.ctl) peak = { date: key, ctl };
  }
  if (!out.length) return null;

  // El día de carrera se lee con la forma de LA MAÑANA: TSB de la víspera, como
  // se lee en el PMC (la carga de la propia carrera aún no ha pasado).
  let race_day = null;
  if (opts.raceDate && opts.raceDate <= end) {
    const i = out.findIndex((p) => p.date === opts.raceDate);
    const eve = i > 0 ? out[i - 1] : (startFromToday ? series[todayIdx] : base);
    if (i >= 0) race_day = { date: opts.raceDate, ctl: eve.ctl, atl: eve.atl, tsb: eve.ctl - eve.atl };
  }

  return { series: out, race_day, peak, n_planned: pending.length, methods };
}

/**
 * Lectura de la forma (TSB) la mañana de la carrera. Los cortes son orientativos
 * (Coggan / TrainingPeaks): fresco sin haber perdido forma física es +5 a +25.
 */
export function raceFormKey(tsb) {
  if (tsb == null) return null;
  if (tsb < -10) return 'loaded';
  if (tsb < 5) return 'tight';
  if (tsb <= 25) return 'fresh';
  return 'detrained';
}
