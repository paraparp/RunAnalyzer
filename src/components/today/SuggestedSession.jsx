// "Hoy toca" sin plan para hoy: la sesión del Coach IA (48 h) o la propuesta
// automática calibrada con los rodajes del atleta (lib/todayDerive).
import { UpcomingSession } from '../TodayPlannedSession';
import { CoachDisclosure, CoachMD } from '../CoachAI';
import { WorkoutProfile, DetailLink, Panel } from '../TodayVisuals';
import { AskChatBtn } from './TodayTiles';
import { DISPLAY } from './todayTheme';

export default function SuggestedSession({ suggested, todayWorkout, upcoming, nextWork, askCoach, onNavigate }) {
  return (
    <Panel
      className="flex-1"
      title="Hoy toca"
      sub={todayWorkout.day}
      link={<DetailLink onClick={() => onNavigate('planner')}>Planificador</DetailLink>}
    >
      <p className={`${DISPLAY} text-2xl font-semibold tracking-tight text-slate-900 dark:text-white`}>
        {todayWorkout.recovery ? 'Trote regenerativo' : suggested.source === 'coach' ? 'Sesión del coach' : 'Rodaje base'}
        <span className="ml-2 align-middle text-xs font-semibold text-slate-500">{suggested.badge}</span>
      </p>
      <p className="text-xs text-slate-500 mt-1">{suggested.note}</p>
      {upcoming && <UpcomingSession upcoming={upcoming} className="mt-3" />}

      <dl className="grid grid-cols-3 gap-3 mt-3">
        {[
          { label: 'Distancia', value: suggested.distance },
          { label: 'Ritmo', value: suggested.pace },
          { label: 'Pulso', value: suggested.hr },
        ].map(m => (
          <div key={m.label} className="min-w-0">
            <dt className="text-xs text-slate-500">{m.label}</dt>
            <dd className="text-sm font-medium tabular-nums text-slate-900 dark:text-white truncate">{m.value}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-3">
        {suggested.segments.length > 0 ? (
          <WorkoutProfile segments={suggested.segments} />
        ) : (
          <p className="h-28 rounded border border-dashed border-slate-200 dark:border-white/10 flex items-center justify-center text-xs text-slate-500 px-3 text-center">
            {suggested.emptyMsg}
          </p>
        )}
      </div>

      {suggested.conflict && (
        <p className="mt-4 p-3 rounded bg-amber-50 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          El coach propone calidad, pero tu readiness o tu forma piden descargar hoy: valora cambiarla por un rodaje suave.
        </p>
      )}

      <div className="mt-auto pt-4 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-slate-500">
          {suggested.totalMin != null ? `${suggested.totalMin} min en total. ` : ''}{suggested.calibration}.
        </span>
        <AskChatBtn onAsk={askCoach} focus="workout" />
      </div>
      {(suggested.quote || (suggested.source === 'coach' && nextWork)) && (
        <CoachDisclosure label="Cómo ejecutarla" className="mt-3">
          <div className="flex flex-col gap-2">
            {suggested.segments.length > 0 && (
              <ul className="flex flex-col gap-1">
                {suggested.segments.map((sg, i) => (
                  <li key={i} className="text-xs text-slate-600 dark:text-white/75">
                    <span className="font-semibold">{sg.label}</span>: {sg.detail}
                  </li>
                ))}
              </ul>
            )}
            {suggested.quote && <p className="text-xs text-slate-500 dark:text-white/55 leading-relaxed">{suggested.quote}</p>}
            {suggested.source === 'coach' && nextWork && <CoachMD text={nextWork} accent="text-teal-500" />}
          </div>
        </CoachDisclosure>
      )}
    </Panel>
  );
}
