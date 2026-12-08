import { lazy, Suspense, useMemo, useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import cloudStorage from '../lib/cloudStorage';
import { ArrowPathIcon } from '@heroicons/react/24/outline';
import { OVERRIDES_EVENT } from '../lib/hrOverrides';
import useCalibratedPMC from '../hooks/useCalibratedPMC';
import useTodaySession from '../hooks/useTodaySession';
import useTodayReadiness from '../hooks/useTodayReadiness';
import useTodayPlan from '../hooks/useTodayPlan';
import useForecast from '../hooks/useForecast';
import useAIInsights from '../hooks/useAIInsights';
import { computeStats, loadPhase } from '../lib/statusStats';
import { coachSessionFrom } from '../lib/todaySession';
import { toISODate } from '../lib/planSchedule';
import { getPrimaryTargetRace, getTargetRaces, TARGET_RACES_EVENT } from '../lib/targetRaces';
import { karvonenBounds } from '../lib/hrZones';
import {
  zoneWindow, zoneWeekWindow, buildTodayWorkout, suggestedFrom, recentRunsFrom, lastRunFrom,
  briefingFrom, weekStripFrom, upcomingRacesFrom,
} from '../lib/todayDerive';
import { buildCoachSeed } from '../lib/todayCoachSeed';
import { CoachSettings } from './CoachAI';
import TodayPlannedSession from './TodayPlannedSession';
import { DetailLink } from './TodayVisuals';
import RaceStrip from './today/RaceStrip';
import ReadinessHero from './today/ReadinessHero';
import LoadPanel from './today/LoadPanel';
import SuggestedSession from './today/SuggestedSession';
import LastRunPanel from './today/LastRunPanel';
import CoachReading from './today/CoachReading';
import SessionReviewCard from './today/SessionReviewCard';
import AdjustProposal, { AdjustNotice } from './today/AdjustProposal';
import PushInvite from './today/PushInvite';
import YearOverYearPanel from './today/YearOverYearPanel';
import { raceWeekPhase } from '../lib/raceWeek';
import { yearOverYear } from '../lib/yearOverYear';
import TodayProperties from './today/TodayProperties';

// ─────────────────────────────────────────────────────────────────────────────
// Hoy. La portada contesta "¿cómo voy y qué hago?" de un vistazo, de lo
// inmediato a lo acumulado: estado ahora (readiness, señales y objetivo), carga
// (forma, fitness y riesgo en medidores), la sesión de hoy (con su revisión en
// cuanto se corre y la propuesta de reajuste si el estado, el calor o una
// molestia lo piden), la lectura del coach y la última carrera. Cada bloque
// resume y lleva con un botón a la vista donde vive su detalle.
//
// Este componente solo orquesta: los cálculos viven en `lib/todayDerive`,
// `lib/sessionReview` y `lib/sessionAdjust`, el estado en los hooks
// `useTodayReadiness` y `useTodayPlan`, y cada bloque en `components/today/`.
// Cuando un dato no está, se pinta `—`: un número de relleno en la portada es
// peor que un hueco, porque el atleta no puede distinguirlo de una medida real.
// ─────────────────────────────────────────────────────────────────────────────

const RUNNING_TYPES = ['Run', 'TrailRun', 'VirtualRun'];
// Solo se ve 7 días al año y arrastra el predictor y la estrategia: bajo demanda.
const RaceWeekCard = lazy(() => import('./today/RaceWeekCard'));

function useTargetRaces() {
  const [targetRace, setTargetRace] = useState(getPrimaryTargetRace);
  const [allRaces, setAllRaces] = useState(getTargetRaces);
  useEffect(() => {
    const reload = () => { setTargetRace(getPrimaryTargetRace()); setAllRaces(getTargetRaces()); };
    window.addEventListener(TARGET_RACES_EVENT, reload);
    return () => window.removeEventListener(TARGET_RACES_EVENT, reload);
  }, []);
  return { targetRace, allRaces };
}

export default function TodayView({ activities, runningActivities, hrParams, onNavigate, onOpenChat, onSync, isSyncing }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language || 'es';

  const runs = useMemo(
    () => runningActivities ?? activities.filter(a => RUNNING_TYPES.includes(a.sport_type || a.type)),
    [activities, runningActivities],
  );
  const { targetRace, allRaces } = useTargetRaces();

  // ── Motor fisiológico ─────────────────────────────────────────────────────
  const { pmc } = useCalibratedPMC(activities);
  const { forecast, source: forecastSource } = useForecast(runs);
  // "Ahora" fijo por montaje: las ventanas de 7/28/60 días son el corazón de
  // todo esto y no pueden moverse entre repintados. Solo lo mueve "Recalcular".
  const [nowMs, setNowMs] = useState(() => Date.now());
  const todayISO = toISODate(new Date(nowMs));

  // ── Recalcular: baja datos nuevos (el MISMO `runSync(true)` de la barra
  // superior), relee cachés y corre el reloj para invalidar las ventanas
  // móviles. Después pide un análisis nuevo al coach, con los datos nuevos.
  const [recalcAt, setRecalcAt] = useState(null);
  const [recalcBusy, setRecalcBusy] = useState(false);
  const busy = recalcBusy || isSyncing;
  const ai = useAIInsights(activities);
  const [aiForcePending, setAiForcePending] = useState(false);
  const aiRun = ai.run;
  useEffect(() => {
    if (!aiForcePending || recalcBusy) return;
    setAiForcePending(false);
    aiRun(true);
  }, [aiForcePending, recalcBusy, aiRun]);

  const recalcLabel = busy ? 'Recalculando…' : ai.loading ? 'Analizando…' : 'Recalcular';
  const recalculate = async () => {
    if (busy) return;
    setRecalcBusy(true);
    try {
      if (onSync) await onSync();
    } finally {
      window.dispatchEvent(new Event('garmin_sync_complete'));
      window.dispatchEvent(new Event(OVERRIDES_EVENT));
      setNowMs(Date.now());
      setRecalcAt(Date.now());
      setAiForcePending(true);
      setRecalcBusy(false);
    }
  };

  // ── Carga y forma actuales — sin valores de relleno ───────────────────────
  const stats = useMemo(
    () => (activities?.length && pmc?.series && pmc?.current ? computeStats(activities, pmc, { now: nowMs }) : null),
    [activities, pmc, nowMs],
  );
  const load = useMemo(() => {
    const c = pmc?.current;
    const tsb = c?.tsb != null ? Math.round(c.tsb) : null;
    return {
      ctl: c?.ctl != null ? Math.round(c.ctl) : null,
      atl: c?.atl != null ? Math.round(c.atl) : null,
      tsb,
      acwr: c?.acwr != null ? +c.acwr.toFixed(2) : null,
      ramp: c?.ramp ?? 0,
      phase: tsb != null ? loadPhase(tsb) : null,
    };
  }, [pmc]);

  const state = useTodayReadiness({ pmc, nowMs });
  const { readiness } = state;

  // ── Zonas de FC efectivas (misma calibración que Zonas y el PMC) ──────────
  const bounds = useMemo(
    () => (hrParams?.hrmax && hrParams?.hrrest ? karvonenBounds({ hrmax: hrParams.hrmax, hrrest: hrParams.hrrest }) : null),
    [hrParams?.hrmax, hrParams?.hrrest],
  );
  const zones28 = useMemo(() => zoneWindow(runs, bounds, 28, nowMs), [runs, bounds, nowMs]);
  const zonesWeek = useMemo(() => zoneWeekWindow(runs, bounds, nowMs), [runs, bounds, nowMs]);

  // ── Sesión de hoy: plan > Garmin > plan IA > coach > automática ───────────
  const todayWorkout = useMemo(
    () => buildTodayWorkout({ runs, bounds, readiness, currentTSB: load.tsb, phase: load.phase, nowMs }),
    [runs, bounds, readiness, load.tsb, load.phase, nowMs],
  );
  const todaySession = useTodaySession({ advisesRest: todayWorkout.recovery, nowMs });
  const plan = useTodayPlan({ session: todaySession, todayWorkout, readiness, forecast, runs, bounds, todayISO });
  const coachSession = useMemo(
    () => coachSessionFrom({ nextWork: ai.nextWork, meta: ai.meta, timestamp: ai.cacheTs }, nowMs),
    [ai.nextWork, ai.meta, ai.cacheTs, nowMs],
  );
  const suggested = useMemo(
    () => suggestedFrom({ coachSession, todayWorkout, planExpired: todaySession.planExpired, nowMs }),
    [coachSession, todayWorkout, todaySession.planExpired, nowMs],
  );

  // ── Historial, briefing y semana ──────────────────────────────────────────
  const lastActivity = useMemo(
    () => (activities ?? []).reduce((best, a) => (!best || new Date(a.start_date) > new Date(best.start_date) ? a : best), null),
    [activities],
  );
  const recentRuns = useMemo(() => recentRunsFrom(runs, bounds, lang), [runs, bounds, lang]);
  const lastRun = useMemo(() => lastRunFrom(runs[0], bounds, runs), [runs, bounds]);
  const briefing = useMemo(() => briefingFrom(stats, nowMs), [stats, nowMs]);
  const weekStrip = useMemo(() => weekStripFrom(runs, nowMs), [runs, nowMs]);
  const upcomingRaces = useMemo(() => upcomingRacesFrom(allRaces, targetRace), [allRaces, targetRace]);
  // Modo carrera: los 7 días previos a la carrera principal.
  const raceWeek = useMemo(() => raceWeekPhase(targetRace, new Date(nowMs)), [targetRace, nowMs]);
  const yoy = useMemo(() => yearOverYear(runs, pmc?.series, { now: nowMs, bounds }), [runs, pmc, nowMs, bounds]);
  const activeAiModel = useMemo(() => cloudStorage.getItem('ai_model') || null, []);

  // ── "Ampliar en el chat" desde cualquier bloque ───────────────────────────
  const askCoach = onOpenChat ? (focus) => {
    try {
      const seed = buildCoachSeed(focus, {
        ai, readiness, load, hrvDeltaPct: state.hrvDeltaPct, wearables: state.wearables,
        zoneDistribution: zones28, todayWorkout, stats, lastRecent: recentRuns[0], hrParams,
      });
      cloudStorage.setItem('runqa_seed', JSON.stringify(seed));
    } catch { /* cuota o serialización: el chat se abre igual, sin semilla */ }
    onOpenChat();
  } : null;

  const planLink = todaySession.source === 'training_plan'
    ? <DetailLink onClick={() => onNavigate('trainingplans')}>Ver plan</DetailLink>
    : <DetailLink onClick={() => onNavigate('planner')}>Planificador</DetailLink>;

  return (
    <div className="space-y-5">

      {/* ── Cabecera de página: título, fecha y acciones, como en Linear ──── */}
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3 pb-4 border-b border-[#eef0f2] dark:border-[#1f2023]">
        <div className="min-w-0 mr-auto">
          <h1 className="text-[22px] font-semibold tracking-[-0.025em] leading-tight text-[#1b1c1f] dark:text-[#f7f8f8]">{t('nav.categories.today', 'Hoy')}</h1>
          <p className="mt-0.5 text-[13px] text-[#8a8f98] first-letter:uppercase">
            {new Date(nowMs).toLocaleDateString(lang, { weekday: 'long', day: 'numeric', month: 'long' })}
            {recalcAt && !busy && (
              <> · actualizado a las {new Date(recalcAt).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })}</>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <CoachSettings ai={ai} />
          <button type="button" onClick={() => onNavigate('calibration')} className="btn">
            Calibrar FC
          </button>
          <button
            type="button"
            onClick={recalculate}
            disabled={busy || ai.loading}
            title="Sincronizar Strava y Garmin, recalcular las métricas y pedir un análisis nuevo al coach"
            className="btn-primary"
          >
          <ArrowPathIcon className={`w-3.5 h-3.5 ${busy || ai.loading ? 'animate-spin' : ''}`} />
          {/* Las tres etiquetas apiladas en la misma celda: el botón toma el ancho de la más larga y no salta. */}
          <span className="inline-grid">
            {['Recalcular', 'Recalculando…', 'Analizando…'].map((l) => (
              <span key={l} className={`[grid-area:1/1] ${l === recalcLabel ? '' : 'invisible'}`} aria-hidden={l !== recalcLabel}>{l}</span>
            ))}
          </span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 2xl:grid-cols-[minmax(0,1fr)_19rem] gap-6 items-start">
      <div className="today-stagger space-y-4 min-w-0">

      <PushInvite />

      {raceWeek
        ? <Suspense fallback={<RaceStrip races={upcomingRaces} targetRace={targetRace} onNavigate={onNavigate} />}><RaceWeekCard race={targetRace} phase={raceWeek} activities={runs} onNavigate={onNavigate} /></Suspense>
        // En pantallas anchas las carreras viven en la columna lateral: no se repiten aquí.
        : <div className="2xl:hidden"><RaceStrip races={upcomingRaces} targetRace={targetRace} onNavigate={onNavigate} /></div>}

      <ReadinessHero
        state={state}
        acwr={load.acwr}
        hasPmc={load.tsb != null}
        lang={lang}
        todayISO={todayISO}
        onNavigate={onNavigate}
        askCoach={askCoach}
        onSync={onSync ? recalculate : null}
        syncing={recalcBusy}
      />

      <LoadPanel
        series={pmc?.series}
        runs={runs}
        stats={stats}
        load={load}
        briefing={briefing}
        weekStrip={weekStrip}
        bounds={bounds}
        zones28={zones28}
        zonesWeek={zonesWeek}
        busy={busy}
        onSync={recalculate}
        onNavigate={onNavigate}
      />

      {/* ═══════════ SESIÓN DE HOY Y ÚLTIMA CARRERA ═══════════ */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 flex flex-col min-w-0">
          {todaySession.source === 'auto' ? (
            <SuggestedSession
              suggested={suggested}
              todayWorkout={todayWorkout}
              upcoming={todaySession.upcoming}
              nextWork={ai.nextWork}
              askCoach={askCoach}
              onNavigate={onNavigate}
            />
          ) : (
            <TodayPlannedSession
              session={todaySession}
              forecast={forecast}
              forecastSource={forecastSource}
              day={todayWorkout.day}
              todayISO={todayISO}
              adapted={plan.adapted}
              showingAdapted={plan.showingAdapted}
              onToggleAdapted={plan.toggleAdapted}
              onSendAdapted={plan.adapted ? plan.sendAdapted : undefined}
              sendState={plan.sendState}
              action={planLink}
              reviewSlot={plan.review && (
                <SessionReviewCard review={plan.review} effect={plan.effect} advice={plan.advice} onNavigate={onNavigate} />
              )}
              adjustSlot={(plan.proposal || plan.notice) && (
                <>
                  <AdjustProposal proposal={plan.proposal} onAccept={plan.accept} onDismiss={plan.dismiss} />
                  <AdjustNotice notice={plan.notice} />
                </>
              )}
            />
          )}
        </div>

        <LastRunPanel
          lastRun={lastRun}
          runCount={runs.length}
          lastActivity={lastActivity}
          ai={ai}
          lang={lang}
          busy={busy}
          onSync={recalculate}
          onNavigate={onNavigate}
          askCoach={askCoach}
        />
      </div>

      <YearOverYearPanel yoy={yoy} />

      <CoachReading
        ai={ai}
        readiness={readiness}
        hrvDeltaPct={state.hrvDeltaPct}
        tsb={load.tsb}
        phase={load.phase}
        askCoach={askCoach}
      />

      </div>

      {/* Columna lateral: lo que viene y lo último. Solo en pantallas anchas. */}
      <div className="hidden 2xl:block sticky top-0 max-h-[calc(100dvh-8rem)] overflow-y-auto no-scrollbar">
        <TodayProperties
          races={upcomingRaces}
          targetRace={targetRace}
          recentRuns={recentRuns}
          lastActivity={lastActivity}
          garminLastDate={state.garminStats?.lastDate ?? null}
          ai={ai}
          aiModel={activeAiModel}
          nowMs={nowMs}
          lang={lang}
          onNavigate={onNavigate}
        />
      </div>
      </div>
    </div>
  );
}
