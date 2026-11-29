// ============================================================================
// fitWorkout — un entreno del plan como archivo .fit de entrenamiento.
//
// El .fit de tipo "workout" lo entienden Garmin, Coros, Suunto, Wahoo y la
// mayoría de relojes: se copia al reloj (o se importa en su app) y guía la
// sesión paso a paso con sus objetivos. Formato del protocolo de la app
// (lib/workoutProtocol): cada bloque es un paso con su duración (tiempo o
// distancia), su objetivo (FC o ritmo) y su intensidad; las series (`reps`) se
// escriben como trabajo + recuperación + paso de repetición.
//
// El SDK de Garmin escribe los subcampos a través del campo principal en crudo:
// durationValue en ms (tiempo) o cm (distancia); FC personalizada = ppm + 100;
// velocidad en mm/s.
// ============================================================================
import { Encoder, Profile } from '@garmin/fitsdk';
import { stepKind, parseRecoveryMin, NON_RUNNING_KINDS } from './workoutProtocol.js';
import { parseHrRange } from './sessionReview.js';

const INTENSITY = { warmup: 'warmup', cooldown: 'cooldown', recovery: 'recovery', work: 'active', steady: 'active', drills: 'active' };

/** "4:30", "4:25–4:35", "4:30/km" → { lo, hi } en s/km (lo = más rápido), o null. */
export function parsePaceRange(text) {
  const m = String(text ?? '').match(/(\d{1,2}):(\d{2})(?:\s*[-–]\s*(\d{1,2}):(\d{2}))?/);
  if (!m) return null;
  const a = Number(m[1]) * 60 + Number(m[2]);
  const b = m[3] != null ? Number(m[3]) * 60 + Number(m[4]) : null;
  if (b == null) return { lo: a - 5, hi: a + 5 };
  return { lo: Math.min(a, b), hi: Math.max(a, b) };
}

/** Objetivo de un bloque: ritmo si lo trae, si no FC, si no libre. */
function targetOf(step) {
  const pace = parsePaceRange(step.pace);
  if (pace && pace.lo > 0) {
    // Ritmo más lento = velocidad más baja: el "low" de velocidad sale del ritmo alto.
    return {
      targetType: 'speed',
      targetValue: 0,
      customTargetValueLow: Math.round((1000 / pace.hi) * 1000),
      customTargetValueHigh: Math.round((1000 / pace.lo) * 1000),
    };
  }
  const hr = parseHrRange(step.hr);
  if (hr && (hr.lo != null || hr.hi != null)) {
    const lo = hr.lo ?? hr.hi - 15;
    const hi = hr.hi ?? hr.lo + 10;
    return { targetType: 'heartRate', targetValue: 0, customTargetValueLow: lo + 100, customTargetValueHigh: hi + 100 };
  }
  return { targetType: 'open', targetValue: 0 };
}

/** Duración de un bloque: distancia si la trae, si no tiempo, si no hasta pulsar vuelta. */
function durationOf(step) {
  const km = Number(step.distance_km);
  if (km > 0) return { durationType: 'distance', durationValue: Math.round(km * 100000) };
  const min = Number(step.duration_min);
  if (min > 0) return { durationType: 'time', durationValue: Math.round(min * 60000) };
  return { durationType: 'open', durationValue: 0 };
}

/** Pasos FIT (sin messageIndex) a partir de `structured_workout`. */
export function workoutSteps(structured) {
  const out = [];
  for (const step of Array.isArray(structured) ? structured : []) {
    const kind = stepKind(step);
    if (NON_RUNNING_KINDS.has(kind)) continue;
    const name = String(step.phase || '').slice(0, 15) || undefined;
    const reps = Math.max(1, Math.round(Number(step.reps) || 1));
    const base = { wktStepName: name, ...durationOf(step), ...targetOf(step), intensity: INTENSITY[kind] ?? 'active' };
    if (reps === 1) { out.push(base); continue; }
    const first = out.length;
    out.push({ ...base, intensity: 'active' });
    const rec = parseRecoveryMin(step.recovery);
    out.push({
      wktStepName: 'Recuperación',
      ...(rec ? { durationType: 'time', durationValue: Math.round(rec * 60000) } : { durationType: 'open', durationValue: 0 }),
      targetType: 'open', targetValue: 0, intensity: 'recovery',
    });
    // Paso de repetición: vuelve al primero `reps` veces en total.
    out.push({ durationType: 'repeatUntilStepsCmplt', durationValue: first, targetType: 'open', targetValue: reps });
  }
  return out;
}

/** El entreno como bytes de un .fit de tipo workout. */
export function workoutToFit(workout, { now = new Date() } = {}) {
  const steps = workoutSteps(workout?.structured_workout);
  if (!steps.length) throw new Error('El entreno no tiene bloques que exportar.');
  const encoder = new Encoder();
  encoder.onMesg(Profile.MesgNum.FILE_ID, {
    type: 'workout', manufacturer: 'development', product: 0, timeCreated: now, serialNumber: 1,
  });
  encoder.onMesg(Profile.MesgNum.WORKOUT, {
    sport: 'running', subSport: 'generic', numValidSteps: steps.length,
    wktName: String(workout.type || 'Entreno').slice(0, 30),
  });
  steps.forEach((s, messageIndex) => encoder.onMesg(Profile.MesgNum.WORKOUT_STEP, { messageIndex, ...s }));
  return encoder.close();
}

/** Nombre de archivo seguro para el entreno. */
export const fitFileName = (workout) => `${[workout?.date, workout?.type].filter(Boolean).join('_').replace(/[^\w\d-]+/g, '_').slice(0, 50) || 'entreno'}.fit`;
