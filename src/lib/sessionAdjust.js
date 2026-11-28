// ============================================================================
// sessionAdjust — el plan de hoy se reajusta solo… con permiso.
//
// Tres señales piden tocar la sesión del día antes de salir:
//   · Estado: readiness baja o TSB en sobrecarga (el `recovery` de la portada,
//     el mismo que ya marcaba `conflict` en lib/todaySession).
//   · Calor: la mejor franja que queda hoy sigue costando ≥ HEAT_PCT a ritmo
//     exigente (WBGT de lib/forecast).
//   · Molestia: el diario tiene una zona en alerta (lib/wellnessDiary).
//
// Y tres respuestas, de menos a más intrusiva:
//   · move    — la sesión clave pasa a mañana o pasado (o se intercambia con el
//               rodaje suave de ese día) si cabe sin juntar dos días duros y, si
//               el motivo es el calor, ese día hace mejor.
//   · shorten — versión regenerativa de hoy (lib/adaptivePlan.recoveryVersion).
//   · rest    — molestia fuerte (≥ PAIN_REST/10): hoy no se corre.
//
// Solo se proponen: la UI enseña la propuesta y no cambia nada hasta "Aceptar".
// Puro; la escritura en el plan la hace `applyMove`/`applySkip` con las funciones
// de lib/trainingPlans que se le pasen.
// ============================================================================
import { painSignals } from './wellnessDiary.js';
import { workoutBlocks } from './todaySession.js';
import { workoutCategory } from './workoutProtocol.js';
import { isRestWorkout } from './planActuals.js';

/** Penalización por calor (% a ritmo de competición) a partir de la que se avisa. */
export const HEAT_PCT = 6;
/** Mejora mínima (puntos de %) que tiene que dar otro día para mover por calor. */
export const HEAT_GAIN_PCT = 3;
/** Nivel de dolor (0-10) de la última anotación a partir del cual se propone descanso. */
export const PAIN_REST = 6;
/** Días hacia delante en los que se busca hueco para mover la sesión. */
export const MOVE_AHEAD = 2;

const LONG_MIN = 90;

const addDays = (iso, n) => {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
};

/** 'hard' | 'long' | 'easy' | 'rest' de un entreno de un plan de entrenamiento. */
export function workoutKind(w) {
  if (!w || w.status === 'skipped' || isRestWorkout(w)) return 'rest';
  const cat = workoutCategory(w);
  const { totalMin, maxIntensity } = workoutBlocks(w.structured_workout);
  if (cat === 'long' || totalMin >= LONG_MIN || Number(w.duration_min) >= LONG_MIN) return 'long';
  if (['quality', 'test', 'race'].includes(cat) || maxIntensity >= 4) return 'hard';
  return 'easy';
}
const isKey = (k) => k === 'hard' || k === 'long';

/** Clase de la sesión de hoy a partir de lo que resuelve lib/todaySession. */
export function sessionKind(session) {
  if (!session || session.source === 'auto' || session.rest || session.skipped) return 'rest';
  if (session.source === 'training_plan' && session.workout) return workoutKind(session.workout);
  if (session.totalMin >= LONG_MIN) return 'long';
  return session.hard || session.conflict ? 'hard' : 'easy';
}

/** Motivos para tocar la sesión de hoy: `[{ key, label, detail }]`, el más serio primero. */
export function adjustmentReasons({ advisesRest = false, readiness = null, forecast = null, diaryEntries = [], todayISO }) {
  const out = [];
  const pain = painSignals(diaryEntries || [], todayISO).find((s) => s.signal === 'alert' && s.last > 0);
  if (pain) {
    out.push({ key: 'pain', label: `Molestia en ${pain.label.toLowerCase()}`, detail: pain.reasons.join(', '), level: pain.last });
  }
  if (advisesRest) {
    out.push({
      key: 'readiness',
      label: 'Tu estado pide descargar',
      detail: readiness?.score != null ? `readiness ${readiness.score}/100` : 'TSB en sobrecarga',
    });
  }
  const w = forecast?.today?.window;
  if (w?.penaltyPct != null && w.penaltyPct >= HEAT_PCT) {
    out.push({
      key: 'heat',
      label: 'Calor fuerte hoy',
      detail: `incluso en la mejor franja (${w.start}–${w.end} h) cuesta un ${Math.round(w.penaltyPct)} % a ritmo exigente`,
      penaltyPct: w.penaltyPct,
    });
  }
  return out;
}

/**
 * Primer día de los próximos `MOVE_AHEAD` al que se puede llevar la sesión clave
 * de hoy: sin otra clave ese día ni el siguiente (hoy queda suave), y, si
 * `needCooler`, con una franja claramente más fresca. `{ date, swapWith }` o null;
 * `swapWith` es el rodaje suave de ese día, que se viene a hoy.
 */
export function findMoveTarget({ workouts = [], todayISO, forecastDays = null, needCooler = false, todayPenalty = null }) {
  const onDay = (date) => workouts.filter((w) => w?.date === date && w.status !== 'skipped');
  const kindOn = (date) => {
    const ks = onDay(date).map(workoutKind);
    return ks.find(isKey) ?? ks.find((k) => k === 'easy') ?? 'rest';
  };
  for (let n = 1; n <= MOVE_AHEAD; n++) {
    const date = addDays(todayISO, n);
    if (isKey(kindOn(date))) continue;
    if (isKey(kindOn(addDays(date, 1)))) continue;
    // Pasado mañana: el día de en medio no puede ser clave (quedarían dos seguidas).
    if (n > 1 && isKey(kindOn(addDays(todayISO, n - 1)))) continue;
    if (needCooler) {
      const p = forecastDays?.[date]?.window?.penaltyPct;
      if (p == null || todayPenalty == null || todayPenalty - p < HEAT_GAIN_PCT) continue;
    }
    const easy = onDay(date).find((w) => workoutKind(w) === 'easy') ?? null;
    return { date, swapWith: easy };
  }
  return null;
}

/**
 * Propuesta para hoy, o null si no hay nada que tocar. `{ reasons, options }`;
 * `options` en orden de preferencia, cada una `{ action: 'move'|'shorten'|'rest', ... }`.
 * Solo los planes de entrenamiento se pueden mover o saltar desde aquí: el plan
 * del Entrenador IA se replanifica en su vista y Garmin solo admite la adaptada.
 */
export function proposeAdjustment({ session, kind = sessionKind(session), reasons, workouts = [], todayISO, forecastDays = null, ranToday = false }) {
  if (!session || session.source === 'auto' || session.isRace || ranToday || session.done) return null;
  if (kind === 'rest' || !reasons?.length) return null;

  const pain = reasons.find((r) => r.key === 'pain');
  const heat = reasons.find((r) => r.key === 'heat');
  const state = reasons.find((r) => r.key === 'readiness');
  // El calor solo pesa en lo exigente: un rodaje suave se hace en la mejor franja.
  if (!pain && !state && !isKey(kind)) return null;
  // Estado bajo con sesión suave: ya es lo que toca.
  if (!pain && !heat && state && !isKey(kind)) return null;

  const editable = session.source === 'training_plan' && session.workout;
  const options = [];
  if (pain && pain.level >= PAIN_REST && editable) options.push({ action: 'rest' });
  if (isKey(kind) && editable) {
    const target = findMoveTarget({
      workouts,
      todayISO,
      forecastDays,
      needCooler: !!heat && !pain && !state,
      todayPenalty: heat?.penaltyPct ?? null,
    });
    if (target) options.push({ action: 'move', ...target });
  }
  if (isKey(kind) || pain) options.push({ action: 'shorten' });
  if (!options.length) return null;
  return { reasons, options };
}

/**
 * Lleva la sesión de hoy a `target.date` (e intercambia con `swapWith` si lo hay).
 * `saveWorkout(planId, patch)` es el de lib/trainingPlans. Devuelve si el entreno
 * ya estaba en el reloj, para avisar de que hay que reenviarlo.
 */
export function applyMove(saveWorkout, workout, target, todayISO) {
  saveWorkout(workout.planId, { id: workout.id, date: target.date, moved_from: todayISO });
  if (target.swapWith) {
    saveWorkout(target.swapWith.planId, { id: target.swapWith.id, date: todayISO, moved_from: target.date });
  }
  return { onWatch: !!(workout.garmin_workout_id || target.swapWith?.garmin_workout_id) };
}

/** Marca hoy como saltado (a mano: la sincronización no lo vuelve a cambiar). */
export function applySkip(saveWorkout, workout) {
  saveWorkout(workout.planId, { id: workout.id, status: 'skipped', status_manual: true });
}
