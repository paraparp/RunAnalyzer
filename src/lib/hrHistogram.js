// ============================================================================
// hrHistogram — segundos pasados en cada pulsación, sacados del stream de FC.
//
// POR QUÉ EXISTE: el TRIMP de Banister crece EXPONENCIALMENTE con la FC, así que
// calcularlo sobre la FC media (de la sesión o de cada km) infravalora cualquier
// sesión con altibajos: diez 400 m con su recuperación promedian un km "suave"
// y la carga sale baja. Integrarlo muestra a muestra es lo correcto (Banister
// 1991; así lo hace también OpenAthlete).
//
// POR QUÉ UN HISTOGRAMA Y NO EL TRIMP: el TRIMP depende de la calibración
// (FCmax, FC de reposo, LTHR), que se re-detecta del historial y puede cambiar.
// El histograma no: es un dato de la sesión. Con él, `trimpFromHist` integra
// exactamente igual que sobre el stream, con la calibración que toque, sin
// volver a descargar nada. Ocupa ~100 enteros por actividad.
//
// Se cachea por actividad (campo `hr_hist`) desde la MISMA descarga de streams
// que `flat_efforts`, `stream_gap` y `hr_effort`: no cuesta peticiones extra.
// ============================================================================

// Versión del algoritmo, dentro del propio `hr_hist` como `_v`. Súbela SIEMPRE
// que cambie el cálculo, para que los valores cacheados se recalculen.
export const HR_HIST_VERSION = 1;

// Un hueco mayor entre muestras es una pausa o un corte de grabación: su tiempo
// no se reparte (igual que en streamGap).
const MAX_STEP_S = 30;
// Fuera de este rango la muestra es un artefacto del sensor, no una pulsación.
const MIN_BPM = 40;
const MAX_BPM = 230;

/** ¿Hay que (re)calcular el histograma de esta actividad? */
export const needsHrHist = (activity) =>
  !activity?.hr_hist || activity.hr_hist._v !== HR_HIST_VERSION;

/** ¿El `hr_hist` cacheado trae datos (y no solo el sello de versión)? */
export const hasHrHist = (h) => !!h && Array.isArray(h.s) && h.s.length > 0 && h.total_s > 0;

/**
 * streams: { time, heartrate } con `key_by_type`. No necesita GPS ni altitud,
 * así que vale también para cinta.
 *
 * Devuelve SIEMPRE un objeto versionado, con `reason` si no se pudo calcular:
 *   { _v, reason?, base?, s?: [segundos en base, base+1, …], total_s? }
 * Cada intervalo entre dos muestras se asigna a la media de sus dos FC.
 */
export function computeHrHist(streams) {
  const result = { _v: HR_HIST_VERSION };
  const time = streams?.time?.data;
  const hr = streams?.heartrate?.data;
  if (!Array.isArray(time) || !Array.isArray(hr)) return { ...result, reason: 'sin-fc' };
  const n = Math.min(time.length, hr.length);
  if (n < 2) return { ...result, reason: 'sin-fc' };

  const bins = new Map();
  let total = 0;
  for (let i = 1; i < n; i++) {
    const dt = time[i] - time[i - 1];
    if (!(dt > 0) || dt > MAX_STEP_S) continue;
    const a = hr[i - 1], b = hr[i];
    if (!(a >= MIN_BPM && a <= MAX_BPM && b >= MIN_BPM && b <= MAX_BPM)) continue;
    const bpm = Math.round((a + b) / 2);
    bins.set(bpm, (bins.get(bpm) || 0) + dt);
    total += dt;
  }
  if (!total) return { ...result, reason: 'sin-fc' };

  const keys = [...bins.keys()];
  const base = Math.min(...keys);
  const top = Math.max(...keys);
  const s = Array.from({ length: top - base + 1 }, (_, i) => bins.get(base + i) || 0);
  return { ...result, base, s, total_s: total };
}

/**
 * Integra `perMinute(bpm)` sobre el histograma: Σ minutos_en_bpm · perMinute(bpm).
 * Con perMinute = HRr·k1·e^(k2·HRr) es el TRIMP de Banister muestra a muestra.
 */
export function trimpFromHist(hist, perMinute) {
  if (!hasHrHist(hist)) return 0;
  let sum = 0;
  for (let i = 0; i < hist.s.length; i++) {
    if (hist.s[i]) sum += (hist.s[i] / 60) * perMinute(hist.base + i);
  }
  return sum;
}
