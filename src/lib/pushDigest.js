// ============================================================================
// pushDigest — qué notificación toca mandar ahora, y con qué texto.
//
// Lo llama el servidor al final de cada /api/sync (cron cada 30 min). Dos avisos:
//   · morning — a partir de `morningHour` (hora local), una vez al día: la sesión
//               planificada de hoy, o que hoy toca descanso. Sin plan, nada.
//   · review  — en cuanto aparece una carrera de hoy y había sesión planificada:
//               planificado → hecho y su veredicto (lib/sessionReview). Una vez
//               por actividad.
// `sent` es el registro de lo ya enviado (`push_sent` en user_storage) para no
// repetir: `{ date, morning: bool, reviewed: [activityId] }`.
//
// Puro: el servidor lee los datos, decide con esto, envía y guarda `sent`.
// ============================================================================
import { trainingPlanDayFor } from './todaySession.js';
import { isRestWorkout, runsByDay } from './planActuals.js';
import { plannedFromSession, reviewSession } from './sessionReview.js';

const VERDICT_TITLE = { done: 'Sesión cumplida', over: 'Te pasaste hoy', short: 'Sesión corta' };

const fmtKm = (km) => String(Math.round(km * 10) / 10).replace('.', ',');

/** Fecha (YYYY-MM-DD) y hora local de `now` en la zona `tz`. */
export function localClock(now, tz) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map((p) => [p.type, p.value]));
  return { todayISO: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

/** Texto del aviso de la mañana, o null si hoy no hay plan que cubra el día. */
export function morningMessage(plans, todayISO) {
  const { workout, covered } = trainingPlanDayFor(plans, todayISO);
  if (!covered) return null;
  if (!workout || workout.status === 'skipped' || isRestWorkout(workout)) {
    return { title: 'Hoy toca descanso', body: 'Tu plan no tiene sesión hoy: es cuando se asimila la carga.', tag: `morning-${todayISO}`, url: '/' };
  }
  const vol = [
    Number.isFinite(workout.distance_km) ? `${fmtKm(workout.distance_km)} km` : null,
    Number.isFinite(workout.duration_min) ? `${workout.duration_min} min` : null,
  ].filter(Boolean).join(' · ');
  return {
    title: `Hoy: ${workout.type}`,
    body: [vol, workout.summary].filter(Boolean).join(' — ') || 'Abre la app para ver la sesión.',
    tag: `morning-${todayISO}`,
    url: '/',
  };
}

/** Texto del aviso de revisión, o null si hoy no se ha corrido o no había sesión. */
export function reviewMessage(plans, activities, todayISO) {
  const { workout } = trainingPlanDayFor(plans, todayISO);
  if (!workout || workout.status === 'skipped' || isRestWorkout(workout)) return null;
  const runs = runsByDay(activities).get(todayISO) ?? [];
  const review = reviewSession({ planned: plannedFromSession({ source: 'training_plan', workout }), runs });
  if (!review) return null;
  const done = review.basis === 'time' ? `${review.actual.movingMin} min` : `${fmtKm(review.actual.distanceKm)} km`;
  const pct = review.ratio != null ? ` (${Math.round(review.ratio * 100)} %)` : '';
  const hr = review.hrDelta > 0 ? ` FC +${review.hrDelta} ppm sobre lo previsto.` : '';
  return {
    title: VERDICT_TITLE[review.verdict],
    body: `${workout.type}: hecho ${done}${pct}.${hr}`,
    tag: `review-${todayISO}`,
    url: review.actual.activityId ? `/activity/${review.actual.activityId}` : '/',
    activityId: review.actual.activityId,
  };
}

/**
 * Avisos pendientes ahora: `{ messages, sent }`, con `sent` ya actualizado para
 * guardarlo tras enviar. `now` es un Date; `tz` la zona horaria del atleta.
 */
export function pendingPushes({ plans, activities, sent, now, tz = 'Europe/Madrid', morningHour = 7 }) {
  const { todayISO, hour } = localClock(now, tz);
  const state = sent?.date === todayISO ? { ...sent, reviewed: [...(sent.reviewed || [])] } : { date: todayISO, morning: false, reviewed: [] };
  const messages = [];

  const review = reviewMessage(plans, activities, todayISO);
  if (review && review.activityId != null && !state.reviewed.includes(review.activityId)) {
    messages.push(review);
    state.reviewed.push(review.activityId);
    // Si ya se ha corrido, el aviso de la mañana sobra.
    state.morning = true;
  }
  if (!state.morning && hour >= morningHour) {
    const morning = morningMessage(plans, todayISO);
    if (morning) messages.push(morning);
    state.morning = true;
  }
  return { messages, sent: state };
}
