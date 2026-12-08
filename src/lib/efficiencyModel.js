// ============================================================================
// efficiencyModel — la "Eficiencia" única de la app, ajustada por desnivel Y velocidad.
//
// EL PROBLEMA. El cociente m/latido (velocidad·60 / FC) mejora solo con ir más
// rápido: la recta FC~velocidad tiene intercepto (la FC no baja a 0 al pararse),
// así que al subir el ritmo la FC sube proporcionalmente MENOS y el cociente
// crece. Un tempo salía "más eficiente" que un rodaje, y un rodaje lento "peor".
// Y el desnivel lo movía otro tanto. Cada pantalla lo corregía a su manera (o no),
// así que los números no eran comparables entre sí.
//
// LA SOLUCIÓN. Los factores de ajuste se estiman con TODAS las sesiones
// comparables del atleta (mismo modelo que el Comparador, `compareEfficiency`):
//
//     FC = b0 + b·(GAP − GAP_ref) + d·meses [+ c·(WBGT − WBGT_medio)]
//
//   · desnivel → la velocidad es GAP (por km o de la ventana estable), no la cruda;
//   · velocidad → b (ppm por m/s), del propio histórico, encogida hacia un prior
//     fisiológico para que nunca salga absurda;
//   · calor → c, solo si hay WBGT en la mayoría de sesiones.
//
// Cada sesión se lleva al ritmo de referencia (la mediana del atleta, redondeada a
// 5 s/km para que no baile al entrar sesiones nuevas):
//
//     FC_ref = FC − b·(GAP − GAP_ref) − c·(WBGT − WBGT_ref)
//     EF     = GAP_ref·60 / FC_ref          (m/latido; MÁS es mejor)
//
// Es decir: "cuántos metros por latido habrías hecho ese día a tu ritmo habitual,
// en llano". Comparable entre rodajes, tiradas y tempos.
//
// Devuelve null (mejor un hueco que un número engañoso) para: series/fartlek (CV de
// velocidad entre km alto), competiciones, sesiones < 3 km, ritmos tan lejos de la
// referencia (±30 %) que la recta ya no vale, y esfuerzos casi a tope (FC media por
// encima del 92 % de la FCmax observada) aunque no estén marcados como carrera.
// ============================================================================

import { sessionPoint, compareEfficiency, MAX_SPLIT_CV, SLOPE_PRIOR, secPerKm } from './efficiencyCompare.js';

/** Distancia mínima para que la sesión aporte eficiencia. */
const MIN_DISTANCE_M = 3000;
/** Máxima separación relativa del GAP respecto a la referencia. */
const MAX_EFFORT_DEV = 0.30;
/** Redondeo del ritmo de referencia (s/km). */
const REF_ROUND_S = 5;
/** Techo de FC media (fracción de la FCmax observada): por encima la sesión es
 *  supra-umbral (un 5k a tope sin marcar como competición) y la recta FC~ritmo ya
 *  no vale — la FC satura y el cociente se hunde. No es filtrar por el resultado:
 *  solo corta el extremo donde el modelo lineal no aplica. */
const HR_CEILING_FRAC = 0.92;

/** FCmax observada robusta: percentil 98 de las máximas de carrera (sin picos sueltos). */
function observedMaxHr(activities) {
  const xs = activities
    .filter((a) => /run/i.test(a?.sport_type || a?.type || '') && a.max_heartrate > 100 && a.max_heartrate < 230)
    .map((a) => a.max_heartrate).sort((a, b) => a - b);
  return xs.length >= 5 ? xs[Math.floor((xs.length - 1) * 0.98)] : null;
}

const usable = (p) => p.ok && !p.race && p.distance_m >= MIN_DISTANCE_M
  && !(p.split_cv != null && p.split_cv > MAX_SPLIT_CV);

/** Mínimo de sesiones de calidad (ventana estable o por km) para estimar la
 *  pendiente solo con ellas. */
const MIN_QUALITY_FIT = 15;

const cache = new WeakMap();

/**
 * Modelo del atleta a partir de su histórico. Cacheado por array de actividades.
 * @param {object[]} activities  actividades de Strava (cualquier deporte: se filtran)
 * @param {object} [opts] `pointOpts` se pasa a `sessionPoint` (wbgtOf, hrSourceOf)
 * @returns {null | { slope, ref_effort, ref_pace_s, heat_coef, wbgt_ref, n, slope_source }}
 */
export function athleteEfficiencyModel(activities, { pointOpts } = {}) {
  if (!Array.isArray(activities)) return null;
  if (!pointOpts && cache.has(activities)) return cache.get(activities);

  const hrMax = observedMaxHr(activities);
  const hrCeiling = hrMax ? hrMax * HR_CEILING_FRAC : null;
  const points = activities.map((a) => sessionPoint(a, pointOpts))
    .filter((p) => usable(p) && !(hrCeiling && p.hr > hrCeiling))
    .sort((a, b) => a.ts - b.ts);
  let model = null;
  if (points.length) {
    const med = points.map((p) => p.effort).sort((a, b) => a - b)[Math.floor(points.length / 2)];
    const refPace = Math.round(secPerKm(med) / REF_ROUND_S) * REF_ROUND_S;
    const refEffort = 1000 / refPace;
    // La PENDIENTE se estima solo con pares de calidad (ventana estable o por km).
    // Los pares de sesión entera (media con calentamiento, paradas y deriva) meten
    // ruido en el ritmo y aplanan la recta por atenuación: con datos reales salía
    // 12 ppm por m/s con ellos frente a 24-41 sin ellos, y una pendiente plana
    // vuelve a premiar las sesiones rápidas. Se normaliza igual CUALQUIER sesión.
    const quality = points.filter((p) => p.source === 'window' || p.source === 'splits');
    const fit = compareEfficiency(quality.length >= MIN_QUALITY_FIT ? quality : points, { refEffort });
    // Historial corto (< 3 sesiones): sin regresión posible, pendiente fisiológica típica.
    model = {
      n: points.length, slope: SLOPE_PRIOR.mean, slope_source: 'prior',
      ref_effort: refEffort, ref_pace_s: refPace, heat_coef: null, wbgt_ref: null, hr_ceiling: hrCeiling,
    };
    if (fit.ok) {
      model = {
        n: fit.n,
        slope: fit.slope,
        slope_source: fit.slope_source,
        ref_effort: refEffort,
        ref_pace_s: refPace,
        heat_coef: fit.heat_coef,
        wbgt_ref: fit.wbgt_ref,
        hr_ceiling: hrCeiling,
      };
    }
  }
  if (!pointOpts) cache.set(activities, model);
  return model;
}

/**
 * Eficiencia normalizada de UNA sesión, con el modelo del histórico `activities`.
 * @returns {null | { ef, hr_at_ref, ref_pace_s, raw_ef, gap_ms, source }}
 *   ef     — m/latido al ritmo de referencia (MÁS es mejor)
 *   raw_ef — el cociente sin normalizar (GAP·60/FC), solo informativo
 *   source — de dónde sale el par (GAP, FC): 'window' | 'splits' | 'whole'
 */
export function normalizedEfficiency(activity, activities, { model, pointOpts } = {}) {
  const m = model ?? athleteEfficiencyModel(activities);
  if (!m || !activity) return null;
  const p = sessionPoint(activity, pointOpts);
  if (!usable(p)) return null;
  if (Math.abs(p.effort / m.ref_effort - 1) > MAX_EFFORT_DEV) return null;
  if (m.hr_ceiling && p.hr > m.hr_ceiling) return null;

  const heat = m.heat_coef && Number.isFinite(p.wbgt) && Number.isFinite(m.wbgt_ref)
    ? m.heat_coef * (p.wbgt - m.wbgt_ref) : 0;
  const hrAtRef = p.hr - heat - m.slope * (p.effort - m.ref_effort);
  if (!(hrAtRef > 60)) return null;
  return {
    ef: (m.ref_effort * 60) / hrAtRef,
    hr_at_ref: hrAtRef,
    ref_pace_s: m.ref_pace_s,
    raw_ef: (p.effort * 60) / p.hr,
    gap_ms: p.effort,
    source: p.source,
  };
}

/** Atajo: solo el número (o null). */
export const efOf = (activity, activities, opts) => normalizedEfficiency(activity, activities, opts)?.ef ?? null;

/**
 * Eficiencia normalizada de un TRAMO (velocidad GAP + FC media), con un modelo ya
 * construido. Para ventanas dentro de una sesión (streams), donde no hay actividad
 * entera que pasar a `normalizedEfficiency`. null sin modelo o con datos inválidos.
 */
export function efAtRef(gapSpeedMs, hr, model) {
  if (!model || !(gapSpeedMs > 0) || !(hr > 0)) return null;
  if (model.hr_ceiling && hr > model.hr_ceiling) return null;
  const hrAtRef = hr - model.slope * (gapSpeedMs - model.ref_effort);
  return hrAtRef > 60 ? (model.ref_effort * 60) / hrAtRef : null;
}
