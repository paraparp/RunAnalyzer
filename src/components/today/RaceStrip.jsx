// Carrera objetivo: una franja fina, una línea por carrera (las 3 próximas).
import { useTranslation } from 'react-i18next';
import { ArrowRightIcon } from '@heroicons/react/24/outline';
import { daysUntil, formatMinutes } from '../../lib/targetRaces';
import { DISTANCE_KM } from '../../lib/raceDistances';
import { formatPaceFromSpeed } from '../../lib/timeFormat';
import { DASH, PRESS } from './todayTheme';

function RaceRow({ race: r, isMain, lang, t, onNavigate }) {
  const d = daysUntil(r.date);
  const km = r.distance ? DISTANCE_KM[r.distance] ?? null : null;
  const pace = r.goalTimeMin && km ? formatPaceFromSpeed((km * 1000) / (r.goalTimeMin * 60), DASH) : null;
  return (
    <button
      type="button"
      onClick={() => onNavigate(`trainingplans/${r.id}`)}
      title={isMain ? 'Carrera principal: abrir su plan' : 'Abrir el plan de esta carrera'}
      className={`group text-left flex items-center gap-3 min-w-0 px-3 py-2 rounded-none cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-white ${PRESS} ${isMain ? 'bg-white/10 hover:bg-white/15' : 'hover:bg-white/5'}`}
    >
      {/* Cuenta atrás: número sobre unidad, centrado en las dos líneas */}
      <span className={`flex flex-col items-center justify-center w-12 h-11 rounded-none shrink-0 tabular-nums border ${d === 0 ? 'bg-emerald-400 text-emerald-950 border-emerald-300' : isMain ? 'bg-white text-slate-950 border-white' : 'bg-white/10 text-white border-white/15'}`}>
        <span className="text-lg font-black leading-none">{d === 0 ? 'Hoy' : d}</span>
        {d !== 0 && <span className={`text-label font-bold uppercase leading-none mt-1 ${isMain ? 'text-slate-500' : 'text-white/50'}`}>{t('targets.days_unit')}</span>}
      </span>
      {/* Qué carrera: nombre y, debajo, cuándo y cuánto */}
      <span className="min-w-0 flex-1 flex flex-col gap-0.5">
        <span className="flex items-center gap-1.5 min-w-0">
          <span className="text-sm font-extrabold tracking-tight leading-tight truncate">{r.name}</span>
          {isMain && <span className="shrink-0 px-1.5 py-px rounded-none bg-orange-300 text-slate-950 text-label font-bold leading-snug">Principal</span>}
        </span>
        <span className="text-xs text-white/55 tabular-nums leading-tight truncate">
          {[
            r.date ? new Date(r.date + 'T00:00:00').toLocaleDateString(lang, { day: 'numeric', month: 'short' }) : null,
            km != null ? `${km.toLocaleString(lang, { maximumFractionDigits: 1 })} km` : null,
          ].filter(Boolean).join(' · ')}
        </span>
      </span>
      {/* Objetivo: tiempo y ritmo meta, alineados a la derecha */}
      {r.goalTimeMin ? (
        <span className="shrink-0 flex flex-col items-end gap-0.5 tabular-nums border-l border-white/10 pl-3">
          <span className="flex items-baseline gap-1.5 leading-tight">
            <span className="text-label font-bold uppercase text-teal-300">Meta</span>
            <span className="text-sm font-black text-white">{formatMinutes(r.goalTimeMin)}</span>
          </span>
          {pace && <span className="text-xs font-semibold leading-tight text-white/70">{pace}<span className="font-normal text-white/45">/km</span></span>}
        </span>
      ) : null}
      <ArrowRightIcon className="w-3.5 h-3.5 shrink-0 text-white/30 group-hover:text-white group-hover:translate-x-0.5 transition-all" />
    </button>
  );
}

export default function RaceStrip({ races, targetRace, onNavigate }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language || 'es';
  const cols = races.length === 2 ? 'md:grid-cols-2 md:divide-x' : races.length >= 3 ? 'md:grid-cols-3 md:divide-x' : '';
  return (
    <section aria-label="Carrera objetivo" className="dark rounded-none bg-[#07090d] bg-gradient-to-r from-teal-400/[0.12] via-white/[0.03] to-orange-400/[0.10] text-white border border-white/10">
      {races.length > 0 ? (
        // Separadas por una línea fina (no por hueco). La principal se distingue
        // con el recuadro de días en blanco y la etiqueta.
        <div className={`grid grid-cols-1 divide-y divide-white/10 md:divide-y-0 ${cols}`}>
          {races.map((r) => (
            <RaceRow key={r.id} race={r} isMain={r.id === targetRace?.id} lang={lang} t={t} onNavigate={onNavigate} />
          ))}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => onNavigate('targets')}
          className={`group w-full text-left flex items-center gap-3 px-3 py-2.5 rounded-none hover:bg-white/5 cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-white ${PRESS}`}
        >
          <span className="text-sm font-extrabold">{t('targets.no_target', 'Sin objetivo fijado')}</span>
          <span className="text-xs text-white/55 truncate">Fija una carrera para tener cuenta atrás, ritmo meta y plan.</span>
          <span className="ml-auto flex items-center gap-1 text-xs font-bold shrink-0">
            {t('targets.manage', 'Fijar objetivo')}
            <ArrowRightIcon className="w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-x-0.5" />
          </span>
        </button>
      )}
    </section>
  );
}
