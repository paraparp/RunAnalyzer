// Columna derecha de la portada, como el panel lateral de un proyecto en Linear.
// Solo lleva lo que el cuerpo NO enseña: lo que viene (carreras y los próximos
// 7 días del plan), lo que acaba de pasar (feed de sesiones) y lo frescos que
// están los datos. Readiness, carga y forma ya tienen su bloque: aquí no se repiten.
import { useEffect, useMemo, useState } from 'react';
import { daysUntil, formatMinutes } from '../../lib/targetRaces';
import { DISTANCE_KM } from '../../lib/raceDistances';
import { formatTs } from '../../lib/aiInsights';
import { getTrainingPlans, TRAINING_PLANS_EVENT } from '../../lib/trainingPlans';
import { trainingPlanDayFor } from '../../lib/todaySession';
import { isRestWorkout } from '../../lib/planActuals';
import { workoutCategory } from '../../lib/workoutProtocol';
import { toISODate } from '../../lib/planSchedule';
import { ZONES } from '../../lib/zoneColors';
import { COLORS } from '../../lib/palette';
import { DASH } from './todayTheme';

const ROW = 'w-full min-w-0 flex items-center gap-2 h-8 -mx-1.5 px-1.5 rounded-md text-left text-[13px] transition-colors';
const ROW_HOVER = 'cursor-pointer hover:bg-[#1b1c1f]/[0.05] dark:hover:bg-white/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600/60';
const INK = 'text-[#1b1c1f] dark:text-[#f7f8f8]';
// Mismo formato que las tarjetas de la portada (coma decimal).
const fmt = (n, d = 1) => Number(n).toLocaleString('es-ES', { maximumFractionDigits: d });
const MUTED = 'text-[#8a8f98]';

const Dot = ({ color, ring = false }) => (
  <span
    aria-hidden="true"
    className={`inline-block w-2 h-2 rounded-full shrink-0 ${ring ? 'border-[1.5px] bg-transparent' : ''}`}
    style={ring ? { borderColor: color } : { background: color }}
  />
);

function Group({ title, action, children }) {
  return (
    <section className="py-3 first:pt-0 border-b border-[#eef0f2] dark:border-[#1f2023] last:border-b-0">
      <header className="flex items-center gap-2 mb-1 h-6">
        <h3 className="section-label">{title}</h3>
        {action && <span className="ml-auto">{action}</span>}
      </header>
      {children}
    </section>
  );
}

const GroupLink = ({ onClick, children }) => (
  <button type="button" onClick={onClick} className={`text-xs ${MUTED} hover:text-[#1b1c1f] dark:hover:text-[#f7f8f8] cursor-pointer`}>{children}</button>
);

// Planes de entrenamiento, al día con los cambios de la vista de Planes.
function useTrainingPlans() {
  const [plans, setPlans] = useState(getTrainingPlans);
  useEffect(() => {
    const reload = () => setPlans(getTrainingPlans());
    window.addEventListener(TRAINING_PLANS_EVENT, reload);
    return () => window.removeEventListener(TRAINING_PLANS_EVENT, reload);
  }, []);
  return plans;
}

// Estado de una sesión del plan → color del punto (hueco = aún por hacer).
function dayDot(w) {
  if (!w || isRestWorkout(w)) return { color: COLORS.inkFaint, ring: true };
  if (w.status === 'done') return { color: COLORS.good };
  if (w.status === 'skipped') return { color: COLORS.inkFaint };
  if (workoutCategory(w) === 'race') return { color: COLORS.elevated };
  return { color: COLORS.signal, ring: true };
}

function WeekAhead({ plans, nowMs, lang, onNavigate }) {
  const days = useMemo(() => Array.from({ length: 7 }, (_, n) => {
    const d = new Date(nowMs);
    d.setDate(d.getDate() + n);
    const iso = toISODate(d);
    const { workout } = trainingPlanDayFor(plans, iso);
    return { iso, d, n, workout };
  }), [plans, nowMs]);

  if (!days.some((x) => x.workout)) {
    return (
      <button type="button" onClick={() => onNavigate('trainingplans')} className={`${ROW} ${ROW_HOVER} ${MUTED}`}>
        Sin sesiones planificadas · crear plan
      </button>
    );
  }
  return (
    <ul>
      {days.map(({ iso, d, n, workout: w }) => {
        const rest = !w || isRestWorkout(w);
        const dot = dayDot(w);
        const meta = !rest ? [Number.isFinite(w.distance_km) ? `${fmt(w.distance_km)} km` : null, Number.isFinite(w.duration_min) ? `${w.duration_min}′` : null].filter(Boolean).join(' · ') : '';
        return (
          <li key={iso}>
            <button type="button" onClick={() => onNavigate('trainingplans')} className={`${ROW} ${ROW_HOVER}`}>
              <span className={`w-9 shrink-0 text-xs tabular-nums ${n === 0 ? 'font-medium text-brand-700 dark:text-brand-300' : MUTED}`}>
                {n === 0 ? 'Hoy' : d.toLocaleDateString(lang, { weekday: 'short' }).replace('.', '')}
              </span>
              <Dot {...dot} />
              <span className={`min-w-0 flex-1 truncate ${rest ? MUTED : INK} ${w?.status === 'skipped' ? 'line-through' : ''}`}>
                {rest ? 'Descanso' : (w.type || 'Sesión')}
              </span>
              {meta && <span className={`shrink-0 text-xs tabular-nums ${MUTED}`}>{meta}</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Races({ races, targetRace, lang, onNavigate }) {
  if (!races.length) {
    return (
      <button type="button" onClick={() => onNavigate('targets')} className={`${ROW} ${ROW_HOVER} ${MUTED}`}>
        Sin objetivo · fijar carrera
      </button>
    );
  }
  return (
    <ul className="space-y-0.5">
      {races.map((r) => {
        const d = daysUntil(r.date);
        const km = r.distance ? DISTANCE_KM[r.distance] ?? null : null;
        const isMain = r.id === targetRace?.id;
        return (
          <li key={r.id}>
            <button
              type="button"
              onClick={() => onNavigate(`trainingplans/${r.id}`)}
              className={`w-full min-w-0 flex items-start gap-2.5 -mx-1.5 px-1.5 py-1.5 rounded-md text-left ${ROW_HOVER}`}
            >
              <span className={`mt-0.5 w-9 h-9 shrink-0 rounded-md border flex flex-col items-center justify-center tabular-nums leading-none ${isMain ? 'border-brand-600/30 bg-brand-600/10 text-brand-700 dark:text-brand-300' : `border-[#e6e7ea] dark:border-[#23252a] ${INK}`}`}>
                <span className="text-[13px] font-semibold">{d === 0 ? 'Hoy' : d}</span>
                {d !== 0 && <span className="text-[9px] mt-0.5 opacity-70">días</span>}
              </span>
              <span className="min-w-0 flex-1">
                <span className={`block text-[13px] font-medium truncate ${INK}`}>{r.name}</span>
                <span className={`block text-xs tabular-nums truncate ${MUTED}`}>
                  {[
                    r.date ? new Date(r.date + 'T00:00:00').toLocaleDateString(lang, { day: 'numeric', month: 'short' }) : null,
                    km != null ? `${fmt(km)} km` : null,
                    r.goalTimeMin ? `meta ${formatMinutes(r.goalTimeMin)}` : null,
                  ].filter(Boolean).join(' · ')}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function RecentFeed({ runs, onNavigate }) {
  if (!runs.length) return <p className={`text-[13px] ${MUTED}`}>Aún no hay sesiones.</p>;
  return (
    <ul>
      {runs.map((r) => (
        <li key={r.id}>
          <button type="button" onClick={() => onNavigate(`activity/${r.id}`)} className={`w-full min-w-0 flex items-start gap-2.5 -mx-1.5 px-1.5 py-1.5 rounded-md text-left ${ROW_HOVER}`}>
            <span className="mt-[5px] flex"><Dot color={r.zoneIdx >= 0 ? ZONES[r.zoneIdx + 1]?.color ?? COLORS.inkFaint : COLORS.inkFaint} /></span>
            <span className="min-w-0 flex-1">
              <span className={`block text-[13px] truncate ${INK}`}>{r.name}</span>
              <span className={`block text-xs tabular-nums truncate ${MUTED}`}>
                {r.dateLabel} · {fmt(r.distKm, 2)} km · {r.pace}/km{r.hr ? ` · ${r.hr} ppm` : ''}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

// Antigüedad en palabras cortas: "hoy", "ayer", "hace 3 d".
function ago(ms, nowMs) {
  if (!ms) return null;
  const days = Math.floor((new Date(nowMs).setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / 86400000);
  return days <= 0 ? 'hoy' : days === 1 ? 'ayer' : `hace ${days} d`;
}

function Freshness({ lastActivity, garminLastDate, ai, aiModel, nowMs }) {
  const stravaMs = lastActivity ? new Date(lastActivity.start_date).getTime() : null;
  const garminMs = garminLastDate ? new Date(garminLastDate + 'T12:00:00').getTime() : null;
  const stale = (ms) => ms != null && (nowMs - ms) > 2 * 86400000;
  const rows = [
    { label: 'Última sesión', value: ago(stravaMs, nowMs), warn: stale(stravaMs) },
    { label: 'Garmin', value: ago(garminMs, nowMs), warn: stale(garminMs) },
    { label: 'Coach IA', value: ai.loading ? 'analizando…' : ai.cacheTs ? formatTs(ai.cacheTs) : null, hint: ai.usedProvider || aiModel },
  ];
  return (
    <dl>
      {rows.map(({ label, value, warn, hint }) => (
        <div key={label} className="flex items-center gap-2 h-7 text-[13px]" title={hint || undefined}>
          <dt className={`flex-1 ${MUTED}`}>{label}</dt>
          <dd className={`flex items-center gap-1.5 tabular-nums ${value ? INK : MUTED}`}>
            {value && <Dot color={warn ? COLORS.caution : COLORS.good} />}
            {value ?? DASH}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export default function TodayProperties({ races, targetRace, recentRuns, lastActivity, garminLastDate, ai, aiModel, nowMs, lang, onNavigate }) {
  const plans = useTrainingPlans();
  return (
    <aside aria-label="Lo que viene y lo último" className="text-[13px]">
      <Group title="Carreras" action={<GroupLink onClick={() => onNavigate('targets')}>Gestionar</GroupLink>}>
        <Races races={races} targetRace={targetRace} lang={lang} onNavigate={onNavigate} />
      </Group>
      <Group title="Próximos 7 días" action={<GroupLink onClick={() => onNavigate('trainingplans')}>Plan</GroupLink>}>
        <WeekAhead plans={plans} nowMs={nowMs} lang={lang} onNavigate={onNavigate} />
      </Group>
      <Group title="Actividad reciente" action={<GroupLink onClick={() => onNavigate('log')}>Ver todo</GroupLink>}>
        <RecentFeed runs={recentRuns} onNavigate={onNavigate} />
      </Group>
      <Group title="Datos">
        <Freshness lastActivity={lastActivity} garminLastDate={garminLastDate} ai={ai} aiModel={aiModel} nowMs={nowMs} />
      </Group>
    </aside>
  );
}
