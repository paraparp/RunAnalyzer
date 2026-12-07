// Carrera objetivo: una franja fina, una línea por carrera (las 3 próximas).
import { useTranslation } from 'react-i18next';
import { ArrowRightIcon } from '@heroicons/react/24/outline';
import { daysUntil, formatMinutes } from '../../lib/targetRaces';
import { DISTANCE_KM } from '../../lib/raceDistances';
import { formatPaceFromSpeed } from '../../lib/timeFormat';
import { DASH } from './todayTheme';

function RaceRow({ race: r, isMain, lang, t, onNavigate }) {
  const d = daysUntil(r.date);
  const km = r.distance ? DISTANCE_KM[r.distance] ?? null : null;
  const pace = r.goalTimeMin && km ? formatPaceFromSpeed((km * 1000) / (r.goalTimeMin * 60), DASH) : null;
  return (
    <button
      type="button"
      onClick={() => onNavigate(`trainingplans/${r.id}`)}
      title={isMain ? 'Carrera principal: abrir su plan' : 'Abrir el plan de esta carrera'}
      className="group text-left flex items-center gap-3 min-w-0 px-4 h-14 cursor-pointer transition-colors hover:bg-[#1b1c1f]/[0.03] dark:hover:bg-white/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-600/60"
    >
      {/* Cuenta atrás: número sobre unidad, centrado en las dos líneas */}
      <span className={`flex flex-col items-center justify-center w-10 h-10 rounded-md shrink-0 tabular-nums border ${d === 0 ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30' : isMain ? 'bg-brand-600/10 text-brand-700 dark:text-brand-300 border-brand-600/30' : 'bg-[#f4f5f8] dark:bg-[#0f1011] text-[#1b1c1f] dark:text-[#f7f8f8] border-[#e6e7ea] dark:border-[#23252a]'}`}>
        <span className="text-[15px] font-semibold leading-none">{d === 0 ? 'Hoy' : d}</span>
        {d !== 0 && <span className="text-[10px] leading-none mt-0.5 opacity-70">{t('targets.days_unit')}</span>}
      </span>
      {/* Qué carrera: nombre y, debajo, cuándo y cuánto */}
      <span className="min-w-0 flex-1 flex flex-col gap-0.5">
        <span className="flex items-center gap-1.5 min-w-0">
          <span className="text-[13px] font-medium text-[#1b1c1f] dark:text-[#f7f8f8] leading-tight truncate">{r.name}</span>
          {isMain && <span className="shrink-0 hidden sm:inline-flex items-center gap-1 h-[18px] px-1.5 rounded-full border border-[#e0e1e5] dark:border-[#2a2c31] text-[11px] font-medium text-[#62666d] dark:text-[#d0d6e0] leading-none"><span className="w-1.5 h-1.5 rounded-full bg-brand-600" />Principal</span>}
        </span>
        <span className="text-xs text-[#8a8f98] tabular-nums leading-tight truncate">
          {[
            r.date ? new Date(r.date + 'T00:00:00').toLocaleDateString(lang, { day: 'numeric', month: 'short' }) : null,
            km != null ? `${km.toLocaleString(lang, { maximumFractionDigits: 1 })} km` : null,
          ].filter(Boolean).join(' · ')}
        </span>
      </span>
      {/* Objetivo: tiempo y ritmo meta, alineados a la derecha */}
      {r.goalTimeMin ? (
        <span className="shrink-0 flex flex-col items-end gap-0.5 tabular-nums">
          <span className="flex items-baseline gap-1.5 leading-tight">
            <span className="text-xs text-[#8a8f98]">Meta</span>
            <span className="text-[13px] font-medium text-[#1b1c1f] dark:text-[#f7f8f8]">{formatMinutes(r.goalTimeMin)}</span>
          </span>
          {pace && <span className="text-xs leading-tight text-[#62666d] dark:text-[#8a8f98]">{pace}/km</span>}
        </span>
      ) : null}
      <ArrowRightIcon className="w-3.5 h-3.5 shrink-0 text-[#8a8f98] opacity-0 group-hover:opacity-100 group-hover:translate-x-0.5 transition-colors" />
    </button>
  );
}

export default function RaceStrip({ races, targetRace, onNavigate }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language || 'es';
  const cols = races.length === 2 ? 'md:grid-cols-2 md:divide-x' : races.length >= 3 ? 'md:grid-cols-3 md:divide-x' : '';
  return (
    <section aria-label="Carrera objetivo" className="card rounded-lg overflow-hidden">
      {races.length > 0 ? (
        // Separadas por una línea fina (no por hueco). La principal se distingue
        // con el recuadro de días en blanco y la etiqueta.
        <div className={`grid grid-cols-1 divide-y divide-[#eef0f2] dark:divide-[#1f2023] md:divide-y-0 ${cols}`}>
          {races.map((r) => (
            <RaceRow key={r.id} race={r} isMain={r.id === targetRace?.id} lang={lang} t={t} onNavigate={onNavigate} />
          ))}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => onNavigate('targets')}
          className="group w-full text-left flex items-center gap-3 px-4 h-12 hover:bg-[#1b1c1f]/[0.03] dark:hover:bg-white/[0.03] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-600/60"
        >
          <span className="text-[13px] font-medium text-[#1b1c1f] dark:text-[#f7f8f8]">{t('targets.no_target', 'Sin objetivo fijado')}</span>
          <span className="text-xs text-[#8a8f98] truncate">Fija una carrera para tener cuenta atrás, ritmo meta y plan.</span>
          <span className="ml-auto flex items-center gap-1 text-xs font-medium text-[#62666d] dark:text-[#8a8f98] group-hover:text-[#1b1c1f] dark:group-hover:text-[#f7f8f8] shrink-0">
            {t('targets.manage', 'Fijar objetivo')}
            <ArrowRightIcon className="w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-x-0.5" />
          </span>
        </button>
      )}
    </section>
  );
}
