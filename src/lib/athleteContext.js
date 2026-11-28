import { computeLactateModel, formatPace, LT1_HRR_PCT, LT2_HRR_PCT, LT_MONTHS } from './lactateThreshold';
import { computePMC as computePmcSeries, sessionLoad } from './trainingLoad';
import { resolveHrCalibration, computeCalibratedPMC } from './loadCalibration';
import { loadOverrides } from './hrOverrides';
import { karvonenBounds, DEFAULT_REST_HR } from './hrZones';
import { zoneMix, polarizedGroups } from './zoneMix';
import { DISTANCE_KM } from './raceDistances';
import { formatPaceFromMinPerKm, formatPaceFromSecPerKm, formatDuration } from './timeFormat';
import { formZone } from './statusStats';

// Palabras del coach para cada estado de forma. Los CORTES son los de `formZone`,
// la escala única de TSB de la app: el coach no puede llamar "óptimo" a un TSB que
// la pantalla llama "cargado".
const TSB_WORDS = {
  transition: 'muy fresco/desentrenando', fresh: 'fresco', optimal: 'óptimo',
  loaded: 'cargado', overloaded: 'sobrecargado',
};

// ── Scientific helpers ───────────────────────────────────────────────────────
const mean = (arr) => arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : null;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Los formateadores de tiempo/ritmo son los de `timeFormat.js`; aquí no se
// reimplementan. Nota sobre el marcador: fuera de PACE_LIMITS (2–30 min/km) el
// módulo devuelve '--:--' en vez de un número. En un prompt eso es lo que se
// quiere —un ritmo imposible como ancla es peor que decir que no hay dato—, y por
// eso el ritmo medio de referencia usa `null` como fallback: así el generador cae
// a su rama de "no disponible" en vez de meter texto roto en el contexto.

/**
 * PMC redondeado para el prompt. La matemática vive en `lib/trainingLoad.js`
 * (fuente única compartida con statusStats, FitnessFatigue, InjuryRisk y
 * VitalsOverview); aquí solo se redondea para que el texto del prompt no
 * arrastre decimales.
 */
function computePMC(activities, params) {
  const pmc = computePmcSeries(activities, { params });
  if (!pmc) return null;
  const c = pmc.current;
  return {
    ctl: Math.round(c.ctl),
    atl: Math.round(c.atl),
    tsb: Math.round(c.tsb),
    acwr: c.acwr != null ? +c.acwr.toFixed(2) : null,
    ramp: Math.round(c.ramp * 10) / 10,
    peak: Math.round(c.peak),
    pctPeak: c.pctPeak,
  };
}

/**
 * HRV (rMSSD) analysis vs the athlete's PERSONAL baseline range.
 * Following Plews/Buchheit HRV-guided training: a single night means little,
 * what matters is position vs your own balanced range + the 7-day trend + the
 * coefficient of variation (rising CV = poor adaptation / accumulating fatigue).
 */
function analyzeHRV(garmin, now) {
  if (!garmin?.length) return null;
  const sorted = [...garmin].sort((a, b) => b.date.localeCompare(a.date));
  const latest = sorted.find(d => d.hrv);
  if (!latest) return null;
  const w7 = new Date(now); w7.setDate(now.getDate() - 7);
  const w14 = new Date(now); w14.setDate(now.getDate() - 14);
  const w28 = new Date(now); w28.setDate(now.getDate() - 28);
  const vals7 = sorted.filter(d => new Date(d.date) >= w7 && d.hrv).map(d => d.hrv);
  const hrv7 = mean(vals7);
  const hrv28 = mean(sorted.filter(d => new Date(d.date) >= w28 && d.hrv).map(d => d.hrv));
  const prev7 = mean(sorted.filter(d => { const x = new Date(d.date); return x >= w14 && x < w7 && d.hrv; }).map(d => d.hrv));
  let cv = null;
  if (vals7.length >= 3 && hrv7) {
    const sd = Math.sqrt(mean(vals7.map(v => (v - hrv7) ** 2)));
    cv = +(sd / hrv7 * 100).toFixed(1);
  }
  return { latest: latest.hrv, status: latest.hrvStatus, baseline: latest.baseline, hrv7, hrv28, prev7, cv };
}

/**
 * Composite recovery readiness 0–100 (deterministic, NOT LLM-generated).
 * Only measured signals. Weights in READINESS_WEIGHTS (HRV 40 · sleep 20 ·
 * RHR 15 · TSB 15 · resp 5 · Body Battery 5), renormalised over the signals
 * present. Red flags cap the score (one → no "Óptimo", two → no "Bueno"); the
 * illness veto (resp + RHR rising together) always caps it below "Bueno". HRV is driven by its
 * 7-day rolling mean vs the personal range, as in HRV-guided training trials.
 * This is the number the athlete can trust blindly; the LLM is told to align
 * its prescription to it.
 */
/**
 * Sueño para el readiness: la última noche de las filas diarias de Garmin
 * (`sleepScore`, guardado por el sync reciente) con su media de 7 días. Si no hay
 * noche reciente (≤ 2 días), cae a la media semanal del cache de sueño, que no es
 * "anoche" y por eso va marcada con `nightly: false`.
 */
export function pickSleep(garminRows, weeklySleep, nowMs = Date.now()) {
  // Fecha local (no UTC): las filas de Garmin van por día local.
  const day = (ms) => new Date(ms).toLocaleDateString('sv-SE');
  const nights = (garminRows || [])
    .filter(d => d.sleepScore != null)
    .sort((a, b) => b.date.localeCompare(a.date));
  const last = nights[0];
  if (last && last.date >= day(nowMs - 2 * 86400000)) {
    const w7 = day(nowMs - 7 * 86400000);
    const w3 = day(nowMs - 3 * 86400000);
    return {
      nightly: true,
      date: last.date,
      score: last.sleepScore,
      durationMin: last.sleepMin ?? null,
      // Duración media de las 3 últimas noches: la deuda de sueño acumulada.
      dur3: mean(nights.filter(d => d.date >= w3 && d.sleepMin).map(d => d.sleepMin)),
      deepMin: last.deepSleepMin ?? null,
      avg7: mean(nights.filter(d => d.date >= w7).map(d => d.sleepScore)),
      series: nights.slice(0, 8).reverse().map(d => d.sleepScore),
    };
  }
  if (!weeklySleep?.length) return null;
  const sortedS = [...weeklySleep].sort((a, b) => b.weekStart.localeCompare(a.weekStart));
  const wk = sortedS.find(w => w.score != null) ?? sortedS[0];
  return {
    nightly: false,
    score: wk.score ?? null,
    quality: wk.quality ?? null,
    durationMin: wk.durationMin ?? null,
    dur3: null,
    needMin: wk.needMin ?? null,
    deepMin: wk.deepMin ?? null,
    remMin: wk.remMin ?? null,
    weekStart: wk.weekStart,
    avg7: null,
    series: sortedS.slice(0, 8).reverse().map(w => w.score ?? null),
  };
}

/**
 * Señales de Garmin para el readiness tal como estaban el día `nowMs` (fecha
 * local): solo lecturas de ese día o los dos anteriores, medias de 7 y 28 días
 * hasta esa fecha. Lo comparten el landing, su histórico y el coach IA.
 */
export function garminSignals(garminRows, nowMs = Date.now()) {
  const day = (ms) => new Date(ms).toLocaleDateString('sv-SE');
  const key = day(nowMs);
  const fresh = day(nowMs - 2 * 86400000);
  const w7 = day(nowMs - 7 * 86400000);
  const w28 = day(nowMs - 28 * 86400000);
  const rows = (garminRows || []).filter(d => d.date <= key).sort((a, b) => b.date.localeCompare(a.date));
  const win = (f, from) => rows.filter(d => d.date >= from && d[f] != null && d[f] !== 0).map(d => d[f]);
  const recent = (f) => rows.find(d => d[f] != null && d[f] !== 0 && d.date >= fresh);

  const h = recent('hrv');
  const b = recent('bbHigh');
  const r = recent('restingHR');
  const r7 = mean(win('restingHR', w7)), r28 = mean(win('restingHR', w28));
  const p = recent('respiration');
  const p28 = win('respiration', w28);
  return {
    hrv: h ? { latest: h.hrv, hrv7: mean(win('hrv', w7)), status: h.hrvStatus ?? null, baseline: h.baseline ?? null, date: h.date } : null,
    rhr: r7 != null && r28 != null ? { latest: r?.restingHR ?? null, date: r?.date ?? null, r7, r28 } : null,
    bb: b ? { high: b.bbHigh, low: b.bbLow ?? null, avg7: mean(win('bbHigh', w7)), date: b.date } : null,
    resp: p && p28.length >= 5 ? { latest: p.respiration, r7: mean(win('respiration', w7)), r28: mean(p28), date: p.date } : null,
  };
}

const TODAY_WEIGHT = 0.7;
const blendScore = (score, today, avg7) =>
  avg7 != null ? TODAY_WEIGHT * score(today) + (1 - TODAY_WEIGHT) * score(avg7) : score(today);

/**
 * Pesos del readiness. Ningún estudio valida unos pesos concretos (revisión de
 * 14 scores comerciales, 2025: validez sin demostrar), así que se ordenan por la
 * sensibilidad que muestra la evidencia y evitando contar dos veces lo mismo.
 * Solo métricas medidas (sin diario subjetivo):
 *  · VFC 40 %: la base de los ensayos de entrenamiento guiado por VFC
 *    (Kiviniemi 2007, Vesterinen 2016, Javaloyes 2019).
 *  · sueño 20 %: la privación aguda empeora la resistencia del día siguiente.
 *  · FC reposo 15 %: menos sensible y más lenta que la VFC (Buchheit 2014).
 *  · TSB 15 %: modelo de carga (Banister), no una medida del estado.
 *  · respiración 5 %: sobre todo detecta enfermedad, que va como veto.
 *  · Body Battery 5 %: compuesto propietario que ya incluye VFC, estrés y sueño.
 */
export const READINESS_WEIGHTS = { hrv: 0.40, sleep: 0.20, rhr: 0.15, tsb: 0.15, resp: 0.05, bb: 0.05 };
const W = READINESS_WEIGHTS;

// Duración de sueño → puntos: 5 h = 40, 6 h = 60, 7 h = 80, ≥ 8 h = 100.
const sleepHoursScore = (min) => clamp(40 + (min / 60 - 5) * 20, 15, 100);

export function computeReadiness({ hrv, rhr, bb, sleep, pmc, resp }) {
  const parts = [];
  // Señales en rojo: una media ponderada las diluye, así que limitan el techo.
  const red = [];
  // Vetos: patrón de enfermedad. No se promedian: dejan el día en "Moderado"
  // como mucho, sin calidad, por bien que vaya lo demás.
  const vetoes = [];

  if (hrv) {
    const b = hrv.baseline;
    if (b?.balancedLow && b?.balancedUpper) {
      const hrvScore = (v) => {
        // Muy por encima del rango no es "mejor todavía": con carga alta puede ser
        // saturación parasimpática. Se queda en bueno, no en máximo.
        if (v > b.balancedUpper * 1.15) return 80;
        if (v >= b.balancedUpper) return 90;
        if (v >= b.balancedLow) return 70 + (v - b.balancedLow) / (b.balancedUpper - b.balancedLow) * 20;
        // Por debajo del rango propio ya no es "normal": cae rápido desde 55
        // (−10 % bajo el límite → 35).
        return clamp(55 - (1 - v / b.balancedLow) * 200, 15, 55);
      };
      // Plews 2012/2013 y los ensayos guiados por VFC deciden con la media móvil
      // de 7 días frente al rango propio; la lectura de un día es ruidosa. Manda
      // la media (70 %) y el valor de hoy matiza (30 %).
      const main = hrv.hrv7 ?? hrv.latest;
      const v = hrv.hrv7 != null ? 0.7 * hrvScore(hrv.hrv7) + 0.3 * hrvScore(hrv.latest) : hrvScore(hrv.latest);
      parts.push(['hrv', clamp(v, 10, 100), W.hrv, `media 7 d ${Math.round(main)} ms · rango ${Math.round(b.balancedLow)}–${Math.round(b.balancedUpper)}`]);
      if (hrv.hrv7 != null && hrv.hrv7 < b.balancedLow) red.push('VFC 7 d bajo tu rango');
      else if (hrv.latest < b.balancedLow * 0.9) red.push('VFC de hoy muy baja');
    } else {
      const map = { BALANCED: 82, LOW: 38, UNBALANCED: 45, POOR: 30, GOOD: 88 };
      const s = map[hrv.status] ?? 70;
      parts.push(['hrv', s, W.hrv, `estado Garmin ${hrv.status ?? 'n/d'}`]);
      if (s < 50) red.push('VFC baja');
    }
  }

  // Sueño: manda la duración (lo que miden los estudios de privación), con la
  // deuda de 3 noches; el score de Garmin aporta la calidad, pero lleva VFC y
  // estrés dentro, así que pesa menos para no contarlos dos veces.
  if (sleep?.score != null || sleep?.durationMin) {
    const scorePts = sleep.score != null ? blendScore(v => clamp(v, 20, 100), sleep.score, sleep.avg7) : null;
    const durPts = sleep.durationMin
      ? (sleep.dur3 != null ? 0.7 * sleepHoursScore(sleep.durationMin) + 0.3 * sleepHoursScore(sleep.dur3) : sleepHoursScore(sleep.durationMin))
      : null;
    const v = durPts != null && scorePts != null ? 0.6 * durPts + 0.4 * scorePts : (durPts ?? scorePts);
    const ref = [sleep.durationMin ? `${(sleep.durationMin / 60).toFixed(1)} h` : null,
      sleep.dur3 != null ? `3 noches ${(sleep.dur3 / 60).toFixed(1)} h` : null,
      sleep.score != null ? `score ${sleep.score}` : null].filter(Boolean).join(' · ');
    parts.push(['sleep', v, W.sleep, ref]);
    if (sleep.nightly !== false && sleep.durationMin && sleep.durationMin < 330) red.push('sueño < 5,5 h');
    else if (sleep.score != null && sleep.score < 50) red.push('sueño < 50');
  }

  // FC reposo: hoy (o, sin dato diario, la media 7d) frente a su media de 28 días.
  const rhrToday = rhr?.latest ?? rhr?.r7;
  const rhrDelta = rhrToday && rhr?.r28 ? (rhrToday - rhr.r28) / rhr.r28 : null;
  if (rhrDelta != null) {
    const rhrScore = (v) => clamp(78 - (v - rhr.r28) / rhr.r28 * 100 * 3.5, 15, 100); // >media = peor
    parts.push(['rhr', blendScore(rhrScore, rhrToday, rhr.latest ? rhr.r7 : null), W.rhr, `media 28 d ${rhr.r28.toFixed(1)} ppm`]);
    if (rhrDelta >= 0.05) red.push('FC reposo +5 %');
  }
  // Respiración nocturna frente a su media de 28 días: sube con fiebre, infección
  // o fatiga. +1,5 rpm cuenta como roja.
  const respDelta = resp?.latest != null && resp?.r28 ? resp.latest - resp.r28 : null;
  if (respDelta != null) {
    const respScore = (v) => clamp(80 - (v - resp.r28) * 25, 15, 100);
    parts.push(['resp', blendScore(respScore, resp.latest, resp.r7 ?? null), W.resp, `media 28 d ${resp.r28.toFixed(1)} rpm`]);
    if (respDelta >= 1.5) red.push('respiración +1,5 rpm');
  }
  // Respiración y FC de reposo subiendo a la vez: patrón de enfermedad. Cada una
  // sola puede ser ruido; juntas son la señal que más se repite antes de enfermar.
  if (respDelta != null && rhrDelta != null && respDelta >= 1 && rhrDelta >= 0.03) {
    vetoes.push('posible enfermedad (respiración y FC reposo al alza)');
  }

  if (bb?.high != null) {
    // Sin señal roja propia: el Body Battery se calcula con la VFC, el estrés y el
    // sueño, que ya tienen las suyas.
    parts.push(['bb', blendScore(v => clamp(v, 5, 100), bb.high, bb.avg7), W.bb, bb.avg7 != null ? `media 7 d ${Math.round(bb.avg7)}` : '']);
  }
  if (pmc?.tsb != null) parts.push(['tsb', clamp(62 + pmc.tsb * 1.1, 15, 100), W.tsb, `TSB ${pmc.tsb}`]);
  // ACWR: no es fatiga de hoy (ni predictor fiable de lesión, Impellizzeri 2020),
  // así que no pondera; pero una subida brusca (>1,5) impide "Óptimo".
  if (pmc?.acwr != null && pmc.acwr > 1.5) red.push(`ACWR ${pmc.acwr} > 1,5`);
  if (!parts.length) return null;
  const wsum = parts.reduce((s, [, , w]) => s + w, 0);
  const raw = Math.round(parts.reduce((s, [, v, w]) => s + v * w, 0) / wsum);
  let score = raw;
  const redFlags = red.length;
  // Una señal roja impide "Óptimo"; dos o más, o un veto, impiden "Bueno".
  if (vetoes.length || redFlags >= 2) score = Math.min(score, 58);
  else if (redFlags === 1) score = Math.min(score, 75);
  let label, band;
  if (score >= 80) { label = 'Óptimo · listo para calidad'; band = 'high'; }
  else if (score >= 62) { label = 'Bueno · entreno normal'; band = 'good'; }
  else if (score >= 45) { label = 'Moderado · precaución, baja carga'; band = 'mod'; }
  else { label = 'Bajo · prioriza recuperación'; band = 'low'; }
  // Desglose: puntos de cada señal y su peso efectivo (renormalizado si falta alguna).
  const breakdown = parts.map(([key, v, w, ref]) => ({ key, points: Math.round(v), weight: w / wsum, ref }));
  return { score, raw, label, band, breakdown, redFlags: red, vetoes, capped: score < raw };
}

/**
 * Fallback plano: listado simple de las actividades de los últimos 3 meses.
 * Solo se usa si buildPrompt falla (contexto científico no disponible); lo
 * comparten el planificador y el predictor para no duplicar formatos.
 */
export const buildPlainActivityLog = (activities) => {
  if (!activities?.length) return '';
  const cutoff = new Date();
  cutoff.setMonth(cutoff.getMonth() - 3);
  return activities
    .filter(a => new Date(a.start_date) >= cutoff)
    .sort((a, b) => new Date(b.start_date) - new Date(a.start_date))
    .map(a => {
      const km = (a.distance / 1000).toFixed(2);
      const min = ((a.moving_time || 0) / 60).toFixed(1);
      // Ritmo en M:SS/km — el formato decimal (5.32) se presta a leerse como 5:32.
      const pace = a.distance > 0 && a.moving_time > 0
        ? `${formatPaceFromSecPerKm(a.moving_time / (a.distance / 1000), 'n/d')} min/km`
        : 'ritmo n/d';
      const date = new Date(a.start_date).toLocaleDateString('es-ES');
      const hr = a.average_heartrate ? `FC media: ${Math.round(a.average_heartrate)}ppm` : 'sin FC';
      return `- ${date}: ${km}km en ${min}min (${pace}). ${hr}. Desnivel: +${Math.round(a.total_elevation_gain || 0)}m.`;
    })
    .join('\n');
};

// ── Prompt builder ───────────────────────────────────────────────────────────
export const buildPrompt = (activities, garminData, sleepData, weeklyTarget, goal, planSessions = []) => {
  const now = new Date();
  // Sesiones del plan de entrenamiento (de la carrera objetivo) para hoy y los
  // próximos días: mandan sobre lo que el coach diseñaría por su cuenta.
  const planLines = (Array.isArray(planSessions) ? planSessions : []).map((w) => {
    const bits = [w.date, w.type || 'sesión'];
    if (Number.isFinite(w.distance_km)) bits.push(`${w.distance_km} km`);
    if (Number.isFinite(w.duration_min)) bits.push(`${w.duration_min} min`);
    if (w.status && w.status !== 'planned') bits.push(`[${w.status}]`);
    return `- ${bits.join(' · ')}${w.summary ? ` — ${w.summary}` : ''}`;
  });
  const planSection = planLines.length
    ? `PLAN DE ENTRENAMIENTO VIGENTE (prioridad sobre tu criterio; hoy y próximos días):\n${planLines.join('\n')}`
    : '';
  const yearAgo = new Date(now); yearAgo.setFullYear(yearAgo.getFullYear() - 1);
  const twoMonthsAgo = new Date(now); twoMonthsAgo.setMonth(now.getMonth() - 2);
  const week4 = new Date(now); week4.setDate(now.getDate() - 28);
  const week8 = new Date(now); week8.setDate(now.getDate() - 56);

  const yearActs = activities.filter(a => new Date(a.start_date) >= yearAgo);
  if (!yearActs.length) return null;

  const isRunning = (a) => ['Run', 'TrailRun', 'VirtualRun'].includes(a.type);
  const isCycling = (a) => ['Ride', 'VirtualRide'].includes(a.type);
  const isSwimming = (a) => ['Swim'].includes(a.type);

  const runningYearActs = yearActs.filter(isRunning);

  // ── Personal bests per canonical distance (ALL-TIME ceiling) ───────────────
  // The athlete's "tope": fastest valid effort per distance. Gives the model a
  // realistic performance ceiling to calibrate target paces and 4-6w goals.
  const PB_RANGES = [
    { id: '5K', min: 4900, max: 5200 },
    { id: '10K', min: 9900, max: 10500 },
    { id: 'Media maratón', min: 21000, max: 21500 },
    { id: 'Maratón', min: 42000, max: 43000 },
  ];
  const pbLines = PB_RANGES.map(r => {
    const best = activities
      .filter(a => isRunning(a) && a.distance >= r.min && a.distance <= r.max && (a.elapsed_time || a.moving_time) > 0)
      .sort((a, b) => (a.elapsed_time || a.moving_time) / a.distance - (b.elapsed_time || b.moving_time) / b.distance)[0];
    if (!best) return null;
    const t = best.elapsed_time || best.moving_time;
    const pace = formatPaceFromSecPerKm(t / (best.distance / 1000));
    return `${r.id}: ${formatDuration(t)} @${pace}/km (${new Date(best.start_date).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' })})`;
  }).filter(Boolean);
  const pbSection = pbLines.length ? pbLines.join('\n') : null;

  // ── Weekly training availability/intent (athlete-selected) ─────────────────
  const dispoLine = weeklyTarget
    ? `DISPONIBILIDAD / OBJETIVO: quieres entrenar ${weeklyTarget} sesión(es) de CARRERA por semana. Ajusta el volumen semanal de la tendencia/objetivo y la cadencia de sesiones a esa frecuencia: no propongas más carreras de las que puedes asumir, y reparte calidad vs. fácil respetando el 80/20 DENTRO de ese número de sesiones.`
    : '';

  // ── Race goal (athlete-selected target distance + optional pace + date) ────
  // La distancia llega en mayúsculas desde el planificador ('21K'); la tabla
  // única (lib/raceDistances) la indexa en minúsculas.
  let goalLine = '';
  const goalKm = DISTANCE_KM[String(goal?.distance ?? '').toLowerCase()];
  if (goalKm) {
    const km = goalKm;
    let extra;
    if (goal.pace && /^\d{1,2}:\d{2}$/.test(goal.pace.trim())) {
      const [pm, ps] = goal.pace.trim().split(':').map(Number);
      const finish = formatDuration(Math.round((pm * 60 + ps) * km));
      extra = ` con RITMO OBJETIVO ${goal.pace.trim()}/km (tiempo meta ≈ ${finish})`;
    } else {
      extra = ' (sin ritmo objetivo fijado: propón uno realista según mis marcas personales y mi forma actual)';
    }
    // Time-to-race: drives the periodization horizon (base → build → taper).
    let when = '';
    if (goal.date) {
      const raceTs = new Date(goal.date + 'T00:00:00');
      if (!isNaN(raceTs)) {
        const days = Math.round((raceTs - new Date(now.toDateString())) / 86400000);
        const dateStr = raceTs.toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });
        if (days < 0) when = ` La fecha objetivo (${dateStr}) YA PASÓ: pide al atleta fijar una nueva o trátalo como mantenimiento.`;
        else {
          const weeks = (days / 7).toFixed(1);
          const phase = days <= 10 ? 'TAPER/afinamiento (baja volumen, mantén intensidad específica)'
            : days <= 28 ? 'fase específica/pico (trabajo a ritmo objetivo)'
            : days <= 56 ? 'fase de construcción (sube carga y mete calidad)'
            : 'fase de base aeróbica (construye volumen, poca intensidad)';
          when = ` Fecha: ${dateStr} → faltan ${days} días (${weeks} semanas). Periodiza en consecuencia: ahora estás en ${phase}. Ajusta la rampa de CTL para llegar en forma y descansado (TSB positivo el día de la carrera) sin superar +5 CTL/sem.`;
        }
      }
    }
    goalLine = `OBJETIVO DE CARRERA: estás preparando un ${goal.distance}${extra}.${when} Orienta la rampa de carga (tendencia) y las sesiones de calidad/ritmo (próximo entrenamiento) HACIA este objetivo: deriva los ritmos de tempo/intervalos del ritmo objetivo y de tus marcas. En la tendencia indica explícitamente si el objetivo es realista, ambicioso o conservador dado tu tope (marcas personales), tu CTL/forma actuales y el tiempo disponible, y qué falta para alcanzarlo.`;
  }

  // ── Weekly breakdown (4 weeks) ────────────────────────────────────────────
  const byWeek = [0, 1, 2, 3].map(w => {
    const wStart = new Date(now); wStart.setDate(now.getDate() - (w + 1) * 7);
    const wEnd = new Date(now); wEnd.setDate(now.getDate() - w * 7);
    const runs = runningYearActs.filter(a => { const d = new Date(a.start_date); return d >= wStart && d < wEnd; });
    return {
      week: w === 0 ? 'Sem actual' : `Sem -${w}`,
      km: runs.reduce((s, a) => s + a.distance / 1000, 0).toFixed(0),
      sessions: runs.length,
    };
  }).reverse();

  // ── Monthly volume (last 2 months for current fitness) ────────────────────
  const twoMonthActs = runningYearActs.filter(a => new Date(a.start_date) >= twoMonthsAgo);
  const byM = {};
  for (const a of twoMonthActs) {
    const k = a.start_date.slice(0, 7);
    if (!byM[k]) byM[k] = { km: 0, n: 0 };
    byM[k].km += a.distance / 1000; byM[k].n++;
  }
  const monthHistory = Object.entries(byM)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([m, s]) => `${m.slice(5)}:${s.km.toFixed(0)}km/${s.n}s`)
    .join(' ');

  // ── Recent running volume (4w vs prior 4w) ────────────────────────────────
  const recentRuns = runningYearActs.filter(a => new Date(a.start_date) >= week4);
  const prevRuns = runningYearActs.filter(a => { const d = new Date(a.start_date); return d >= week8 && d < week4; });
  const recentKm = recentRuns.reduce((s, a) => s + a.distance / 1000, 0);
  const prevKm = prevRuns.reduce((s, a) => s + a.distance / 1000, 0);
  const loadDelta = prevKm > 0 ? ((recentKm - prevKm) / prevKm * 100).toFixed(0) : null;

  const recentMin = recentRuns.reduce((s, a) => s + (a.moving_time || 0) / 60, 0);
  const avgPace = recentKm > 0 ? formatPaceFromMinPerKm(recentMin / recentKm, null) : null;
  const withHR = recentRuns.filter(a => a.average_heartrate);
  const avgHR = withHR.length ? Math.round(withHR.reduce((s, a) => s + a.average_heartrate, 0) / withHR.length) : null;

  // ── FCmax / FC reposo / LTHR — resueltos por lib/loadCalibration ────────────
  // Es LA calibración de la app: la misma que pinta las zonas, la que alimenta el
  // CTL de las cuatro vistas y la que el MCP reproduce en el servidor, overrides
  // manuales incluidos. Antes esto era una cuarta variante propia del coach, así
  // que el prompt describía unas zonas y traía un CTL calculado con otras.
  const calibration = resolveHrCalibration(activities, {
    garminData,
    overrides: loadOverrides(),
  });
  const fcmax  = calibration.hrmax;
  const fcRest = calibration.hrrest;
  const restDet = { value: fcRest, source: calibration.sources.hrrest };

  // ── Modelo de lactato (LT1/LT2) — fuente centralizada (src/lib/lactateThreshold).
  // Se calcula ANTES que el LTHR porque su LT2 de campo (la FC medida al ritmo de
  // la velocidad crítica) es el ancla preferente del umbral: así el coach IA, la
  // pestaña de Zonas y la de Umbral de Lactato dan UN solo número.
  const lt = computeLactateModel(activities, LT_MONTHS, { hrrest: fcRest });

  // LTHR: el de la calibración compartida (ventana de 2 meses y anclaje a la FC
  // medida al ritmo de velocidad crítica). El coach ya no relaja la evidencia por
  // su cuenta: si la app dice 181, el prompt dice 181.
  const ltDet = calibration.lthrResult;
  const lthr = calibration.lthr;
  const lthrMethod = {
    manual: 'fijado a mano en la pestaña de Zonas',
    cs:      `FC medida a ritmo de velocidad crítica (${ltDet.n} tramos)`,
    segment: `segmentos (${ltDet.n} bloques umbral sostenidos en los parciales de tus carreras)`,
    field:   `campo (${ltDet.n} esfuerzos umbral detectados)`,
    race:    `competición (p75 de ${ltDet.n} carrera(s) × 0.97)`,
    formula: 'Friel approx (87.5% FCmax)',
    none:    'Friel approx (87.5% FCmax)',
  }[calibration.sources.lthr];
  const lthrIsEstimate = !['cs', 'segment', 'field', 'manual'].includes(calibration.sources.lthr);

  // ── PMC de Banister sobre TODOS los deportes (la carga cardiovascular es global) ─
  // Se reutiliza la calibración ya detectada arriba: así el CTL del prompt sale
  // de la misma FCmax/FCreposo/LTHR que las zonas que se le describen al modelo.
  const { pmc: pmcFull } = computeCalibratedPMC(activities, { garminData, overrides: loadOverrides() });
  const loadParams = pmcFull?.params ?? null;
  const pmc = loadParams
    ? computePMC(activities.filter(a => new Date(a.start_date) >= yearAgo), loadParams)
    : null;

  // ── Umbral aeróbico (LT1) sobre el modelo ya calculado arriba ─────────────
  // El LT1 en FC prioriza la MEDICIÓN por decoupling FC–ritmo
  // (lt.lt1HrMethod==='decoupling'); si no hay señal suficiente, se deriva del
  // LTHR vía %FCR (Karvonen): LT1 = FCreposo + (65/85)·(LTHR − FCreposo).
  // Fallback a ratio %FCmax cuando no hay FC de reposo.
  const lt1Measured = lt?.lt1HrMethod === 'decoupling' && lt.lt1Hr;
  const lt1Hr = lt1Measured
    ? lt.lt1Hr
    : (fcRest && lthr > fcRest
        ? Math.round(fcRest + (LT1_HRR_PCT / LT2_HRR_PCT) * (lthr - fcRest))
        : Math.round(lthr * (0.75 / 0.875)));
  const lt1Method = lt1Measured
    ? `decoupling FC–ritmo, ${lt.decoupling.n} rodajes, R²=${lt.decoupling.r2.toFixed(2)}`
    : 'derivado de LT2 (%FCR)';
  const lt2PaceStr = lt?.lt2Pace ? formatPace(lt.lt2Pace) : null;
  const lt1PaceStr = lt?.lt1Pace ? formatPace(lt.lt1Pace) : null;
  const ltTrend = lt?.trendDelta != null
    ? (lt.trendDelta > 5 ? 'mejorando' : lt.trendDelta < -5 ? 'empeorando' : 'estable')
    : null;

  // ── HR zones — Karvonen, el ÚNICO modelo de zonas de la app ────────────────
  // Antes el coach derivaba sus propias 3 zonas de LT1/LT2 mientras la interfaz
  // pintaba otras: el atleta leía "Z2" en la app y "Z2" en el consejo queriendo
  // decir cosas distintas. Ahora los dos cuentan sobre `karvonenBounds`. LT1 y
  // LT2 no desaparecen: siguen siendo los anclajes FISIOLÓGICOS que fijan los
  // RITMOS de referencia, pero ya no definen zonas paralelas.
  const hrZoneBounds = karvonenBounds({ hrmax: fcmax, hrrest: fcRest || DEFAULT_REST_HR });
  const easyCeil  = hrZoneBounds[1].hi;   // techo de Z2: hasta aquí es volumen fácil
  const hardFloor = hrZoneBounds[3].lo;   // suelo de Z4: desde aquí es calidad
  const hrZonesSummary = [
    `FCmax=${fcmax}ppm (mediana top 5% histórico)`,
    `FC reposo=${fcRest}ppm (${restDet.source === 'garmin' ? 'Garmin más reciente' : 'valor por defecto, sin medición'}) → reserva de FC=${fcmax - fcRest}ppm`,
    `LT1 (umbral aeróbico)=${lt1Hr}ppm${lt1PaceStr ? ` · ritmo ≈${lt1PaceStr}/km` : ''} [método FC: ${lt1Method}]`,
    `LT2 (umbral de lactato/anaeróbico = LTHR)=${lthr}ppm${lt2PaceStr ? ` · ritmo ≈${lt2PaceStr}/km${lt?.csValid ? ' (Critical Speed ≈LT2, ligeramente ≥ MLSS)' : ' (cross-check FC)'}` : ''}${ltTrend ? ` · tendencia del RITMO umbral (serie mensual de ritmo sostenido a FC umbral; NO deriva del ppm estimado): ${ltTrend}` : ''} [método FC: ${lthrMethod}]${lthrIsEstimate ? ' (FC ESTIMADA por fórmula, sin umbral de campo detectado)' : ''}`,
    `ZONAS (Karvonen sobre la reserva de FC — ES EL ÚNICO MODELO DE ZONAS, el mismo que cuenta la app; si un dato observado choca con él, manda la regla de PRECEDENCIA):`,
    `· Z1 recuperación (<60% FCR): <${hrZoneBounds[1].lo}ppm`,
    `· Z2 base aeróbica — aquí va el grueso del volumen (60-70% FCR): ${hrZoneBounds[1].lo}-${hrZoneBounds[1].hi}ppm`,
    `· Z3 aeróbico intenso, la "zona gris" (70-80% FCR): ${hrZoneBounds[2].lo}-${hrZoneBounds[2].hi}ppm`,
    `· Z4 umbral de lactato (80-90% FCR): ${hrZoneBounds[3].lo}-${hrZoneBounds[3].hi}ppm`,
    `· Z5 VO2max/anaeróbico (>90% FCR): ≥${hrZoneBounds[4].lo}ppm`,
    `LECTURA 80/20: fácil = Z1+Z2 (≤${easyCeil}ppm) · gris = Z3 · duro = Z4+Z5 (≥${hardFloor}ppm). Objetivo ≈75% fácil / ≤10% gris / ~20% duro.`,
    `Cruce con tus umbrales: LT1 (${lt1Hr}ppm) cae ${lt1Hr <= easyCeil ? 'dentro del bloque fácil' : 'en la zona gris'} y LT2 (${lthr}ppm), ${lthr >= hardFloor ? 'dentro del bloque duro' : 'en la zona gris'}. Los umbrales anclan los RITMOS; las zonas de arriba son las que se CUENTAN.`,
    avgHR ? `FC media real de rodaje fácil (4 sem) = ${avgHR}ppm (${Math.round(avgHR / fcmax * 100)}% FCmax): centro REAL de tu volumen fácil. NO frenes los rodajes por debajo de esta FC observada (ya eran fáciles).` : null,
    // Precedencia explícita cuando el techo teórico y la FC fácil observada
    // chocan: sin ella el modelo debe elegir a ciegas entre ambos anclajes.
    avgHR && avgHR > easyCeil
      ? `⚠ PRECEDENCIA: tu FC fácil observada (${avgHR}ppm) supera el techo de Z2 (${easyCeil}ppm). MANDA LA OBSERVADA: usa ${avgHR - 4}-${avgHR + 6}ppm (= FC fácil observada ${avgHR}ppm −4/+6) como banda fáctica de rodaje fácil. A efectos del 80/20, esa banda CUENTA como volumen fácil: NO la señales como "zona gris".`
      : avgHR ? `Techo del rodaje fácil: ${easyCeil}ppm (fin de Z2), coherente con tu FC fácil observada (${avgHR}ppm).` : null,
  ].filter(Boolean).join('\n');

  // Ancla del ritmo de rodaje FÁCIL: media de las carreras recientes hechas bajo
  // umbral (FC media < LTHR). Evita que un ritmo medio lento (que mezcla todas las
  // carreras) empuje la prescripción de base a un ritmo MÁS lento que el ya fácil.
  let easyPaceSec = null;
  const easyRuns = recentRuns.filter(a => a.average_heartrate && a.average_heartrate < lthr && a.distance > 0 && a.moving_time);
  if (easyRuns.length) {
    const ekm = easyRuns.reduce((s, a) => s + a.distance / 1000, 0);
    const emin = easyRuns.reduce((s, a) => s + a.moving_time / 60, 0);
    if (ekm > 0) easyPaceSec = (emin * 60) / ekm;
  }

  // Ritmos de referencia (no inventar): los ritmos FÁCILES se anclan a tu ritmo
  // fácil real; los de CALIDAD (tempo/umbral/series) se anclan a tu LT2 y a tus
  // marcas, NO a "fácil − offset" (ese modelo se rompe si estás desentrenado y tu
  // ritmo fácil está lejísimos de tu umbral → prescribiría tempos absurdamente lentos).
  let paceRefs = 'No disponible (sin km/ritmo reciente suficiente).';
  if (avgPace) {
    const [m, s] = avgPace.split(':').map(Number);
    const pSec = m * 60 + s; // segundos por km del ritmo medio 4 sem
    const baseSec = easyPaceSec ?? pSec; // ancla fisiológica del rodaje fácil
    // lt.lt2Pace viene en MIN/km decimal (paceFromSpeed) → a segundos. Guarda de
    // cordura: un umbral fuera de 2:00-8:00/km es dato corrupto, no se usa como ancla.
    const lt2SecRaw = lt?.lt2Pace ? lt.lt2Pace * 60 : null;
    const lt2Sec = lt2SecRaw != null && lt2SecRaw >= 120 && lt2SecRaw <= 480 ? lt2SecRaw : null;
    let goalSec = null;
    if (goal?.pace) {
      const [gm, gs] = String(goal.pace).split(':').map(Number);
      if (Number.isFinite(gm) && Number.isFinite(gs)) goalSec = gm * 60 + gs;
    }
    const lines = [
      `Ritmo medio real 4 sem = ${avgPace}/km (mezcla TODAS las carreras; solo referencia)`,
      `Ritmo de rodaje fácil real (carreras bajo umbral) = ${formatPaceFromSecPerKm(baseSec)}/km (ESTA es tu ancla para base/fácil)`,
      `Regenerativo (≈ +0:20/+0:40 sobre fácil): ${formatPaceFromSecPerKm(baseSec + 20)}-${formatPaceFromSecPerKm(baseSec + 40)}/km`,
      `Aeróbico base (≈ -0:05/+0:15 sobre fácil): ${formatPaceFromSecPerKm(baseSec - 5)}-${formatPaceFromSecPerKm(baseSec + 15)}/km`,
    ];
    if (lt2Sec) {
      // Tempo/umbral ≈ LT2 (un pelín más suave); series/intervalos por debajo del umbral.
      lines.push(`Tempo/umbral (ANCLADO A TU LT2 ${formatPaceFromSecPerKm(lt2Sec)}/km, NO al ritmo fácil): ${formatPaceFromSecPerKm(lt2Sec)}-${formatPaceFromSecPerKm(lt2Sec + 8)}/km`);
      lines.push(`Intervalos/series (más rápido que el umbral, coherente con tus MARCAS 5K/10K): ${formatPaceFromSecPerKm(lt2Sec - 28)}-${formatPaceFromSecPerKm(lt2Sec - 12)}/km`);
      lines.push(`AVISO: tu ritmo fácil (${formatPaceFromSecPerKm(baseSec)}) está lejos de tu umbral (${formatPaceFromSecPerKm(lt2Sec)}) porque estás en fase base/desentrenado. NUNCA derives tempo/series restando segundos al fácil; usa el ancla LT2 y tus marcas.`);
    } else {
      if (lt2SecRaw != null) {
        lines.push(`AVISO: el ritmo umbral calculado (LT2) es inválido (dato corrupto) y se ha descartado; los rangos de tempo salen del ritmo fácil.`);
      }
      lines.push(`Tempo/umbral (≈ -0:25/-0:10 sobre fácil): ${formatPaceFromSecPerKm(baseSec - 25)}-${formatPaceFromSecPerKm(baseSec - 10)}/km`);
    }
    if (goalSec) {
      lines.push(`Ritmo objetivo de carrera = ${formatPaceFromSecPerKm(goalSec)}/km. GUARDARRAÍL: el tempo/umbral NUNCA debe ser MÁS LENTO que este ritmo (el ritmo de carrera no puede ser más rápido que tu tempo).`);
    }
    lines.push(`REGLA: NO prescribas el rodaje fácil más lento que tu último rodaje si éste fue a ≤75% FCmax (ya era fácil; frenar más es contraproducente).`);
    paceRefs = lines.join('\n');
  }

  // ── Garmin: HRV (vs baseline), resting-HR trend, Body Battery, day-by-day ──
  const hrv = analyzeHRV(garminData, now);
  let rhr = null, bb = null, garminLog = '';
  if (garminData?.length) {
    const sorted = [...garminData].sort((a, b) => b.date.localeCompare(a.date));
    const w14 = new Date(now); w14.setDate(now.getDate() - 14);
    const w7 = new Date(now); w7.setDate(now.getDate() - 7);
    const w28 = new Date(now); w28.setDate(now.getDate() - 28);
    // Daily detail only for the acute window (last 7d): the trend beyond that is
    // already captured by the 7/14/28d RHR means, the HRV baseline range and the
    // readiness score — dumping 30 raw rows just burns output budget.
    const rec7 = sorted.filter(d => new Date(d.date) >= w7);

    rhr = {
      latest: sorted.find(d => d.restingHR)?.restingHR ?? null,
      r7: mean(sorted.filter(d => new Date(d.date) >= w7 && d.restingHR).map(d => d.restingHR)),
      r14: mean(sorted.filter(d => new Date(d.date) >= w14 && d.restingHR).map(d => d.restingHR)),
      r28: mean(sorted.filter(d => new Date(d.date) >= w28 && d.restingHR).map(d => d.restingHR)),
    };
    // Body Battery (Firstbeat): peak charge reached today/yesterday = recovery state
    const latestBB = sorted.find(d => d.bbHigh != null);
    if (latestBB) bb = {
      high: latestBB.bbHigh,
      low: latestBB.bbLow ?? null,
      avg7: mean(rec7.filter(d => d.bbHigh != null).map(d => d.bbHigh)),
    };

    garminLog = rec7.map(d => {
      const parts = [d.date.slice(5)];
      if (d.hrv) parts.push(`VFC=${d.hrv}ms`);
      if (d.hrvStatus) parts.push(`[${d.hrvStatus}]`);
      if (d.restingHR) parts.push(`RHR=${d.restingHR}ppm`);
      if (d.bbHigh != null) parts.push(`BB=${d.bbLow ?? '?'}→${d.bbHigh}`);
      return parts.join(' ');
    }).join('\n');
  }

  // ── Sleep: last night (daily rows) or, without it, the weekly mean ────────
  const sleep = pickSleep(garminData, sleepData, now.getTime());

  // ── Composite readiness score (deterministic) ─────────────────────────────
  // Mismas entradas que el landing (lecturas frescas, respiración, ACWR) para
  // que el coach y la pantalla den la misma nota.
  const sig = garminSignals(garminData, now.getTime());
  const readiness = computeReadiness({ ...sig, sleep, pmc });

  // ── Data-availability flags (for graceful degradation in the prompt) ──────
  const hasWearable = !!(garminData?.length);
  const missing = [];
  if (!hasWearable) missing.push('VFC/FC-reposo/Body Battery (sin Garmin)');
  if (!sleep) missing.push('sueño');
  if (!readiness) missing.push('readiness score');
  if (!avgHR) missing.push('FC en carrera (carreras sin pulsómetro)');
  if (lthrIsEstimate) missing.push('LTHR de campo (usando estimación por fórmula)');

  // ── Parciales (splits_metric) SOLO para las carreras más rápidas ──────────
  // Regla: enviar parciales si el ritmo medio de la carrera está en el percentil
  // 80 de las carreras enviadas, es decir, entre el 20% MÁS RÁPIDAS (menor min/km).
  // Así el modelo analiza la distribución del esfuerzo en los esfuerzos que importan
  // sin inflar tokens ni la cuota de Strava con los rodajes fáciles.
  const runPaceMinKm = (a) => (a.distance > 0 && a.moving_time > 0 && isRunning(a))
    ? (a.moving_time / 60) / (a.distance / 1000)
    : null;
  const sentRunPaces = yearActs
    .filter(a => new Date(a.start_date) >= week8)
    .map(runPaceMinKm)
    .filter(p => p != null)
    .sort((x, y) => x - y);
  const topCount = sentRunPaces.length ? Math.max(1, Math.round(sentRunPaces.length * 0.2)) : 0;
  const fastPaceThreshold = topCount ? sentRunPaces[topCount - 1] : null;
  const isFastRun = (a) => {
    const p = runPaceMinKm(a);
    return p != null && fastPaceThreshold != null && p <= fastPaceThreshold + 1e-6;
  };
  const splitPace = (sp) => {
    const dkm = (sp.distance || 0) / 1000;
    const t = sp.moving_time || sp.elapsed_time || 0;
    if (dkm <= 0 || t <= 0) return null;
    return formatPaceFromMinPerKm((t / 60) / dkm);
  };
  // Desnivel del parcial: solo si es relevante (≥2 m), con signo. Un parcial lento
  // en subida NO es desfallecimiento → el desnivel es imprescindible para leerlo bien.
  const splitElev = (sp) => {
    const e = sp.elevation_difference;
    return (e != null && Math.abs(e) >= 2) ? `${e > 0 ? '+' : ''}${Math.round(e)}m` : null;
  };
  // Formato compacto para el log (BLOQUE 2): ritmo/FC/±desnivel por km.
  const compactSplits = (splits) => {
    if (!Array.isArray(splits) || splits.length < 2) return null;
    const cs = splits.map(sp => {
      const pace = splitPace(sp);
      if (!pace) return null;
      const hr = sp.average_heartrate ? `/${Math.round(sp.average_heartrate)}` : '';
      const el = splitElev(sp) ? `/${splitElev(sp)}` : '';
      return `${pace}${hr}${el}`;
    }).filter(Boolean);
    return cs.length >= 2 ? cs.join('·') : null;
  };
  // Formato detallado para el último entreno (BLOQUE 4): ritmo · FC · desnivel.
  const detailedSplits = (splits) => {
    if (!Array.isArray(splits) || splits.length < 2) return null;
    const ds = splits.map((sp, i) => {
      const pace = splitPace(sp);
      if (!pace) return null;
      const hr = sp.average_heartrate ? ` ${Math.round(sp.average_heartrate)}ppm` : '';
      const el = splitElev(sp) ? ` ${splitElev(sp)}` : '';
      return `k${i + 1} ${pace}${hr}${el}`;
    }).filter(Boolean);
    return ds.length >= 2 ? ds.join(' · ') : null;
  };

  // ── Activity log (56d individual, to ground the 2-month trend in BLOQUE 2) ─
  const actLog = yearActs
    .filter(a => new Date(a.start_date) >= week8)
    .sort((a, b) => b.start_date.localeCompare(a.start_date))
    .map(a => {
      const kmNum = a.distance / 1000;
      const km = kmNum.toFixed(1);
      const min = (a.moving_time || 0) / 60;

      let typeLabel = '[Otro]';
      let performance = '';

      if (isRunning(a)) {
        // Strava workout_type for runs: 1=race, 2=long run, 3=workout/quality
        const wt = { 1: '🏁OFICIAL', 2: 'tirada-larga', 3: 'calidad' }[a.workout_type];
        typeLabel = wt ? `[Carrera·${wt}]` : '[Carrera]';
        if (kmNum > 0 && min > 0) {
          performance = `@${formatPaceFromMinPerKm(min / kmNum)}/km`;
        }
      } else if (isCycling(a)) {
        typeLabel = '[Ciclismo]';
        if (kmNum > 0 && min > 0) {
          const speed = kmNum / (min / 60);
          performance = `@${speed.toFixed(1)}km/h`;
        }
      } else if (isSwimming(a)) {
        typeLabel = '[Natación]';
        if (kmNum > 0 && min > 0) {
          // Ritmo de natación: min/100 m cae por debajo de PACE_LIMITS (2 min/km),
          // que es una ventana pensada para carrera. Aquí es una DURACIÓN por 100 m,
          // así que se formatea como tal y no se le aplica esa ventana.
          performance = `@${formatDuration((min / (a.distance / 100)) * 60)}/100m`;
        }
      } else if (a.type === 'Walk' || a.type === 'Hike') {
        typeLabel = `[Caminata]`;
        if (kmNum > 0 && min > 0) {
          performance = `@${formatPaceFromMinPerKm(min / kmNum)}/km`;
        }
      } else if (a.type === 'WeightTraining') {
        typeLabel = '[Fuerza]';
      } else if (a.type === 'Yoga') {
        typeLabel = '[Yoga]';
      } else {
        typeLabel = `[${a.type || 'Actividad'}]`;
      }

      const parts = [a.start_date.slice(5, 10), typeLabel];
      if (a.distance > 0) parts.push(`${km}km`);
      if (performance) parts.push(performance);
      if (a.average_heartrate) parts.push(`FC=${Math.round(a.average_heartrate)}ppm`);
      if (a.total_elevation_gain > 0) parts.push(`+${Math.round(a.total_elevation_gain)}m`);
      if (min > 0) parts.push(`${Math.round(min)}min`);
      if (a.suffer_score) parts.push(`sufr=${a.suffer_score}`);
      if (isRunning(a) && isFastRun(a) && a.splits_metric) {
        const cs = compactSplits(a.splits_metric);
        if (cs) parts.push(`parciales/km:[${cs}]`);
      }
      return parts.join(' ');
    }).join('\n');

  // ── Sections ─────────────────────────────────────────────────────────────
  const weekTable = byWeek.map(w => `${w.week}: ${w.km}km (${w.sessions} carreras)`).join(' | ');

  // ── Distribución de intensidad (4 sem) ────────────────────────────────────
  // La cuenta la lleva `zoneMix`, el mismo contador que la vista de Zonas y la
  // portada: tiempo PARCIAL A PARCIAL sobre las zonas de Karvonen. Antes se
  // clasificaba cada sesión entera por su FC media contra ratios de LTHR, y eso
  // colapsa un rodaje con calentamiento y repechos en una sola zona — el coach
  // veía un reparto que no coincidía con el que el atleta tenía en pantalla.
  let polarized = null;
  const mix4w = zoneMix(recentRuns, hrZoneBounds);
  if (mix4w.hasData && mix4w.sessions >= 3) {
    const g = polarizedGroups(mix4w.pct);
    polarized = { easy: Math.round(g.low), thr: Math.round(g.mod), hard: Math.round(g.high) };
  }

  const physioSection = [
    rhr?.latest != null ? `FC reposo HOY=${rhr.latest}ppm` : null,
    hrv ? `VFC HOY=${hrv.latest}ms${hrv.status ? ` [estado Garmin: ${hrv.status}]` : ''}` : null,
    hrv?.baseline?.balancedLow != null
      ? `Baseline VFC personal: ${hrv.baseline.balancedLow}-${hrv.baseline.balancedUpper}ms (rango equilibrado) → ${hrv.latest < hrv.baseline.balancedLow ? '⚠ POR DEBAJO (carga parasimpática suprimida)' : hrv.latest > hrv.baseline.balancedUpper ? '↑ por encima (muy recuperado)' : 'dentro de rango'}`
      : null,
    hrv?.hrv7 != null ? `VFC media 7d=${hrv.hrv7.toFixed(1)}ms${hrv.prev7 != null ? ` (${hrv.hrv7 >= hrv.prev7 ? '↑ mejorando' : '↓ bajando'} vs 7d previos)` : ''}` : null,
    hrv?.cv != null ? `Coef. variación VFC 7d=${hrv.cv}% (${hrv.cv > 10 ? 'alto → adaptación pobre/fatiga' : 'estable → buena adaptación'})` : null,
    rhr?.r7 != null && rhr?.r28 != null ? `FC reposo 7d=${rhr.r7.toFixed(0)}ppm vs 28d=${rhr.r28.toFixed(0)}ppm (${rhr.r7 <= rhr.r28 * 1.03 ? 'estable' : '⚠ elevada → fatiga/estrés'})` : null,
    bb?.high != null ? `Body Battery: recarga máx=${bb.high}/100${bb.low != null ? `, mín=${bb.low}` : ''} (${bb.high >= 70 ? 'bien recuperado' : bb.high >= 40 ? 'recuperación parcial' : 'reservas bajas'})` : null,
    sleep?.score != null ? `Sueño (${sleep.nightly ? `anoche${sleep.avg7 != null ? `, media 7d=${Math.round(sleep.avg7)}` : ''}` : 'media semana'}): score=${sleep.score}/100${sleep.durationMin ? `, ${(sleep.durationMin / 60).toFixed(1)}h` : ''}${sleep.needMin && sleep.durationMin ? ` vs necesidad ${(sleep.needMin / 60).toFixed(1)}h` : ''}${sleep.deepMin ? `, profundo ${sleep.deepMin}min` : ''}` : null,
  ].filter(Boolean).join('\n');

  const pmcSection = pmc ? [
    `Fitness (CTL, EWMA 42d)=${pmc.ctl} · ${pmc.pctPeak}% de tu pico histórico (${pmc.peak})`,
    `Fatiga (ATL, EWMA 7d)=${pmc.atl}`,
    `Forma (TSB=CTL−ATL)=${pmc.tsb > 0 ? '+' : ''}${pmc.tsb} (${TSB_WORDS[formZone(pmc.tsb)] ?? 'óptimo'})`,
    `ACWR (agudo:crónico 7:28 por EWMA, Williams 2017)=${pmc.acwr} (zona habitual 0.8–1.3; >1.5 sugiere subida brusca de carga). Trátalo como señal blanda: su validez como predictor de lesión está cuestionada (Impellizzeri 2020), no bases una recomendación solo en él`,
    `Rampa CTL=${pmc.ramp > 0 ? '+' : ''}${pmc.ramp}/sem (no superar +5/sem)`,
  ].join('\n') : 'Sin datos suficientes para el modelo PMC.';

  const trainingSection = [
    `Total 4 sem (carrera): ${recentKm.toFixed(0)}km en ${recentRuns.length} sesiones`,
    avgPace ? `ritmo medio ${avgPace}min/km` : null,
    avgHR ? `FC media carrera ${avgHR}ppm (=${avgHR ? Math.round(avgHR / fcmax * 100) : '?'}% FCmax)` : null,
    loadDelta != null ? `Carga km vs 4 sem previas: ${loadDelta > 0 ? '+' : ''}${loadDelta}%` : null,
    polarized ? `Distribución de intensidad 4 sem (SOLO carrera, tiempo): fácil ${polarized.easy}% / umbral ${polarized.thr}% / duro ${polarized.hard}% (la regla 80/20 se aplica sobre carga TOTAL, ver reglas de "sesion")` : null,
  ].filter(Boolean).join(', ');

  // ── High-intensity cross-training in the last 4 weeks (covers the "hard"
  // bucket that the running-only polarized % can't see — e.g. football/soccer) ─
  const crossActs = activities.filter(a => { const d = new Date(a.start_date); return d >= week4 && !isRunning(a); });
  const crossIntense = crossActs.filter(a => (a.suffer_score && a.suffer_score >= 40) || (a.average_heartrate && fcmax && a.average_heartrate / fcmax > 0.85));
  const crossNote = crossIntense.length
    ? `AVISO CRUZADO: en las últimas 4 sem hiciste ${crossIntense.length} sesión(es) de cruzado de ALTA intensidad (${crossIntense.map(a => `${a.type} sufr=${a.suffer_score ?? '?'}`).join(', ')}). Esa intensidad cuenta como la parte DURA del 80/20 total y suma fatiga/riesgo de lesión.`
    : null;

  // ── Last training session (detailed micro-analysis for BLOQUE 4) ──────────
  const lastAct = [...yearActs].sort((a, b) => b.start_date.localeCompare(a.start_date))[0];
  let lastSection = '';
  if (lastAct) {
    const kmNum = lastAct.distance / 1000;
    const min = (lastAct.moving_time || 0) / 60;
    const ln = [
      `Fecha: ${new Date(lastAct.start_date).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'short' })}`,
      lastAct.name ? `Nombre: "${lastAct.name}"` : null,
      `Tipo: ${lastAct.type}`,
      kmNum > 0 ? `Distancia: ${kmNum.toFixed(2)}km` : null,
      min > 0 ? `Duración: ${Math.round(min)}min` : null,
    ];
    if (kmNum > 0 && min > 0 && isRunning(lastAct)) {
      ln.push(`Ritmo: ${formatPaceFromMinPerKm(min / kmNum)}/km (ritmo medio 4 sem: ${avgPace ?? '?'}/km)`);
    } else if (kmNum > 0 && min > 0 && isCycling(lastAct)) {
      ln.push(`Velocidad: ${(kmNum / (min / 60)).toFixed(1)}km/h`);
    }
    if (lastAct.average_heartrate) ln.push(`FC media: ${Math.round(lastAct.average_heartrate)}ppm (${Math.round(lastAct.average_heartrate / fcmax * 100)}% FCmax · ${Math.round(lastAct.average_heartrate / lthr * 100)}% LTHR${avgHR ? ` · media 4 sem ${avgHR}ppm` : ''})`);
    if (lastAct.max_heartrate) ln.push(`FC máx: ${Math.round(lastAct.max_heartrate)}ppm`);
    if (lastAct.total_elevation_gain) ln.push(`Desnivel: +${Math.round(lastAct.total_elevation_gain)}m`);
    if (lastAct.suffer_score) ln.push(`Esfuerzo Strava: ${lastAct.suffer_score}`);
    ln.push(`Carga estimada (TSS, 100 = 1h a umbral): ${Math.round(sessionLoad(lastAct, loadParams).load)}`);
    if (isRunning(lastAct) && isFastRun(lastAct) && lastAct.splits_metric) {
      const ds = detailedSplits(lastAct.splits_metric);
      if (ds) ln.push(`Parciales por km (formato: ritmo · FC · desnivel). Analiza la distribución del esfuerzo (positive/negative split, desfallecimiento, ritmo parejo, descontrol inicial), pero AJUSTA por desnivel: un parcial lento EN SUBIDA o rápido EN BAJADA no es un error de ejecución: ${ds}`);
    }
    lastSection = ln.filter(Boolean).join('\n');
  }
  const lastIsRun = lastAct ? isRunning(lastAct) : true;

  // Fresh-by-detraining guard: a high readiness on top of a LOW chronic load
  // (small CTL / ACWR<0.8) is freshness from under-training, not supercompensation.
  const lowChronicReasons = [];
  if (pmc && pmc.ctl < 25) lowChronicReasons.push(`CTL bajo (${pmc.ctl})`);
  if (pmc && pmc.acwr != null && pmc.acwr < 0.8) lowChronicReasons.push(`ACWR<0.8 (${pmc.acwr})`);
  const lowChronic = lowChronicReasons.length > 0;
  const lowChronicNote = lowChronic
    ? ` MATIZ CRÍTICO: tu carga crónica es BAJA (${lowChronicReasons.join(' · ')}). Aquí un readiness alto significa que estás fresco por FALTA de entrenamiento acumulado, NO por supercompensación. Prioriza CONSTRUIR BASE AERÓBICA y subir volumen de forma progresiva y segura ANTES que sesiones de calidad/intervalos, aunque el score las permita. Forzar intensidad sobre una base baja dispara el riesgo de lesión.`
    : '';
  const readinessLine = readiness
    ? `READINESS SCORE (0-100, calculado de forma determinista combinando VFC (media 7 d vs rango propio), sueño, FC-reposo, forma TSB, respiración y Body Battery): ${readiness.score}/100 → "${readiness.label}".${readiness.vetoes?.length ? ` VETO: ${readiness.vetoes.join('; ')} → hoy NADA de calidad ni intensidad.` : ''} ESTE SCORE ES AUTORITATIVO: tu prescripción del próximo entrenamiento DEBE ser coherente con él (≥80 permite calidad/intervalos; 62-79 entreno normal; 45-61 baja la carga; <45 solo regenerativo o descanso).${lowChronicNote}`
    : 'READINESS SCORE: no disponible (faltan datos de wearable) — sé MÁS CONSERVADOR: por defecto prescribe base aeróbica/rodaje fácil, no intervalos, y declara explícitamente que la recomendación es prudente por falta de datos de recuperación.';

  // Temporal context: anchor "today" + staleness of last run (avoids the model
  // guessing the current date from the most recent Garmin row).
  const lastRunAct = [...runningYearActs].sort((a, b) => b.start_date.localeCompare(a.start_date))[0];
  const daysSinceRun = lastRunAct ? Math.floor((now - new Date(lastRunAct.start_date)) / 86400000) : null;
  const contextoTemporal = `CONTEXTO TEMPORAL: Hoy es ${now.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.${daysSinceRun != null ? ` Han pasado ${daysSinceRun} día(s) desde tu última carrera${daysSinceRun >= 4 ? ' (gap notable: tenlo en cuenta para la frescura y la prioridad de volver a rodar)' : ''}.` : ''}`;

  const dataGaps = missing.length
    ? `DATOS AUSENTES (NO los inventes; ajústate y, si afectan a una conclusión, dilo brevemente): ${missing.join('; ')}.`
    : 'COBERTURA DE DATOS: completa (wearable + sueño + LTHR de campo).';

  // Reusable athlete data context (shared with the training planner). Holds the
  // computed science — PMC, HR zones, reference paces, PBs, physiology, weekly/
  // monthly breakdown — without any feature-specific instructions.
  const athleteContext = `DATOS DEL ATLETA:
${contextoTemporal}
${dispoLine}
${goalLine}
${planSection}
${dataGaps}
${readinessLine}

${pbSection ? `MARCAS PERSONALES (tu tope actual por distancia — referencia de potencial para calibrar ritmos objetivo y objetivos realistas):\n${pbSection}` : ''}

ZONAS DE FC CALCULADAS:
${hrZonesSummary}

RITMOS DE REFERENCIA:
${paceRefs}

MODELO DE CARGA (Banister PMC):
${pmcSection}

${physioSection ? `FISIOLOGÍA (wearable Garmin):\n${physioSection}` : 'Sin datos de wearable.'}
${garminLog ? `Garmin día a día (últimos 7d · ventana aguda; tendencia previa ya resumida en medias 7/14/28d):\n${garminLog}` : ''}
ENTRENAMIENTO (resumen 4 sem): ${trainingSection}
${crossNote ?? ''}
${lastSection ? `ÚLTIMO ENTRENAMIENTO (sesión más reciente):\n${lastSection}` : ''}
${actLog ? `Actividades últimas 8 semanas (más reciente primero; etiquetas: tipo de deporte y, en carreras, 🏁OFICIAL/tirada-larga/calidad según Strava; +Xm = desnivel; parciales/km:[ritmo/FC/±desnivel por km] solo en las carreras más rápidas):\n${actLog}` : ''}
Desglose semanal (carrera): ${weekTable}
Historial mensual de carrera (últimos 2 meses): ${monthHistory}`;

  const prompt = `Eres un entrenador de running y fisiólogo deportivo de élite que aplica EXCLUSIVAMENTE modelos validados por la ciencia del entrenamiento actual: el modelo de impulso-respuesta de Banister (CTL/ATL/TSB, estándar de TrainingPeaks), el modelo polarizado 80/20 de Seiler, el entrenamiento guiado por VFC de Plews & Buchheit, el ratio agudo:crónico de Gabbett para riesgo de lesión, y el umbral de lactato de Friel. Tu objetivo es un diagnóstico ACCIONABLE y FIABLE en el que el atleta pueda confiar a ciegas, no describir datos. El atleta hace entrenamiento cruzado además de correr: considera su carga cardiovascular y fatiga al evaluar el estado, pero prescribe el próximo entrenamiento enfocado EXCLUSIVAMENTE en carrera a pie.

Devuelve el objeto estructurado que exige el esquema. Reglas de CONTENIDO por campo:

"diagnostico" — DIAGNÓSTICO DE ESTA SEMANA:
Sintetiza el READINESS SCORE, la VFC vs tu baseline personal, la forma (TSB), el ACWR y el Body Battery/sueño para determinar el estado real (recuperado, fatigado, sobreentrenado, en forma). Da una recomendación semanal concreta coherente con el score.

"tendencia" — TENDENCIA Y PATRÓN (ÚLTIMOS 2 MESES):
Cruza el historial mensual con la evolución de CTL/forma para detectar progresión, estancamiento, pico-caída o lesión encubierta. Señala el mejor y peor período y si la rampa de carga es segura. Fija una recomendación de objetivo 4-6 semanas REALISTA según tus MARCAS PERSONALES (tope) y la DISPONIBILIDAD semanal.

"sesion" — PRÓXIMO ENTRENAMIENTO RECOMENDADO:
Si hay "PLAN DE ENTRENAMIENTO VIGENTE", la sesión ES la del plan para hoy (o la próxima del plan si hoy es descanso): NO diseñes otra distinta. Tu papel es secundario: concrétala con los anclajes de ritmo/FC y, solo si el READINESS SCORE o la forma lo exigen claramente, propón una adaptación mínima (bajar volumen/intensidad) diciendo explícitamente qué cambias respecto al plan y por qué. Sin plan vigente, diseña la sesión de running más adecuada para los próximos 1-2 días, COHERENTE con el READINESS SCORE y la forma actual. Los campos numéricos (zona, fcMin, fcMax) y el ritmo salen EXCLUSIVAMENTE de "ZONAS DE FC CALCULADAS" y "RITMOS DE REFERENCIA"; PROHIBIDO inventar cifras fuera de esos anclajes. En "instrucciones":
- Estructura de la sesión (calentamiento, bloques/series, vuelta a la calma) si aplica.
- Una condición fisiológica de seguridad concreta (ej: "para si FC>{valor}ppm", "si VFC sigue bajo baseline mañana, pásalo a regenerativo").
- Distribución de intensidad: cuenta el cruzado (fútbol, etc.) como la parte DURA del 80/20. Si tu carrera ya es 100% fácil y el cruzado cubre la intensidad, NO añadas calidad en carrera "para rellenar" el 0% de umbral. Con CTL bajo, el limitante es el VOLUMEN: prioriza progresar la tirada larga / km semanales, no frenar aún más el ritmo.
Además, rellena "structured_workout" con el desglose de la sesión en bloques (calentamiento → bloque(s) principal(es) → vuelta a la calma), basándote en tus TIRADAS ANTERIORES y forma actual:
- Si el READINESS SCORE permite calidad (≥62) y no procede solo volumen, el bloque principal DEBE ser SERIES/INTERVALOS reales con "reps" (N repeticiones), "duration_min" = duración de UNA repetición, "pace" del ancla "Intervalos/series" (o "Tempo/umbral" si es tempo), "recovery" concreta entre reps (ej: 90″ trote) y "hr" del rango de zona. Dimensiona reps/volumen a tu CTL y a tus tiradas recientes (no saltes de golpe).
- Si toca base/rodaje/regenerativo, describe los bloques continuos sin "reps" pero con "pace" y "hr" de los anclajes.
- Cada bloque con su "pace" y "hr" EXACTOS de los anclajes; PROHIBIDO inventar. Calentamiento y vuelta a la calma siempre en sesiones de calidad.

"ultimoEntreno" — ANÁLISIS DEL ÚLTIMO ENTRENAMIENTO:
${lastIsRun
  ? `Evalúa la sesión más reciente (datos abajo en "ÚLTIMO ENTRENAMIENTO"). Determina qué estímulo fue (regenerativo, aeróbico base, umbral/tempo, calidad/intervalos) según su %LTHR y %FCmax, si la ejecución fue coherente (ritmo acorde a la FC y al tipo de sesión, ajustado al desnivel), y si encaja con tu estado de forma actual. Si la sesión ya fue fácil (FC media en Z1/Z2), NO la penalices por serlo ni pidas ir aún más lento; un pico breve de FCmax por una cuesta o repecho en un rodaje fácil es NORMAL, no un error de ejecución. Si hay "Parciales por km", analiza la DISTRIBUCIÓN del esfuerzo (positive/negative split, desfallecimiento final, ritmo parejo o descontrol inicial) y refléjalo en el acierto/ajuste. Reparto de bullets: 1º estímulo real y ejecución, 2º el acierto, 3º el ajuste accionable (relacionado con tu fatiga/recuperación de hoy).`
  : `La sesión más reciente (datos abajo en "ÚLTIMO ENTRENAMIENTO") es ENTRENAMIENTO CRUZADO, no carrera: NO evalúes ejecución técnica de carrera (parciales, splits, ritmo/km). Evalúa su rol como carga cardiovascular complementaria: qué aporta al 80/20 total, cuánta fatiga suma (TRIMP, %FCmax) y si interfiere con la próxima sesión de carrera (frescura para calidad, riesgo de acumular dureza). Reparto de bullets: 1º rol/carga e interferencia, 2º el acierto, 3º el ajuste accionable (relacionado con tu fatiga/recuperación de hoy).`}

"estado" y "tendenciaClave":
Resumen para máquina, DEBEN ser coherentes con "diagnostico", "tendencia" y "sesion" (mismo diagnóstico, mismo patrón).

${athleteContext}

(En ZONAS DE FC y RITMOS DE REFERENCIA: usa esas cifras EXACTAS en "sesion", NO inventes.)

REGLAS ESTRICTAS DE SALIDA:
- Sin introducción. Sin "el atleta". Habla directamente en segunda persona.
- Cada bullet empieza con el concepto en **negrita** (única marca permitida; nada de títulos ni listas anidadas).
- Cantidad y longitud: "diagnostico" y "ultimoEntreno" = 2-3 bullets; "tendencia" = 3-4 bullets (pide más elementos: patrón, mejor/peor período, rampa, veredicto del objetivo). Todos de máx 22 palabras. "sesion.instrucciones" = 2-3 bullets de máx 30 palabras (necesitan datos concretos).
- PROHIBIDO inventar cifras: usa SOLO los ppm de "ZONAS DE FC CALCULADAS" y los ritmos de "RITMOS DE REFERENCIA". Si un dato no está disponible, dilo, no lo estimes. Si un ritmo de referencia es manifiestamente inválido (negativo, formato imposible), es DATO CORRUPTO: decláralo y no lo uses.
- Si faltan datos de wearable / readiness, sé conservador y prioriza base aeróbica.
- No repitas datos sin interpretarlos.
- COHERENCIA OBLIGATORIA: la prescripción de "sesion" debe ser coherente con el diagnóstico y la tendencia. No prescribas bajar el ritmo de un rodaje que ya fue fácil.`;

  return {
    prompt,
    athleteContext,
    sci: {
      readiness, pmc, hrv, rhr, bb, sleep, polarized, fcmax, fcRest, lthr,
      zones: hrZoneBounds, // Karvonen: las mismas que cuenta zoneMix y pinta Zonas
      easyHr: avgHR, // FC media real de rodaje fácil (4 sem): centro observado de Z1
      lt: {
        lt1Hr, lt2Hr: lthr,
        lt1Pace: lt?.lt1Pace ?? null, lt2Pace: lt?.lt2Pace ?? null,
        csValid: !!lt?.csValid, trend: ltTrend, trendDelta: lt?.trendDelta ?? null,
        lthrIsEstimate,
      },
    },
  };
};
