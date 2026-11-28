// ============================================================================
// sessionReview — la sesión de hoy, planificada frente a corrida.
//
// El paso entre "qué toca hoy" y el análisis profundo de la sesión: en cuanto
// se sincroniza una carrera del mismo día que la sesión planificada, se dice en
// una línea si se cumplió, se pasó o se quedó corta, y qué le hace a la semana.
//
//   · Volumen: distancia planificada (o duración, si el plan solo da tiempo)
//     frente a la corrida. ±15 % es "cumplida": nadie clava los kilómetros.
//   · Pulso: solo en sesiones de ritmo continuo (suave, regenerativo, tirada
//     larga). En series la FC media mezcla trabajo y pausas y no dice nada.
//     El rango esperado sale del bloque principal (`hr` del protocolo) y, si no
//     lo trae, de la zona calibrada del atleta (Z2, o Z1 en regenerativo).
//   · Km fuera de rango: parciales de 1 km por ENCIMA del techo. Ir por debajo
//     en un rodaje suave no es un fallo.
//
// Todo puro: la UI decide qué pintar.
// ============================================================================
import { workoutBlocks } from './todaySession.js';
import { stepKind, workoutCategory } from './workoutProtocol.js';
import { isRestWorkout, weeklyVolume } from './planActuals.js';

/** Margen de volumen dentro del cual la sesión cuenta como cumplida. */
export const VOLUME_TOL = 0.15;
/** Ppm por encima del techo a partir de los que la sesión se ha "pasado". */
export const HR_OVER_PPM = 5;
/** Fracción de km por encima del techo a partir de la que se ha "pasado". */
export const KM_OVER_FRAC = 0.3;

const CONTINUOUS = new Set(['easy', 'long']);
const RECOVERY_TYPE = /regener|recupera|recovery/i;

const round1 = (x) => Math.round(x * 10) / 10;

/** "10 km", "10,5 km", 10 → km, o null. */
export function parseKm(v) {
  if (Number.isFinite(v)) return v > 0 ? v : null;
  const m = String(v ?? '').match(/(\d+(?:[.,]\d+)?)\s*km/i);
  return m ? Number(m[1].replace(',', '.')) : null;
}

/** "45 min", "1 h 10 min", "1:10 h", 45 → minutos, o null. */
export function parseMin(v) {
  if (Number.isFinite(v)) return v > 0 ? v : null;
  const s = String(v ?? '');
  const hm = s.match(/(\d+)\s*[:h]\s*(\d{1,2})/i);
  if (hm) return Number(hm[1]) * 60 + Number(hm[2]);
  const h = s.match(/(\d+(?:[.,]\d+)?)\s*h\b/i);
  const m = s.match(/(\d+)\s*(?:min|′|')/i);
  if (!h && !m) return null;
  return (h ? Number(h[1].replace(',', '.')) * 60 : 0) + (m ? Number(m[1]) : 0);
}

/** "140–150" → { lo, hi }; "<152" → { lo: null, hi: 152 }; ">160" → { lo: 160, hi: null }. */
export function parseHrRange(text) {
  const s = String(text ?? '').trim();
  const range = s.match(/(\d{2,3})\s*[-–]\s*(\d{2,3})/);
  if (range) return { lo: Number(range[1]), hi: Number(range[2]) };
  const cap = s.match(/^(<|≤|↓)\s*(\d{2,3})/);
  if (cap) return { lo: null, hi: Number(cap[2]) };
  const floor = s.match(/^(>|≥|↑)\s*(\d{2,3})/);
  if (floor) return { lo: Number(floor[2]), hi: null };
  const one = s.match(/^~?\s*(\d{2,3})\b/);
  if (one) return { lo: Number(one[1]) - 5, hi: Number(one[1]) + 5 };
  return null;
}

/**
 * Lo que la sesión de hoy pedía, en un formato común para las tres fuentes
 * (plan de entrenamiento, plan del Entrenador IA y Garmin). Si la adaptada está
 * activa, lo que cuenta es la adaptada: se compara con lo que se pidió hacer.
 */
export function plannedFromSession(session, adapted = null) {
  if (!session || session.source === 'auto' || (session.rest && !adapted)) return null;
  const day = adapted ?? (session.source === 'training_plan' ? session.workout : session.planDay);
  if (session.source === 'garmin' && !adapted) {
    return { type: session.title, category: workoutCategory({ type: session.title }), distanceKm: null, durationMin: null, steps: [] };
  }
  if (!day) return null;
  const steps = Array.isArray(day.structured_workout) ? day.structured_workout : [];
  const { totalMin } = workoutBlocks(steps);
  return {
    type: day.type ?? null,
    category: adapted ? 'easy' : workoutCategory(day),
    recovery: !!adapted || RECOVERY_TYPE.test(day.type || ''),
    distanceKm: parseKm(day.distance_km) ?? parseKm(day.daily_stats?.dist),
    durationMin: parseMin(day.duration_min) ?? parseMin(day.daily_stats?.time) ?? (totalMin > 0 ? totalMin : null),
    steps,
  };
}

/**
 * Rango de FC esperado para la FC MEDIA de la sesión, o null si no tiene sentido
 * compararla (series, test, carrera). `bounds` son las zonas de Karvonen.
 */
export function expectedHrRange(planned, bounds) {
  if (!planned || !CONTINUOUS.has(planned.category)) return null;
  // El bloque de rodaje más largo con pulso declarado manda sobre la zona genérica.
  const main = planned.steps
    .filter((s) => s?.hr && !['warmup', 'cooldown', 'recovery'].includes(stepKind(s)))
    .sort((a, b) => (Number(b.duration_min) || 0) - (Number(a.duration_min) || 0))[0];
  const declared = main ? parseHrRange(main.hr) : null;
  if (declared?.hi != null) return { ...declared, source: 'plan' };
  const zone = planned.recovery ? bounds?.[0] : bounds?.[1];
  if (zone?.hi != null) return { lo: planned.recovery ? null : zone.lo, hi: zone.hi, source: 'zones' };
  return null;
}

/** Lo corrido hoy (varias carreras del día se suman: es la sesión del día entera). */
function actualOf(runs) {
  const distM = runs.reduce((s, a) => s + (Number(a.distance) || 0), 0);
  const movS = runs.reduce((s, a) => s + (Number(a.moving_time) || 0), 0);
  const withHr = runs.filter((a) => a.average_heartrate && a.moving_time);
  const hrS = withHr.reduce((s, a) => s + a.moving_time, 0);
  const main = runs.reduce((best, a) => ((Number(a.distance) || 0) > (Number(best?.distance) || 0) ? a : best), null);
  return {
    activityId: main?.id ?? null,
    name: main?.name ?? null,
    distanceKm: round1(distM / 1000),
    movingMin: Math.round(movS / 60),
    avgHr: hrS > 0 ? Math.round(withHr.reduce((s, a) => s + a.average_heartrate * a.moving_time, 0) / hrS) : null,
    splits: runs.flatMap((a) => (a.splits_metric || [])
      .filter((sp) => sp.distance > 500 && sp.average_heartrate)
      .map((sp) => ({ km: sp.distance / 1000, hr: sp.average_heartrate }))),
  };
}

/**
 * Revisión de la sesión de hoy, o null si hoy no se ha corrido o no había plan.
 * Devuelve `{ verdict: 'done'|'over'|'short', planned, actual, basis, ratio,
 * hrRange, hrDelta, kmAbove, splitKm, reasons }`.
 */
export function reviewSession({ planned, runs, bounds = null }) {
  if (!planned || !runs?.length) return null;
  const actual = actualOf(runs);
  if (!(actual.distanceKm > 0)) return null;

  let basis = null;
  let ratio = null;
  if (planned.distanceKm) { basis = 'distance'; ratio = actual.distanceKm / planned.distanceKm; }
  else if (planned.durationMin && actual.movingMin) { basis = 'time'; ratio = actual.movingMin / planned.durationMin; }

  const hrRange = expectedHrRange(planned, bounds);
  let hrDelta = null;
  if (hrRange && actual.avgHr != null) {
    if (hrRange.hi != null && actual.avgHr > hrRange.hi) hrDelta = actual.avgHr - hrRange.hi;
    else if (hrRange.lo != null && actual.avgHr < hrRange.lo) hrDelta = actual.avgHr - hrRange.lo;
    else hrDelta = 0;
  }
  const splitKm = round1(actual.splits.reduce((s, x) => s + x.km, 0));
  const kmAbove = hrRange?.hi != null && splitKm > 0
    ? round1(actual.splits.filter((x) => x.hr > hrRange.hi).reduce((s, x) => s + x.km, 0))
    : null;

  const reasons = [];
  let verdict = 'done';
  if (ratio != null && ratio < 1 - VOLUME_TOL) {
    verdict = 'short';
    reasons.push(basis === 'distance' ? 'menos distancia de la prevista' : 'menos tiempo del previsto');
  }
  const hrOver = hrDelta != null && hrDelta >= HR_OVER_PPM;
  const kmOver = kmAbove != null && splitKm > 0 && kmAbove / splitKm >= KM_OVER_FRAC;
  if (ratio != null && ratio > 1 + VOLUME_TOL) {
    verdict = verdict === 'short' ? verdict : 'over';
    reasons.push(basis === 'distance' ? 'más distancia de la prevista' : 'más tiempo del previsto');
  }
  if (hrOver || kmOver) {
    if (verdict === 'done') verdict = 'over';
    reasons.push(hrOver ? 'pulso por encima del rango' : 'demasiados km por encima del rango');
  }

  return { verdict, planned, actual, basis, ratio, hrRange, hrDelta, kmAbove, splitKm, reasons };
}

/**
 * Efecto en la semana de un plan de entrenamiento: km planificados y corridos de
 * la semana en curso, lo previsto hasta hoy y lo que queda. null sin plan.
 */
export function weekEffect(plan, byDay, todayISO) {
  const week = weeklyVolume(plan, byDay, todayISO).find((w) => w.is_current);
  if (!week) return null;
  const [y, m, d] = week.week_start.split('-').map(Number);
  const end = new Date(y, m - 1, d + 6);
  const endISO = `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, '0')}-${String(end.getDate()).padStart(2, '0')}`;
  const inWeek = (plan.workouts || []).filter((w) => w?.date >= week.week_start && w.date <= endISO && !isRestWorkout(w));
  const plannedToDateKm = round1(inWeek.filter((w) => w.date <= todayISO).reduce((s, w) => s + (Number(w.distance_km) || 0), 0));
  const remaining = inWeek.filter((w) => w.date > todayISO && w.status !== 'skipped');
  return {
    plannedKm: week.planned_km,
    actualKm: week.actual_km ?? 0,
    plannedToDateKm,
    deltaKm: round1((week.actual_km ?? 0) - plannedToDateKm),
    remainingKm: round1(remaining.reduce((s, w) => s + (Number(w.distance_km) || 0), 0)),
    remainingSessions: remaining.length,
  };
}

/** Consejo de una línea para lo que queda de semana, según el veredicto y el balance. */
export function weekAdvice(review, effect) {
  if (!review) return null;
  if (review.verdict === 'over' && review.hrDelta != null && review.hrDelta >= HR_OVER_PPM) {
    return 'Hoy fue más intenso de lo previsto: que la próxima sesión suave lo sea de verdad.';
  }
  if (effect && effect.plannedToDateKm > 0 && effect.deltaKm < -Math.max(3, effect.plannedToDateKm * 0.15)) {
    return 'Vas por debajo del plan, pero no lo compenses metiendo km: lo fácil perdido no se recupera.';
  }
  if (effect && effect.plannedToDateKm > 0 && effect.deltaKm > Math.max(3, effect.plannedToDateKm * 0.15)) {
    return 'Llevas más km de los previstos: no sumes más esta semana.';
  }
  if (review.verdict === 'short') return 'Sesión corta: sigue con el plan tal cual, sin recuperar lo que faltó.';
  return null;
}
