// Modo carrera en la portada (lib/raceWeek): desde 7 días antes de la carrera
// principal, cuenta atrás, tiempo previsto a la hora de salida con su coste por
// calor, ritmo objetivo (km a km si hay recorrido), avituallamiento, qué hacer
// con los días que quedan y la lista de comprobación. El cálculo de ritmo, calor
// y geles es el de lib/raceStrategy, el mismo de la vista de estrategia.
import { useEffect, useMemo, useState } from 'react';
import cloudStorage from '../../lib/cloudStorage';
import { DISTANCE_KM } from '../../lib/raceDistances';
import { predictRaces } from '../../lib/racePrediction';
import { pacePlan, raceHeat, fuelPlan } from '../../lib/raceStrategy';
import { raceChecklist, taperAdvice, pacingSummary } from '../../lib/raceWeek';
import { homeLocation } from '../../lib/forecast';
import { fetchRaceWeather } from '../../services/raceWeather';
import { formatDuration } from '../../lib/timeFormat';
import { DetailLink } from '../TodayVisuals';

const CHECK_KEY = 'race_checklist';
const readChecks = (raceId) => {
  try { return JSON.parse(cloudStorage.getItem(CHECK_KEY) || '{}')?.[raceId] ?? []; } catch { return []; }
};
const writeChecks = (raceId, ids) => {
  let all = {};
  try { all = JSON.parse(cloudStorage.getItem(CHECK_KEY) || '{}') || {}; } catch { /* vacío */ }
  cloudStorage.setItem(CHECK_KEY, JSON.stringify({ ...all, [raceId]: ids }));
};
const readCourse = (raceId) => {
  try { return JSON.parse(cloudStorage.getItem('race_courses') || '{}')?.[raceId] ?? null; } catch { return null; }
};

const pace = (s) => (s == null ? '—' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`);
const TITLE = { day: 'Hoy compites', eve: 'Mañana compites', week: 'Semana de carrera' };

function Block({ title, children }) {
  return (
    <div className="space-y-1.5">
      <p className="text-label font-bold uppercase text-white/50">{title}</p>
      {children}
    </div>
  );
}

export default function RaceWeekCard({ race, phase, activities, onNavigate }) {
  const raceM = (DISTANCE_KM[race.distance] || 0) * 1000;
  const course = useMemo(() => readCourse(race.id), [race.id]);
  const predicted = useMemo(
    () => predictRaces(activities).items?.find((i) => Math.abs(i.distanceM - raceM) < 50)?.timeSeconds ?? null,
    [activities, raceM],
  );
  const goalSec = race.goalTimeMin != null ? Math.round(race.goalTimeMin * 60) : predicted;
  const plan = useMemo(() => (course && goalSec ? pacePlan(course, raceM, goalSec) : null), [course, raceM, goalSec]);
  const pacing = pacingSummary(plan);

  // Tiempo en la salida: punto del recorrido si lo hay; si no, tu zona habitual.
  const where = course?.points?.[0] ?? (() => { const h = homeLocation(activities); return h ? { lat: h.lat, lng: h.lon } : null; })();
  const [weather, setWeather] = useState(null);
  const wKey = where ? `${where.lat},${where.lng},${race.date},${race.startTime}` : null;
  useEffect(() => {
    if (!wKey) return undefined;
    const ctrl = new AbortController();
    fetchRaceWeather({ lat: where.lat, lng: where.lng, date: race.date, startTime: race.startTime, hours: goalSec ? goalSec / 3600 : 2, signal: ctrl.signal })
      .then(setWeather)
      .catch(() => setWeather(null));
    return () => ctrl.abort();
    // `where` cambia de identidad en cada render; `wKey` ya lo recoge.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wKey, goalSec]);
  const heat = weather ? raceHeat(weather, goalSec) : null;
  const fuel = goalSec ? fuelPlan(heat?.adjusted_goal_s ?? goalSec, heat?.wbgt_c ?? null, plan) : null;

  const items = raceChecklist({ distance: race.distance, hot: (heat?.wbgt_c ?? 0) >= 18, gels: fuel?.gels.length ?? 0 });
  const [checked, setChecked] = useState(() => readChecks(race.id));
  const toggle = (id) => {
    const next = checked.includes(id) ? checked.filter((x) => x !== id) : [...checked, id];
    setChecked(next);
    writeChecks(race.id, next);
  };

  const goalPace = goalSec && raceM ? goalSec / (raceM / 1000) : null;
  const when = new Date(`${race.date}T00:00:00`).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <section aria-label="Semana de carrera" className="dark rounded border border-orange-300/30 bg-[#07090d] bg-gradient-to-br from-orange-400/[0.14] via-white/[0.03] to-teal-400/[0.08] text-white p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex flex-col items-center justify-center w-14 h-14 rounded bg-orange-300 text-slate-950 tabular-nums">
            <span className="text-2xl font-black leading-none">{phase.daysLeft === 0 ? '¡Hoy!' : phase.daysLeft}</span>
            {phase.daysLeft > 0 && <span className="text-label font-bold uppercase">{phase.daysLeft === 1 ? 'día' : 'días'}</span>}
          </span>
          <div>
            <p className="text-label font-bold uppercase text-orange-200">{TITLE[phase.phase]}</p>
            <h2 className="text-lg font-black leading-tight">{race.name}</h2>
            <p className="text-xs text-white/60 first-letter:uppercase">{when}{race.startTime ? ` · salida ${race.startTime}` : ''}</p>
          </div>
        </div>
        <DetailLink dark onClick={() => onNavigate(`trainingplans/${race.id}`)}>Estrategia completa</DetailLink>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Block title="Objetivo y ritmo">
          {goalSec ? (
            <div className="text-sm space-y-0.5">
              <p><span className="text-xl font-black tabular-nums">{formatDuration(goalSec)}</span> <span className="text-white/60">· {pace(goalPace)}/km{race.goalTimeMin == null ? ' (predicción)' : ''}</span></p>
              {pacing ? (
                <p className="text-xs text-white/70">1.ª mitad {pace(pacing.firstHalfPace)}, 2.ª {pace(pacing.secondHalfPace)}. Km más duro: el {pacing.hardest.km} ({pace(pacing.hardest.pace_s)}{pacing.hardest.grade_pct ? `, ${pacing.hardest.grade_pct > 0 ? '+' : ''}${String(pacing.hardest.grade_pct).replace('.', ',')} %` : ''}).</p>
              ) : (
                <p className="text-xs text-white/60">Ritmo constante. Sube el GPX del recorrido en la estrategia para tenerlo km a km.</p>
              )}
            </div>
          ) : <p className="text-xs text-white/60">Pon un tiempo objetivo a la carrera para calcular el ritmo.</p>}
        </Block>

        <Block title={heat?.source === 'climate' ? 'Clima habitual ese día' : 'Tiempo en la salida'}>
          {heat ? (
            <div className="text-sm space-y-0.5">
              <p><span className="text-xl font-black tabular-nums">{String(heat.temp_c).replace('.', ',')}°</span> <span className="text-white/60">· {heat.humidity_pct} % hum. · WBGT {String(heat.wbgt_c).replace('.', ',')}</span></p>
              <p className={`text-xs ${heat.penalty_pct >= 2 ? 'text-amber-300' : 'text-white/70'}`}>
                {heat.penalty_pct >= 1
                  ? `El calor cuesta ~${String(heat.penalty_pct).replace('.', ',')} %: objetivo realista ${formatDuration(heat.adjusted_goal_s)}.`
                  : 'Sin coste por calor: condiciones buenas para tu objetivo.'}
              </p>
            </div>
          ) : <p className="text-xs text-white/60">{where ? 'Consultando la previsión…' : 'Sin ubicación para la previsión.'}</p>}
        </Block>

        <Block title="Avituallamiento">
          {fuel ? (
            <div className="text-xs text-white/75 space-y-0.5">
              <p>{fuel.carbs_g_h.hi > 0 ? `${fuel.carbs_g_h.lo}–${fuel.carbs_g_h.hi} g de hidratos/h` : 'No hace falta comer'} · {fuel.fluid_ml_h.lo}–{fuel.fluid_ml_h.hi} ml/h</p>
              {fuel.gels.length > 0 && <p>Geles: {fuel.gels.map((g) => (g.km ? `km ${g.km}` : `${g.at_min}′`)).join(', ')}</p>}
            </div>
          ) : <p className="text-xs text-white/60">Sin objetivo no hay pauta.</p>}
        </Block>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-white/10">
        <Block title={phase.phase === 'day' ? 'Hoy' : phase.phase === 'eve' ? 'Hoy, la víspera' : 'Los días que quedan'}>
          <ul className="text-xs text-white/80 space-y-1 list-disc pl-4">
            {taperAdvice(phase.daysLeft, race.distance).map((t) => <li key={t}>{t}</li>)}
          </ul>
        </Block>
        <Block title={`Lista · ${checked.filter((id) => items.some((i) => i.id === id)).length}/${items.length}`}>
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1">
            {items.map((i) => (
              <li key={i.id}>
                <label className="flex items-start gap-2 text-xs cursor-pointer">
                  <input type="checkbox" className="mt-0.5 accent-orange-300" checked={checked.includes(i.id)} onChange={() => toggle(i.id)} />
                  <span className={checked.includes(i.id) ? 'line-through text-white/40' : 'text-white/80'}>{i.label}</span>
                </label>
              </li>
            ))}
          </ul>
        </Block>
      </div>
    </section>
  );
}
