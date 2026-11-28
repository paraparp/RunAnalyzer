import { useMemo } from 'react';
import useGarminWearableData from './useGarminWearableData';
import { computeGarminStats } from '../lib/statusStats';
import { computeReadiness, pickSleep, garminSignals } from '../lib/athleteContext';
import { readinessHistoryFrom, signalTones } from '../lib/todayDerive';
import { toISODate } from '../lib/planSchedule';
import { sparkPath } from '../components/today/todayTheme';

/**
 * Estado de hoy para la portada: señales del wearable (solo lecturas de hoy,
 * ayer o anteayer; medias 7/28 d), readiness determinista (mismo cálculo que el
 * coach IA), su histórico de 7 días y el tono de cada señal.
 */
export default function useTodayReadiness({ pmc, nowMs }) {
  const { garmin, sleep } = useGarminWearableData();
  const todayISO = toISODate(new Date(nowMs));
  const tsb = pmc?.current?.tsb != null ? Math.round(pmc.current.tsb) : null;
  const acwr = pmc?.current?.acwr != null ? +pmc.current.acwr.toFixed(2) : null;

  const garminStats = useMemo(() => (garmin?.length ? computeGarminStats(garmin, { now: nowMs }) : null), [garmin, nowMs]);

  const wearables = useMemo(() => {
    const sig = garminSignals(garmin, nowMs);
    const lastSleep = pickSleep(garmin, sleep, nowMs);
    return {
      ...sig,
      sleep: lastSleep,
      rhrDate: sig.rhr?.date ?? null,
      // Sparklines de datos reales, no curvas decorativas.
      hrvSpark: sparkPath((garminStats?.recSparkData || []).map(d => d.v)),
      sleepSpark: sparkPath(lastSleep?.series ?? []),
    };
  }, [garmin, sleep, garminStats, nowMs]);

  // Desviación de la VFC frente a su propia baseline de 60 días.
  const hrvDeltaPct = garminStats?.hrvDeviation ?? null;

  const readiness = useMemo(
    () => computeReadiness({
      hrv: wearables.hrv,
      rhr: wearables.rhr,
      bb: wearables.bb,
      sleep: wearables.sleep,
      resp: wearables.resp,
      pmc: tsb != null ? { tsb, acwr } : null,
    }),
    [wearables, tsb, acwr],
  );

  const history = useMemo(
    () => readinessHistoryFrom({ garmin, pmcSeries: pmc?.series, nowMs, today: readiness }),
    [garmin, pmc, nowMs, readiness],
  );

  // FC reposo de hoy (o del último día reciente); sin dato diario, la media 7 d.
  const rhrNow = wearables.rhr ? (wearables.rhr.latest ?? wearables.rhr.r7) : null;
  const tones = useMemo(
    () => signalTones({ wearables, garmin, hrvDeltaPct, rhrNow, nowMs, todayISO }),
    [wearables, garmin, hrvDeltaPct, rhrNow, nowMs, todayISO],
  );

  return { garminStats, wearables, hrvDeltaPct, readiness, history, rhrNow, tones };
}
