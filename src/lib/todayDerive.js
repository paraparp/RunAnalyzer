// ============================================================================
// todayDerive — los cálculos de la portada (Hoy), fuera del componente.
//
// Cada función es lo que antes era un `useMemo` de TodayView, sin cambios de
// criterio: la vista solo los memoriza y pinta. Así se pueden probar sin montar
// React y el componente se lee como un índice de bloques.
// ============================================================================
import { formZone, isRun } from './statusStats.js';
import { computeReadiness, pickSleep, garminSignals } from './athleteContext.js';
import { classifyHR } from './hrZones.js';
import { zoneMix, polarizedGroups, polarizationStatus } from './zoneMix.js';
import { formatPaceFromSpeed, formatPaceFromSecPerKm } from './timeFormat.js';
import { efficiencyMPerBeat } from './efficiencyFactor.js';
import { weekStartKey } from './isoWeek.js';
import { toISODate } from './planSchedule.js';
import { daysUntil } from './timeFormat.js';

const DASH = '—';
const DAY_NAMES = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

/** Cadencia en pasos por minuto: Strava da zancadas por pie (< 120). */
export const spm = (c) => (c ? (c < 120 ? c * 2 : c) : null);

const median = (arr) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const mondayOf = (nowMs) => {
  const now = new Date(nowMs);
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
};

/**
 * Reparto por zonas de una ventana de `days` días hasta `nowMs`, con su lectura
 * polarizada y el veredicto 80/20.
 */
export function zoneWindow(runs, bounds, days, nowMs) {
  if (!bounds) return { hasData: false, bounds: null, pct: [], groups: null, verdictKey: null };
  const mix = zoneMix(runs, bounds, { days, now: nowMs });
  if (!mix.hasData) return { hasData: false, bounds, pct: [], groups: null, verdictKey: null };
  const groups = polarizedGroups(mix.pct);
  return {
    hasData: true,
    bounds,
    pct: mix.pct.map(p => Math.round(p)),
    times: mix.times,
    totalSec: mix.totalSec,
    groups,
    verdictKey: polarizationStatus(groups.low, groups.mod, groups.high),
    avgOnlySessions: mix.avgOnlySessions,
    sessions: mix.sessions,
  };
}

/** La semana va del lunes a las 00:00 hasta ahora: ventana fraccionaria en días. */
export function zoneWeekWindow(runs, bounds, nowMs) {
  return zoneWindow(runs, bounds, (nowMs - mondayOf(nowMs).getTime()) / 86400000, nowMs);
}

/** Readiness de los últimos 7 días con los datos que había cada día; hoy, el del anillo. */
export function readinessHistoryFrom({ garmin, pmcSeries, nowMs, today }) {
  const pmcByDay = new Map((pmcSeries ?? []).map(d => [d.date, d]));
  const out = [];
  for (let k = 6; k >= 0; k--) {
    const ref = new Date(nowMs);
    ref.setDate(ref.getDate() - k);
    ref.setHours(12, 0, 0, 0);
    const refMs = ref.getTime();
    const key = toISODate(ref);
    const upTo = (garmin ?? []).filter(d => d.date <= key);
    const p = pmcByDay.get(key);
    const r = computeReadiness({
      ...garminSignals(garmin, refMs),
      sleep: pickSleep(upTo, null, refMs),
      pmc: p ? { tsb: Math.round(p.tsb), acwr: p.acwr ?? null } : null,
    });
    out.push({ date: key, score: r?.score ?? null });
  }
  // El día de hoy, idéntico al anillo (incluye el fallback de sueño semanal).
  out[6].score = today?.score ?? null;
  const vals = out.filter(d => d.score != null);
  const delta = vals.length >= 2 ? vals[vals.length - 1].score - vals[0].score : null;
  return { days: out, delta };
}

/**
 * Color de cada señal del readiness frente a su propia referencia. Cinco niveles:
 * verde = mejor de lo habitual · azul = normal · ámbar = algo peor ·
 * naranja = claramente peor · rojo = señal roja del cálculo (frena la nota).
 * Hoy se compara con el MES (28 d), no con la semana — si la semana entera ha
 * sido mala, compararse con ella la esconde. Y la semana frente al mes, aparte:
 * una semana floja sube el nivel a ámbar.
 */
export function signalTones({ wearables, garmin, hrvDeltaPct, rhrNow, nowMs, todayISO }) {
  const { hrv, rhr, sleep: sl, bb } = wearables;
  const T = ['emerald', 'blue', 'amber', 'orange', 'rose'];
  const keyOf = (n) => toISODate(new Date(nowMs - n * 86400000));
  const win = (f, from) => {
    const v = (garmin ?? []).filter(r => r.date >= from && r.date <= todayISO && r[f] != null && r[f] !== 0).map(r => r[f]);
    return v.length >= 3 ? v.reduce((x, y) => x + y, 0) / v.length : null;
  };
  const m = (f) => ({ w: win(f, keyOf(7)), mo: win(f, keyOf(28)) });
  const slM = m('sleepScore'), bbM = m('bbHigh');
  const week = {
    hrv: !!(hrv?.baseline?.balancedLow && hrv.hrv7 != null && hrv.hrv7 < hrv.baseline.balancedLow),
    rhr: !!(rhr?.r7 != null && rhr?.r28 && (rhr.r7 - rhr.r28) / rhr.r28 >= 0.02),
    sleep: slM.w != null && slM.mo != null && slM.w < slM.mo - 5,
    bb: bbM.w != null && bbM.mo != null && bbM.w < bbM.mo - 8,
  };
  const dev = hrvDeltaPct;
  const hrvL = !hrv ? null
    : hrv.baseline?.balancedLow
      ? (hrv.latest < hrv.baseline.balancedLow ? 4
        : hrv.latest >= hrv.baseline.balancedUpper || (dev != null && dev > 5) ? 0
        : dev == null || dev >= -5 ? 1 : dev >= -10 ? 2 : 3)
      : ({ GOOD: 0, BALANCED: 1, UNBALANCED: 2, LOW: 3, POOR: 4 }[hrv.status] ?? null);
  const d = rhr && rhrNow != null ? (rhrNow - rhr.r28) / rhr.r28 : null;
  const rhrL = d == null ? null : d >= 0.05 ? 4 : d >= 0.035 ? 3 : d >= 0.02 ? 2 : d <= -0.02 ? 0 : 1;
  const vsMonth = (v, ref, tol, great) => (ref != null && v < ref - 2 * tol ? 3 : ref != null && v < ref - tol ? 2
    : v >= great || (ref != null && v >= ref + tol) ? 0 : 1);
  const slL = sl?.score == null ? null : sl.score < 60 ? 4 : sl.score < 70 ? 3 : vsMonth(sl.score, slM.mo, 5, 85);
  const bbL = bb?.high == null ? null : bb.high < 50 ? 4 : bb.high < 65 ? 3 : vsMonth(bb.high, bbM.mo, 8, 85);
  // Semana floja: como mínimo ámbar, aunque hoy en concreto esté bien.
  const lv = { hrv: hrvL, rhr: rhrL, sleep: slL, bb: bbL };
  const out = {};
  for (const k of Object.keys(lv)) {
    const l = lv[k] == null ? null : week[k] ? Math.max(lv[k], 2) : lv[k];
    out[k] = l == null ? 'slate' : T[l];
  }
  return { ...out, week };
}

/**
 * Sesión sugerida para hoy cuando no hay plan. La PAUTA (calentar / rodar /
 * soltar) es criterio de entrenamiento; los NÚMEROS salen del atleta: su Z2
 * calibrada, su ritmo fácil real de las últimas 4 semanas y su distancia
 * habitual de rodaje.
 */
export function buildTodayWorkout({ runs, bounds, readiness, currentTSB, phase, nowMs }) {
  const day = DAY_NAMES[new Date(nowMs).getDay()];
  const z1 = bounds?.[0] ?? null;
  const z2 = bounds?.[1] ?? null;

  // Rodajes fáciles reales: últimas 4 semanas con la FC media dentro de Z1-Z2.
  const cutoff = nowMs - 28 * 86400000;
  const easy = runs.filter(r => {
    const ts = new Date(r.start_date).getTime();
    if (!(ts >= cutoff && ts <= nowMs) || !(r.average_speed > 0)) return false;
    if (!bounds || !r.average_heartrate) return true;   // sin FC: cuenta igual
    return classifyHR(r.average_heartrate, bounds) <= 1;
  });
  const sample = easy.length ? easy : runs.slice(0, 10).filter(r => r.average_speed > 0);

  const easySecPerKm = median(sample.map(r => 1000 / r.average_speed));
  const easyKm = median(sample.map(r => (r.distance || 0) / 1000));
  const easyCadence = median(sample.map(r => spm(r.average_cadence)).filter(v => v != null));
  const easyHr = median(sample.map(r => r.average_heartrate).filter(Boolean));

  // Día de descarga cuando la readiness o la forma lo piden. La forma, con la
  // escala única de TSB (formZone): "sobrecargado" es lo que pide descargar.
  const recovery = (readiness?.score != null && readiness.score < 50)
    || formZone(currentTSB) === 'overloaded';

  const paceShift = recovery ? 35 : 0;               // +35 s/km en regenerativo
  const kmScale = recovery ? 0.55 : 1;
  const targetSec = easySecPerKm != null ? easySecPerKm + paceShift : null;
  const targetKm = easyKm != null ? easyKm * kmScale : null;

  const paceRange = targetSec != null
    ? `${formatPaceFromSecPerKm(targetSec - 10, DASH)} – ${formatPaceFromSecPerKm(targetSec + 10, DASH)}`
    : DASH;
  const distRange = targetKm != null
    ? `${(targetKm * 0.9).toFixed(0)} – ${(targetKm * 1.1).toFixed(0)} km`
    : DASH;
  const hrRange = recovery
    ? (z1 ? `< ${z1.hi} ppm` : DASH)
    : (z2 ? `${z2.lo} – ${z2.hi} ppm` : DASH);

  // Duración a partir de los propios números, no de un total fijo.
  const mainMin = targetSec != null && targetKm != null ? Math.round((targetSec * targetKm) / 60) : null;
  const warmMin = recovery ? 5 : 10;
  const coolMin = recovery ? 5 : 10;
  const totalMin = mainMin != null ? mainMin + warmMin + coolMin : null;

  const mainParts = [
    mainMin != null ? `${mainMin} min` : null,
    targetSec != null ? `${formatPaceFromSecPerKm(targetSec, DASH)}/km` : null,
    easyCadence != null ? `Cadencia ${Math.round(easyCadence)} spm` : null,
    easyHr != null ? `FC ${Math.round(easyHr)} ppm` : null,
  ].filter(Boolean);

  const cadenceHint = easyCadence != null
    ? `Mantén la cadencia en torno a ${Math.round(easyCadence)} spm sin acelerar el pulso.`
    : 'Mantén la cadencia estable sin acelerar el pulso.';
  const hrHint = z2
    ? ` Si el calor o el viento te suben de ${z2.hi} ppm, cede ritmo antes que forzar.`
    : '';

  return {
    day,
    recovery,
    cycleLabel: phase ? `Forma: ${phase.label}` : 'Forma sin determinar',
    zonesLabel: recovery ? 'Zona 1' : 'Zonas 1 y 2',
    targetDistance: distRange,
    targetPace: paceRange,
    targetHr: hrRange,
    sampleSize: sample.length,
    structure: {
      warmMin,
      coolMin,
      mainMin,
      totalMin,
      warmup: `${warmMin}'`,
      main: mainParts.length ? mainParts.join(' • ') : DASH,
      cool: `${coolMin}'`,
    },
    tacticalQuote: recovery
      ? `Descarga activa: la readiness${readiness?.score != null ? ` (${readiness.score}/100)` : ''} y el TSB${currentTSB != null ? ` (${currentTSB})` : ''} desaconsejan forzar hoy. Pulso de recuperación estricto.`
      : `${cadenceHint}${hrHint} Hoy se construye base aeróbica, no velocidad.`,
  };
}

/** Lo que pinta la tarjeta "Hoy toca" sin plan: sesión del Coach IA o propuesta automática. */
export function suggestedFrom({ coachSession, todayWorkout, planExpired, nowMs }) {
  if (coachSession) {
    const c = coachSession;
    const ageH = Math.max(0, Math.round((nowMs - c.generatedAt) / 3600000));
    return {
      source: 'coach',
      note: `Recomendada por el Coach IA (${ageH < 1 ? 'hace menos de 1 h' : `hace ${ageH} h`}).`,
      badge: c.zone ? `${c.type ? `${c.type}, ` : ''}Z${c.zone}` : (c.type ?? 'Coach IA'),
      distance: c.distance || DASH,
      pace: c.pace || DASH,
      hr: c.hr ? `${c.hr} ppm` : DASH,
      totalMin: c.totalMin || null,
      segments: c.blocks.map((b) => {
        const reps = Number(b.reps) || 1;
        return {
          label: String(b.phase || ''),
          detail: [
            reps > 1 ? `${reps} × ${b.duration_min}′` : `${b.duration_min}′`,
            b.pace,
            b.hr ? `${b.hr} ppm` : null,
            reps > 1 && b.recovery ? `rec. ${b.recovery}` : null,
          ].filter(Boolean).join(' • '),
          min: b.totalMin,
          z: Number(b.intensity) || 1,
        };
      }).filter((sg) => sg.min > 0),
      calibration: 'Prescripción del Coach IA',
      emptyMsg: 'El coach no detalló bloques: mira su plan más abajo',
      quote: c.blocks.map((b) => b.description).filter(Boolean).join(' '),
      conflict: todayWorkout.recovery && c.hard,
    };
  }
  const st = todayWorkout.structure;
  return {
    source: 'auto',
    note: `Sin entreno planificado hoy${planExpired ? ' (tu plan del Entrenador IA ya caducó)' : ''}: propuesta automática según tu estado.`,
    badge: todayWorkout.zonesLabel,
    distance: todayWorkout.targetDistance,
    pace: todayWorkout.targetPace,
    hr: todayWorkout.targetHr,
    totalMin: st.totalMin,
    segments: st.totalMin != null ? [
      { label: 'Calentamiento', detail: st.warmup, min: st.warmMin, z: 1 },
      { label: todayWorkout.recovery ? 'Trote regenerativo' : 'Rodaje base', detail: st.main, min: st.mainMin, z: todayWorkout.recovery ? 1 : 2 },
      { label: 'Vuelta a la calma', detail: st.cool, min: st.coolMin, z: 1 },
    ] : [],
    calibration: todayWorkout.sampleSize > 0 ? `Calibrado con ${todayWorkout.sampleSize} rodajes` : 'Sin rodajes de referencia',
    emptyMsg: 'Sin rodajes recientes para calibrar la sesión',
    quote: todayWorkout.tacticalQuote,
    conflict: false,
  };
}

/** Las 5 últimas carreras, resumidas para la semilla del chat. */
export function recentRunsFrom(runs, bounds, lang) {
  return runs.slice(0, 5).map(r => {
    const hr = r.average_heartrate ? Math.round(r.average_heartrate) : null;
    const cad = spm(r.average_cadence);
    const zoneIdx = hr != null && bounds ? classifyHR(hr, bounds) : -1;

    // Tipo de sesión a partir de la distancia y la zona REAL, no de umbrales sueltos.
    let typeCode = 'RUN';
    if (r.name && /series|interval|tempo|fartlek/i.test(r.name)) typeCode = 'INT';
    else if (zoneIdx >= 3) typeCode = 'INT';
    else if ((r.distance || 0) > 20000) typeCode = 'LSD';
    else if (zoneIdx === 0 && (r.distance || 0) < 9000) typeCode = 'REC';

    const d = new Date(r.start_date);
    const dateLabel = d.toLocaleDateString(lang, { day: 'numeric', month: 'short' }) + ', ' +
      String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');

    return {
      id: r.id,
      name: r.name,
      dateLabel,
      distKm: ((r.distance || 0) / 1000).toFixed(2),
      pace: formatPaceFromSpeed(r.average_speed, DASH),
      hr,
      hrZone: zoneIdx >= 0 ? `Z${zoneIdx + 1}` : null,
      zoneIdx,
      cadence: cad ? Math.round(cad) : null,
      tss: r.suffer_score ?? null,
      typeCode,
    };
  });
}

/** La última carrera, con sus parciales por km si están enriquecidos. */
export function lastRunFrom(r, bounds) {
  if (!r) return null;
  const hr = r.average_heartrate ? Math.round(r.average_heartrate) : null;
  const cad = spm(r.average_cadence);
  const splits = (r.splits_metric || [])
    .filter(sp => sp.distance > 500 && sp.average_speed > 0)
    .map(sp => ({
      speed: sp.average_speed,
      hr: sp.average_heartrate ? Math.round(sp.average_heartrate) : null,
      zoneIdx: sp.average_heartrate && bounds ? classifyHR(sp.average_heartrate, bounds) : -1,
    }));
  return {
    id: r.id,
    name: r.name,
    date: new Date(r.start_date),
    distKm: (r.distance || 0) / 1000,
    movingTime: r.moving_time ?? null,
    pace: formatPaceFromSpeed(r.average_speed, DASH),
    hr,
    zoneIdx: hr != null && bounds ? classifyHR(hr, bounds) : -1,
    cadence: cad ? Math.round(cad) : null,
    elev: r.total_elevation_gain != null ? Math.round(r.total_elevation_gain) : null,
    // Eficiencia de la sesión entera (m/latido): misma fórmula que `sessionEfficiency.whole`.
    ef: efficiencyMPerBeat(r.average_speed, r.average_heartrate),
    polyline: r.map?.summary_polyline ?? null,
    splits,
  };
}

/**
 * Km REALES por semana NATURAL (lunes a domingo, 8 últimas; la última es la
 * semana en curso, la misma que la tira L–D) y CTL diario de las 6 últimas semanas.
 */
export function briefingFrom(stats, nowMs) {
  if (!stats) return null;
  const { chartDataFull } = stats;
  const thisMonday = weekStartKey(new Date(nowMs));
  const byWeek = new Map();
  chartDataFull.forEach(d => {
    const wk = weekStartKey(new Date(Number(d.date.slice(0, 4)), Number(d.date.slice(5, 7)) - 1, Number(d.date.slice(8, 10))));
    const km = (d.activities ?? []).filter(isRun).reduce((a, act) => a + (act.distance ?? 0), 0) / 1000;
    byWeek.set(wk, (byWeek.get(wk) ?? 0) + km);
  });
  const volWeeks = Array.from({ length: 8 }, (_, k) => {
    const m = new Date(Number(thisMonday.slice(0, 4)), Number(thisMonday.slice(5, 7)) - 1, Number(thisMonday.slice(8, 10)) - (7 - k) * 7);
    const key = weekStartKey(m);
    return { key, v: Math.round(byWeek.get(key) ?? 0), current: k === 7 };
  });
  const ctlTrend = chartDataFull.slice(-42).map(d => d.ctl);
  return { volWeeks, ctlTrend };
}

/** Semana en curso: km por día, de lunes a domingo. */
export function weekStripFrom(runs, nowMs) {
  const now = new Date(nowMs);
  const monday = mondayOf(nowMs);
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
    return { key: i, km: 0, runs: 0, isToday: d.toDateString() === now.toDateString(), future: d > now };
  });
  runs.forEach(r => {
    if (!r.start_date) return;
    const d = new Date(r.start_date);
    // Round, no floor: un cambio de hora deja días de 23 o 25 h.
    const idx = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - monday) / 86400000);
    if (idx < 0 || idx > 6) return;
    days[idx].km += (r.distance || 0) / 1000;
    days[idx].runs += 1;
  });
  const totalKm = days.reduce((s, d) => s + d.km, 0);
  return {
    days,
    totalKm,
    maxKm: Math.max(...days.map(d => d.km), 1),
    activeDays: days.filter(d => d.runs > 0).length,
  };
}

/**
 * Próximas 3 carreras (hoy o futuras), de la más cercana a la más lejana. La
 * principal no puede quedarse fuera: si cae más lejos, ocupa el tercer hueco.
 */
export function upcomingRacesFrom(allRaces, targetRace) {
  const byDate = (a, b) => (a.date || '').localeCompare(b.date || '');
  const future = (allRaces ?? [])
    .filter(r => { const d = daysUntil(r.date); return d != null && d >= 0; })
    .sort(byDate);
  const next = future.slice(0, 3);
  if (targetRace && !next.some(r => r.id === targetRace.id) && future.some(r => r.id === targetRace.id)) {
    return [...future.slice(0, 2), targetRace].sort(byDate);
  }
  return next;
}
