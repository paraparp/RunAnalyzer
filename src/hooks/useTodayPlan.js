import { useEffect, useMemo, useState } from 'react';
import cloudStorage from '../lib/cloudStorage';
import { recoveryVersion, readChoice, writeChoice } from '../lib/adaptivePlan';
import { runsByDay } from '../lib/planActuals';
import { getTrainingPlans, saveWorkout, TRAINING_PLANS_EVENT } from '../lib/trainingPlans';
import { DIARY_EVENT, readDiary } from '../lib/wellnessDiary';
import { adjustmentReasons, applyMove, applySkip, proposeAdjustment } from '../lib/sessionAdjust';
import { plannedFromSession, reviewSession, weekAdvice, weekEffect } from '../lib/sessionReview';
import { pushPlanDays } from '../services/garminWorkouts';

function useStored(read, event) {
  const [value, setValue] = useState(read);
  useEffect(() => {
    const reload = () => setValue(read());
    window.addEventListener(event, reload);
    return () => window.removeEventListener(event, reload);
  }, [read, event]);
  return value;
}
const readDiaryEntries = () => readDiary(cloudStorage);

/**
 * La sesión planificada de hoy, viva: versión adaptada, propuesta de reajuste
 * (lib/sessionAdjust) y revisión en cuanto se ha corrido (lib/sessionReview).
 *
 * La elección del día se guarda en `ai_plan_today_choice` (lib/adaptivePlan):
 * 'adapted' (regenerativa), 'original' (propuesta descartada), 'moved' o 'rest'.
 * Mientras no hay elección, la propuesta se enseña y no se toca nada.
 */
export default function useTodayPlan({ session, todayWorkout, readiness, forecast, runs, bounds, todayISO }) {
  const [choice, setChoice] = useState(() => readChoice(cloudStorage, todayISO));
  const [sendState, setSendState] = useState(null);
  const [notice, setNotice] = useState(null);
  const plans = useStored(getTrainingPlans, TRAINING_PLANS_EVENT);
  const diary = useStored(readDiaryEntries, DIARY_EVENT);

  const byDay = useMemo(() => runsByDay(runs), [runs]);
  const todayRuns = byDay.get(todayISO) ?? [];
  const ranToday = todayRuns.length > 0;

  // Versión regenerativa de la sesión de hoy (mismo shape que un día del plan).
  const adapted = useMemo(() => {
    if (!session || session.source === 'auto' || session.rest || session.isRace) return null;
    const base = session.planDay
      ? { day: todayWorkout.day, ...session.planDay }
      : { day: todayWorkout.day, type: session.title };
    return recoveryVersion(base, todayWorkout);
  }, [session, todayWorkout]);
  const showingAdapted = !!adapted && choice === 'adapted';

  const workouts = useMemo(
    () => plans.flatMap((p) => (p.workouts || []).map((w) => ({ ...w, planId: p.id }))),
    [plans],
  );
  const reasons = useMemo(
    () => adjustmentReasons({ advisesRest: todayWorkout.recovery, readiness, forecast, diaryEntries: diary, todayISO }),
    [todayWorkout.recovery, readiness, forecast, diary, todayISO],
  );
  const proposal = useMemo(() => (choice != null ? null : proposeAdjustment({
    session, reasons, workouts, todayISO, forecastDays: forecast?.days, ranToday,
  })), [choice, session, reasons, workouts, todayISO, forecast, ranToday]);

  const decide = (next, adaptedSession = null) => {
    writeChoice(cloudStorage, todayISO, next, adaptedSession);
    setChoice(next);
  };

  const accept = (option) => {
    if (option.action === 'shorten') {
      decide('adapted', adapted);
      setNotice(null);
    } else if (option.action === 'move' && session.workout) {
      const { onWatch } = applyMove(saveWorkout, session.workout, option, todayISO);
      decide('moved');
      setNotice({ action: 'move', date: option.date, swapped: !!option.swapWith, onWatch });
    } else if (option.action === 'rest' && session.workout) {
      applySkip(saveWorkout, session.workout);
      decide('rest');
      setNotice({ action: 'rest' });
    }
  };
  const dismiss = () => decide('original');
  const toggleAdapted = () => decide(showingAdapted ? 'original' : 'adapted', adapted);

  const sendAdapted = async () => {
    setSendState('sending');
    try {
      const { results } = await pushPlanDays([adapted]);
      setSendState(results?.[0]?.ok ? 'sent' : `error:${results?.[0]?.error || 'No se pudo enviar.'}`);
    } catch (e) {
      setSendState(`error:${e.message}`);
    }
  };

  // Revisión: lo pedido (la adaptada si se aceptó) frente a lo corrido hoy.
  const review = useMemo(() => {
    const planned = plannedFromSession(session, showingAdapted ? adapted : null);
    return reviewSession({ planned, runs: todayRuns, bounds });
  // todayRuns sale de byDay: es la dependencia estable.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, showingAdapted, adapted, byDay, todayISO, bounds]);
  const effect = useMemo(() => {
    const plan = session?.workout?.planId ? plans.find((p) => p.id === session.workout.planId) : null;
    return plan ? weekEffect(plan, byDay, todayISO) : null;
  }, [session, plans, byDay, todayISO]);
  const advice = weekAdvice(review, effect);

  return {
    adapted, showingAdapted, toggleAdapted, sendAdapted, sendState,
    proposal, accept, dismiss, notice,
    review, effect, advice,
  };
}
