// ============================================================================
// durabilityProfile — deriva cardíaca típica según lo que DURA la salida.
//
// La deriva de una sesión suelta dice poco: depende del calor, del perfil y de
// cómo te levantaste. La pregunta de maratón es otra: "¿a partir de cuánto
// tiempo se me suelta la FC?". Para eso se agrupan las salidas por duración y
// se da la MEDIANA de cada tramo, que aguanta bien un día raro.
//
// Decisiones:
//   - Ventana 'halves' de lib/decoupling para TODAS las clases. La de
//     'durability' (km 5–10 vs último 25%) es mejor en tiradas largas, pero
//     exige 10 km: mezclar ventanas entre clases rompería la comparación.
//   - Fuera competiciones (workout_type 1) y sesiones de calidad (3): en una
//     carrera la FC sube a propósito, y en series las mitades no comparan
//     esfuerzos parecidos.
//   - Una clase con menos de MIN_PER_CLASS salidas no se publica: una sola
//     tirada de 2 h 30 no es "tu durabilidad a 2 h 30".
//   - Sin redondear: redondear es cosa de quien lo pinta.
//
// Idea tomada de OpenAthlete (durabilityClasses); implementación propia.
// ============================================================================

import { decouplingPct, decouplingLevel } from './decoupling.js';

/** Tramos de duración en minutos: [desde, hasta). El último no tiene techo. */
export const DURATION_CLASSES = [
  { key: 'lt60', min: 30, max: 60 },
  { key: '60_90', min: 60, max: 90 },
  { key: '90_120', min: 90, max: 120 },
  { key: '120_150', min: 120, max: 150 },
  { key: 'gte150', min: 150, max: Infinity },
];

export const MIN_PER_CLASS = 3;
/** Días que cuentan como "reciente" para comparar con lo anterior. */
export const RECENT_DAYS = 84;
/** Deriva a partir de la cual la salida deja de ser aeróbicamente estable. */
export const BREAKPOINT_PCT = 5;

const EXCLUDED_WORKOUT_TYPES = new Set([1, 3]);

export function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function classOf(movingTimeS) {
  const min = movingTimeS / 60;
  return DURATION_CLASSES.find((c) => min >= c.min && min < c.max) ?? null;
}

/**
 * Salidas que entran al perfil, con su deriva. Las que no entran no se cuentan
 * en ninguna parte: no son "deriva 0", son "no medible".
 */
export function durabilityOutings(activities) {
  const out = [];
  for (const a of activities || []) {
    if (!a || EXCLUDED_WORKOUT_TYPES.has(a.workout_type)) continue;
    if (!(a.average_heartrate > 0)) continue;
    const cls = classOf(a.moving_time || 0);
    if (!cls) continue;
    const pct = decouplingPct(a.splits_metric);
    if (pct == null) continue;
    out.push({ id: a.id, date: a.start_date, moving_time: a.moving_time, cls: cls.key, pct });
  }
  return out;
}

/**
 * Perfil de durabilidad.
 *
 * Devuelve:
 *   classes    — una entrada por tramo de DURATION_CLASSES con `n`, `median_pct`
 *                (null si n < MIN_PER_CLASS), `level` y, si hay datos a ambos
 *                lados de `RECENT_DAYS`, `recent_median_pct`, `before_median_pct`
 *                y `delta_pct` (negativo = mejora).
 *   breakpoint — primer tramo publicado cuya mediana alcanza BREAKPOINT_PCT, o
 *                null si ninguno lo alcanza (o no hay tramos publicados).
 *   n_outings  — salidas que entraron.
 */
export function durabilityProfile(activities, { now = Date.now() } = {}) {
  const outings = durabilityOutings(activities);
  const cutoff = now - RECENT_DAYS * 86400000;

  const classes = DURATION_CLASSES.map((c) => {
    const mine = outings.filter((o) => o.cls === c.key);
    const pcts = mine.map((o) => o.pct);
    const enough = pcts.length >= MIN_PER_CLASS;
    const med = enough ? median(pcts) : null;
    const entry = {
      key: c.key,
      min_minutes: c.min,
      max_minutes: Number.isFinite(c.max) ? c.max : null,
      n: pcts.length,
      median_pct: med,
      level: decouplingLevel(med),
      recent_median_pct: null,
      before_median_pct: null,
      delta_pct: null,
    };
    if (enough) {
      const recent = mine.filter((o) => new Date(o.date).getTime() >= cutoff).map((o) => o.pct);
      const before = mine.filter((o) => new Date(o.date).getTime() < cutoff).map((o) => o.pct);
      if (recent.length >= MIN_PER_CLASS && before.length >= MIN_PER_CLASS) {
        entry.recent_median_pct = median(recent);
        entry.before_median_pct = median(before);
        entry.delta_pct = entry.recent_median_pct - entry.before_median_pct;
      }
    }
    return entry;
  });

  const bp = classes.find((c) => c.median_pct != null && c.median_pct >= BREAKPOINT_PCT);
  return {
    classes,
    breakpoint: bp ? { key: bp.key, min_minutes: bp.min_minutes, median_pct: bp.median_pct } : null,
    n_outings: outings.length,
  };
}
