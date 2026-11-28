// Semilla de "Ampliar en el chat" desde cualquier bloque de la portada. Se deja
// en `runqa_seed` con el contexto de la sección y la pregunta ya formulada;
// RunQA la consume al abrirse y la lanza sola. Mismo contrato que AIInsights.
import { fmt1 } from './statusStats.js';

const DASH = '—';

export const COACH_ASKS = {
  readiness: 'Amplía el diagnóstico de mi estado actual: explica en detalle qué indican mis métricas (readiness, TSB, ACWR, VFC, FC de reposo, sueño), qué riesgos ves y qué debería vigilar los próximos días. Quiero un análisis largo y razonado, con secciones.',
  workout: 'Amplía la sesión que me recomiendas para hoy: desglosa calentamiento, bloque principal con ritmos y FC objetivo, vuelta a la calma, y explica por qué esta sesión y no otra dado mi estado actual. Quiero el detalle completo de ejecución.',
  zones: 'Amplía el análisis de mi reparto por zonas de los últimos 28 días y de mi carga: ¿estoy cumpliendo la polarización 80/20?, ¿qué me sobra y qué me falta?, y cómo debería corregirlo en las próximas semanas. Quiero un análisis largo apoyado en cifras concretas.',
  briefing: 'Amplía el briefing de mi estado: interpreta mi fitness (CTL), forma (TSB), volumen semanal y mejor ritmo reciente frente a mi propio histórico, y dime en qué punto de la temporada estoy. Quiero un análisis largo y razonado.',
};

/**
 * `blocks` es lo que RunQA exige para consumir la semilla: si hay análisis del
 * coach, ese; si no, las cifras REALES que está viendo el atleta en pantalla.
 */
export function buildCoachSeed(focus, { ai, readiness, load, hrvDeltaPct, wearables, zoneDistribution, todayWorkout, stats, lastRecent, hrParams, now = Date.now() }) {
  const { ctl, atl, tsb, acwr, phase } = load;
  const zoneLine = zoneDistribution.hasData
    ? `Reparto 28d: ${zoneDistribution.pct.map((p, i) => `Z${i + 1} ${p}%`).join(', ')} (fácil ${Math.round(zoneDistribution.groups.low)}%, gris ${zoneDistribution.groups.mod}%, duro ${zoneDistribution.groups.high}%).`
    : 'Sin reparto por zonas disponible.';
  return {
    ts: now,
    focus,
    ask: COACH_ASKS[focus] ?? COACH_ASKS.readiness,
    blocks: ai.cur ? { cur: ai.cur, trend: ai.trend, nextWork: ai.nextWork, lastWork: ai.lastWork } : {
      cur: [
        readiness ? `Readiness ${readiness.score}/100 — ${readiness.label}.` : 'Sin readiness calculada.',
        tsb != null ? `CTL ${ctl}, ATL ${atl}, TSB ${tsb}, ACWR ${acwr ?? DASH}. Fase: ${phase?.label ?? DASH}.` : 'Sin PMC.',
        hrvDeltaPct != null ? `VFC 7d ${hrvDeltaPct >= 0 ? '+' : ''}${hrvDeltaPct}% vs baseline 60d.` : null,
        wearables.sleep?.score != null ? `Sueño ${wearables.sleep.score}/100.` : null,
        wearables.bb?.high != null ? `Body Battery ${wearables.bb.high}/100.` : null,
        zoneLine,
      ].filter(Boolean).join('\n'),
      nextWork: `Sesión propuesta: ${todayWorkout.targetDistance} a ${todayWorkout.targetPace} con FC ${todayWorkout.targetHr}. Estructura: ${todayWorkout.structure.warmup} + ${todayWorkout.structure.main} + ${todayWorkout.structure.cool}.`,
      trend: stats
        ? `Volumen última semana ${stats.last7daysKm.toFixed(1)} km (media del año ${stats.avgWeekKmYear.toFixed(1)}, pico ${stats.peakWeekKm.toFixed(1)}). CTL ${fmt1(stats.currentCTL)} sobre un pico histórico de ${fmt1(stats.peakCTL)}.`
        : null,
      lastWork: lastRecent
        ? `Última sesión: «${lastRecent.name}», ${lastRecent.distKm} km a ${lastRecent.pace}/km${lastRecent.hr ? `, FC ${lastRecent.hr} ppm (${lastRecent.hrZone})` : ''}.`
        : null,
    },
    sci: {
      readiness: readiness?.score ?? null,
      readinessLabel: readiness?.label ?? null,
      ctl, atl, tsb, acwr,
      fcmax: hrParams?.hrmax ?? null, fcRest: hrParams?.hrrest ?? null, lthr: hrParams?.lthr ?? null,
    },
  };
}
