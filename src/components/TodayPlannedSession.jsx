// Sesión PLANIFICADA de hoy en la portada (lib/todaySession): la del calendario de
// Garmin o el día del plan del Entrenador IA. La propuesta automática sigue
// pintándose en TodayView; esto sustituye a esa tarjeta cuando hay plan.
//
// Plan adaptativo: TodayView pasa la propuesta de reajuste (`adjustSlot`,
// lib/sessionAdjust) y, en cuanto hay carrera hoy, la revisión (`reviewSlot`,
// lib/sessionReview). Si se aceptó la regenerativa (`showingAdapted`), se pinta
// esa, con opción de volver a la original y de mandarla al reloj.
import { workoutBlocks } from '../lib/todaySession';
import { isRestWorkout } from '../lib/planActuals';
import WorkoutCard from './WorkoutCard';
import { COND_ICON, COND_LABEL } from '../lib/forecast';
import WeatherSource from './WeatherSource';

// Color por intensidad (1-5) del bloque, de suave a máximo.
const INTENSITY_CLS = {
  1: 'bg-cyan-100 text-cyan-900 dark:bg-cyan-950 dark:text-cyan-200',
  2: 'bg-sky-200 text-sky-900 dark:bg-sky-900 dark:text-sky-100',
  3: 'bg-teal-500 text-white',
  4: 'bg-orange-500 text-white',
  5: 'bg-rose-600 text-white',
};

const SOURCE_LABEL = { garmin: 'Garmin', ai_plan: 'Plan del Entrenador IA', training_plan: 'Plan de entrenamiento' };

const sourceLabel = (session) => (
  session.source === 'training_plan' && session.planName ? `Plan «${session.planName}»` : SOURCE_LABEL[session.source]
);

const WEEKDAYS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];


function dayParts(d, isToday) {
  const w = d.window;
  const nowH = new Date().getHours();
  return [
    isToday && d.t != null ? `${COND_ICON[d.cond]} ${d.t}°` : `${COND_ICON[d.cond]} ${d.lo}–${d.hi}°`,
    w && `mejor ${w.start}–${w.end} h${w.wbgt != null ? ` (WBGT ${Math.round(w.wbgt)})` : ''}`,
    d.rainFrom != null && (isToday && d.rainFrom <= nowH ? 'lloviendo' : `lluvia desde las ${d.rainFrom} h`),
  ].filter(Boolean).join(' · ');
}

/** Dos líneas discretas, hoy y mañana: mejor franja, lluvia y coste por calor si lo hay. Sirve para decidir si mover la sesión. */
export function WeatherLine({ forecast, source = null }) {
  const rows = [['Hoy', forecast?.today, true], ['Mañana', forecast?.tomorrow, false]].filter(([, d]) => d);
  if (!rows.length) return null;
  return (
    <div className="text-[11px] text-slate-400 dark:text-white/40 space-y-0.5">
      {rows.map(([label, d, isToday]) => (
        <p key={label} className="flex flex-wrap items-center gap-x-1.5">
          <span className="font-semibold w-12 text-slate-500 dark:text-white/55">{label}</span>
          <span>{dayParts(d, isToday)}</span>
          {d.window?.penaltyPct >= 2 && (
            <span className="text-amber-600 dark:text-amber-400">· calor: +{Math.round(d.window.penaltyPct)} % a ritmo exigente</span>
          )}
        </p>
      ))}
      <WeatherSource source={source} />
    </div>
  );
}

/** La semana del plan (lunes-domingo) con hoy marcado: deja ver de un vistazo que hoy es hueco. */
function WeekStrip({ week, todayISO, days }) {
  if (!Array.isArray(week) || !week.length) return null;
  return (
    <div className="grid grid-cols-7 gap-1">
      {week.map((d, i) => {
        const w = d.workouts.find((x) => x.status !== 'skipped') ?? d.workouts[0];
        const isToday = d.date === todayISO;
        const wx = days?.[d.date];
        const rest = !w || w.status === 'skipped' || isRestWorkout(w);
        // Neutros: solo lo hecho lleva color (verde) y lo pendiente va en texto primario.
        const tone = !w || rest
          ? 'text-[#8a8f98]'
          : w.status === 'done'
            ? 'text-emerald-600 dark:text-emerald-400'
            : 'text-[#1b1c1f] dark:text-[#f7f8f8]';
        return (
          <div
            key={d.date}
            title={`${w ? `${w.type}${w.summary ? ` — ${w.summary}` : ''}` : 'Descanso'}${wx ? ` · ${COND_LABEL[wx.cond]} ${wx.lo}–${wx.hi}°${wx.p >= 30 ? `, ${wx.p} % lluvia` : ''}` : ''}`}
            className={`flex flex-col items-center gap-0.5 px-1 py-1.5 rounded-md text-center border ${tone} ${isToday ? 'border-[#d0d3d9] bg-[#f4f5f8] dark:border-[#34343a] dark:bg-[#1f2023]' : 'border-transparent'}`}
          >
            <span className="text-xs font-medium">{WEEKDAYS[i]}</span>
            <span className="text-[11px] font-medium tabular-nums leading-tight truncate w-full">
              {w ? (w.status === 'done' ? '✓' : rest ? '—' : (Number.isFinite(w.distance_km) ? `${w.distance_km}k` : w.type)) : '—'}
            </span>
            {wx && <span aria-hidden className="text-[10px] leading-none opacity-60">{COND_ICON[wx.cond]}</span>}
          </div>
        );
      })}
    </div>
  );
}

function CoachNote({ note }) {
  if (!note) return null;
  return (
    <div className="p-3 rounded bg-amber-50 border border-amber-200 text-xs text-amber-900 dark:bg-amber-950/40 dark:border-amber-900 dark:text-amber-200">
      <span className="font-medium">Nota del coach: </span>{note}
    </div>
  );
}

function Card({ children }) {
  return (
    <div className="lg:col-span-7 card flex flex-col gap-4 p-5 sm:p-6 rounded-lg">
      {children}
    </div>
  );
}

function Header({ session, day, action }) {
  const title = session.skipped
    ? 'Sesión de hoy saltada'
    : session.rest ? 'Hoy toca descanso'
      : session.isRace ? 'Hoy compites'
        : session.done ? 'Sesión de hoy hecha' : 'Sesión planificada para hoy';
  return (
    <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-white/10">
      <div className="flex items-center gap-2.5">
        <div className="w-8 h-8 rounded-md border border-[#e6e7ea] dark:border-[#23252a] text-[#62666d] dark:text-[#8a8f98] flex items-center justify-center shrink-0">
          <span className="material-symbols-outlined text-[18px]">{session.rest ? 'bedtime' : session.isRace ? 'flag' : session.done ? 'task_alt' : 'event_available'}</span>
        </div>
        <div>
          <h3 className="text-[15px] font-medium text-[#1b1c1f] dark:text-[#f7f8f8]">{title}</h3>
          <span className="block text-xs text-[#8a8f98]">{day} · {sourceLabel(session)}</span>
        </div>
      </div>
      {action}
    </div>
  );
}

function Conflict({ session, adapted }) {
  if (!session.conflict || adapted) return null;
  return (
    <div className="p-3 rounded bg-amber-50 border border-amber-200 text-xs text-amber-800 dark:bg-amber-950/40 dark:border-amber-900 dark:text-amber-200">
      <span className="font-medium">Tu estado pide descargar</span> (readiness baja o TSB en sobrecarga) y
      {session.isRace ? ' hoy tienes una carrera' : ' la sesión de hoy es de intensidad alta'}.
      {session.isRace ? ' Sal más conservador de lo previsto.' : ' Valora cambiarla por un rodaje regenerativo y moverla a otro día.'}
    </div>
  );
}

function PlanBody({ session }) {
  return (
    <>
      {session.rest ? (
        <p className="text-sm text-slate-600 dark:text-white/75">
          {session.skipped
            ? 'La sesión de hoy está marcada como saltada en tu plan.'
            : session.summary || 'Tu plan no tiene sesión para hoy. Descansar también es entrenar: es cuando se asimila la carga.'}
        </p>
      ) : (
        <>
          <div>
            <p className="text-lg font-semibold text-slate-900 dark:text-white">{session.type}</p>
            {session.summary && <p className="text-xs text-slate-500 dark:text-white/55">{session.summary}</p>}
          </div>

          {(session.dist || session.time || session.totalMin > 0) && (
            <div className="grid grid-cols-2 gap-2 p-3 rounded bg-slate-50 dark:bg-white/[0.06] text-center border border-slate-100 dark:border-white/10">
              <div className="flex flex-col">
                <span className="text-xs font-medium text-slate-500">Distancia</span>
                <span className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">{session.dist ?? '—'}</span>
              </div>
              <div className="flex flex-col border-l border-slate-200 dark:border-white/10">
                <span className="text-xs font-medium text-slate-500">Duración</span>
                <span className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                  {session.time ?? (session.totalMin > 0 ? `${session.totalMin} min` : '—')}
                </span>
              </div>
            </div>
          )}

          {session.blocks.length > 0 && session.totalMin > 0 && (
            <div className="flex flex-col gap-2">
              {/* Anchos = proporción REAL de cada bloque (repeticiones incluidas) */}
              <div className="h-10 w-full rounded overflow-hidden flex shadow-inner border border-slate-200/60 dark:border-white/10">
                {session.blocks.map((b, i) => b.totalMin > 0 && (
                  <div
                    key={i}
                    title={`${b.phase} · ${b.totalMin} min`}
                    className={`h-full flex items-center justify-center px-1 text-xs font-medium truncate ${INTENSITY_CLS[b.intensity] ?? INTENSITY_CLS[2]}`}
                    style={{ width: `${(b.totalMin / session.totalMin) * 100}%` }}
                  >
                    {b.totalMin / session.totalMin > 0.12 ? b.phase : ''}
                  </div>
                ))}
              </div>
              <ul className="space-y-1.5">
                {session.blocks.map((b, i) => (
                  <li key={i} className="flex items-baseline justify-between gap-3 text-xs">
                    <span className="font-semibold text-slate-700 dark:text-white">
                      {b.reps ? `${b.reps} × ${b.duration_min}′ ` : `${b.duration_min}′ `}{b.phase}
                      {b.recovery && <span className="font-normal text-slate-500"> · rec. {b.recovery}</span>}
                    </span>
                    <span className="shrink-0 tabular-nums text-slate-500 dark:text-white/55">
                      {[b.pace, b.hr && `${b.hr} ppm`].filter(Boolean).join(' · ')}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {session.hrvGuidance && (
            <p className="text-xs text-slate-500 dark:text-white/55 italic">{session.hrvGuidance}</p>
          )}
        </>
      )}
    </>
  );
}

function AdaptedBanner({ session, showing, onToggle, onSend, sendState }) {
  const original = session.source === 'garmin' ? session.title : session.type;
  return (
    <div className="p-3 rounded bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 dark:bg-emerald-950/40 dark:border-emerald-900 dark:text-emerald-200 flex flex-col gap-2">
      <p>
        <span className="font-medium">{showing ? 'Sesión adaptada.' : 'Tu estado pide descargar.'}</span>{' '}
        {showing
          ? <>Hoy va un regenerativo en lugar de <span className="font-semibold">{original}</span>. La original se puede reprogramar desde el plan.</>
          : <>Hay una versión regenerativa de <span className="font-semibold">{original}</span> lista.</>}
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onToggle} className="px-2.5 py-1 rounded border border-emerald-300 bg-white font-semibold hover:bg-emerald-100 dark:bg-transparent">
          {showing ? 'Ver la original' : 'Usar la adaptada'}
        </button>
        {showing && onSend && (
          <button
            type="button" onClick={onSend} disabled={sendState === 'sending' || sendState === 'sent'}
            className="px-2.5 py-1 rounded bg-emerald-600 text-white font-semibold hover:bg-emerald-700 disabled:opacity-60"
          >
            {sendState === 'sending' ? 'Enviando…' : sendState === 'sent' ? 'En el reloj ✓' : 'Enviar al reloj'}
          </button>
        )}
        {sendState && sendState.startsWith?.('error:') && <span className="self-center text-rose-600">{sendState.slice(6)}</span>}
      </div>
    </div>
  );
}

const AHEAD_LABEL = { 1: 'Mañana', 2: 'Pasado mañana' };
const WEEKDAY_LONG = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

/** Próxima sesión planificada (hasta 3 días vista) cuando hoy no hay. */
export function UpcomingSession({ upcoming, className = '' }) {
  if (!upcoming) return null;
  const [y, m, d] = upcoming.date.split('-').map(Number);
  const weekday = WEEKDAY_LONG[new Date(y, m - 1, d).getDay()];
  const when = AHEAD_LABEL[upcoming.daysAhead] ? `${AHEAD_LABEL[upcoming.daysAhead]} (${weekday})` : `El ${weekday}`;
  return (
    <div className={`px-3 py-2.5 rounded-md border border-[#e6e7ea] bg-[#f7f8f8] dark:border-[#23252a] dark:bg-[#0f1011] ${className}`}>
      <p className="text-xs text-[#8a8f98]">Siguiente sesión · {when}</p>
      <p className="mt-0.5 text-[13px] font-medium text-[#1b1c1f] dark:text-[#f7f8f8]">{upcoming.isRace ? `Carrera · ${upcoming.type}` : upcoming.type}</p>
      {upcoming.summary && <p className="text-xs text-slate-500 dark:text-white/55">{upcoming.summary}</p>}
      {(upcoming.dist || upcoming.time) && (
        <p className="text-xs tabular-nums text-[#8a8f98] mt-0.5">{[upcoming.dist, upcoming.time].filter(Boolean).join(' · ').replace(/(\d)\.(\d)/g, '$1,$2')}</p>
      )}
    </div>
  );
}

/** Día del plan → lo que pinta `PlanBody`. */
function bodyFromPlanDay(day) {
  const { blocks, totalMin } = workoutBlocks(day.structured_workout);
  return {
    rest: false, type: day.type, summary: day.summary,
    dist: day.daily_stats?.dist ?? null, time: day.daily_stats?.time ?? null,
    blocks, totalMin, hrvGuidance: null,
  };
}

export default function TodayPlannedSession({
  forecast = null, forecastSource = null, session, day, todayISO, action,
  adapted = null, showingAdapted = false, onToggleAdapted, onSendAdapted, sendState,
  reviewSlot = null, adjustSlot = null,
}) {
  // Con la adaptada aceptada, el banner deja volver a la original y mandarla al reloj.
  const banner = showingAdapted && adapted && (
    <AdaptedBanner session={session} showing onToggle={onToggleAdapted} onSend={onSendAdapted} sendState={sendState} />
  );
  // Con propuesta de reajuste o adaptada aceptada, el aviso genérico sobra.
  const quietConflict = showingAdapted || !!adjustSlot;
  const head = { ...session, done: session.done || !!reviewSlot };

  const wx = <WeatherLine forecast={forecast} source={forecastSource} />;

  if (showingAdapted && adapted) {
    return (
      <Card>
        <Header session={{ ...head, isRace: false, rest: false }} day={day} action={action} />
        {reviewSlot}
        {wx}
        <PlanBody session={bodyFromPlanDay(adapted)} />
        {banner}
      </Card>
    );
  }

  if (session.source === 'garmin') {
    return (
      <Card>
        <Header session={head} day={day} action={action} />
        {reviewSlot}
        {wx}
        <div>
          <p className="text-lg font-semibold text-slate-900 dark:text-white">{session.title}</p>
          <p className="text-xs text-slate-500 dark:text-white/55">
            Agendado en tu calendario de Garmin
            {session.extra > 0 ? ` (y ${session.extra} más para hoy)` : ''}. La estructura y los objetivos los tienes en el reloj.
          </p>
        </div>
        {adjustSlot}
        <Conflict session={session} adapted={quietConflict} />
      </Card>
    );
  }

  // Plan de entrenamiento o plan del Entrenador IA
  return (
    <Card>
      <Header session={head} day={day} action={action} />
      {reviewSlot}
      {wx}
      {adjustSlot}
      {session.source === 'training_plan' && session.workout ? (
        <>
          <div>
            <p className="text-lg font-semibold text-slate-900 dark:text-white">{session.type}</p>
            {session.summary && <p className="text-xs text-slate-500 dark:text-white/55">{session.summary}</p>}
            {(session.dist || session.time) && (
              <p className="text-xs tabular-nums text-[#8a8f98] mt-0.5">{[session.dist, session.time].filter(Boolean).join(' · ')}</p>
            )}
          </div>
          {(session.workout.structured_workout?.length > 0 || session.workout.key_rule) && (
            <WorkoutCard workout={session.workout} showHeader={false} />
          )}
        </>
      ) : (
        <PlanBody session={session} />
      )}
      <UpcomingSession upcoming={session.upcoming} />
      {session.source === 'training_plan' && <CoachNote note={session.coachNote} />}
      <Conflict session={session} adapted={quietConflict} />
      {/* En pantallas anchas la semana ya está en la columna lateral (Próximos 7 días). */}
      {session.source === 'training_plan' && <div className="2xl:hidden"><WeekStrip week={session.week} todayISO={todayISO} days={forecast?.days} /></div>}
    </Card>
  );
}
