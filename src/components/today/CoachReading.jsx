// Lectura del coach: diagnóstico y tendencia en pestañas, recortados hasta que
// se piden enteros.
import { useState } from 'react';
import { CUR_BADGES, TREND_BADGES, deriveStatusKey, deriveTrendKey, formatTs } from '../../lib/aiInsights';
import { CoachBadge, CoachBanners, CoachText } from '../CoachAI';
import { Panel } from '../TodayVisuals';
import { AskChatBtn } from './TodayTiles';
import { DASH } from './todayTheme';

const LONG_CHARS = 420;

function DiagFallback({ readiness, hrvDeltaPct, tsb, phase }) {
  return (
    <p className="text-sm text-slate-600 dark:text-white/75 leading-relaxed">
      {readiness == null
        ? 'Sin telemetría de wearable no se puede leer el estado autonómico. Sincroniza Garmin para activar este diagnóstico.'
        : `${readiness.label}. ${
            hrvDeltaPct != null
              ? `La VFC de los últimos 7 días está un ${hrvDeltaPct >= 0 ? '+' : ''}${hrvDeltaPct} % respecto a tu baseline de 60 días.`
              : 'Sin baseline de VFC suficiente para medir desviación.'
          }${tsb != null ? ` El TSB de ${tsb} sitúa la forma en fase «${phase?.label ?? DASH}».` : ''}`}
    </p>
  );
}

export default function CoachReading({ ai, readiness, hrvDeltaPct, tsb, phase, askCoach }) {
  const [tab, setTab] = useState('cur');
  const [expanded, setExpanded] = useState(false);
  const tabs = [
    { id: 'cur', label: 'Diagnóstico', text: ai.cur, badge: ai.cur ? CUR_BADGES[deriveStatusKey(ai.cur, ai.meta)] ?? null : null, accent: 'text-blue-500', focus: 'readiness' },
    { id: 'trend', label: 'Tendencia', text: ai.trend, badge: ai.trend ? TREND_BADGES[deriveTrendKey(ai.trend, ai.meta)] ?? null : null, accent: 'text-indigo-500', focus: 'briefing' },
  ];
  const active = tabs.find(tb => tb.id === tab) ?? tabs[0];
  const isLong = (active.text?.length ?? 0) > LONG_CHARS;

  return (
    <Panel
      title="Lectura del coach"
      sub={ai.loading && ai.providerLabel ? `${ai.providerLabel}…` : ai.cacheTs ? `Análisis ${formatTs(ai.cacheTs)}` : undefined}
      link={<AskChatBtn onAsk={askCoach} focus={active.focus} />}
    >
      <CoachBanners ai={ai} />
      <div role="tablist" className="flex flex-wrap gap-1 border-b border-slate-100 dark:border-white/10">
        {tabs.map(tb => (
          <button
            key={tb.id}
            type="button"
            role="tab"
            aria-selected={tab === tb.id}
            onClick={() => { setTab(tb.id); setExpanded(false); }}
            className={`-mb-px px-3 py-2 text-sm font-semibold border-b-2 transition-colors duration-200 cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 ${tab === tb.id
              ? 'border-slate-900 text-slate-900 dark:border-teal-300 dark:text-white'
              : 'border-transparent text-slate-500 hover:text-slate-700 dark:text-white/50 dark:hover:text-white'}`}
          >
            {tb.label}
          </button>
        ))}
      </div>
      <div className="max-w-[75ch] pt-4">
        {active.badge && (
          <div className="flex items-center gap-2 mb-2">
            <CoachBadge badge={active.badge} />
          </div>
        )}
        <div className={`relative ${isLong && !expanded ? 'max-h-44 overflow-hidden' : ''}`}>
          <CoachText
            ai={ai}
            text={active.text}
            accent={active.accent}
            fallback={active.id === 'cur'
              ? <DiagFallback readiness={readiness} hrvDeltaPct={hrvDeltaPct} tsb={tsb} phase={phase} />
              : <p className="text-sm text-slate-500">El coach aún no ha hecho este análisis. Pulsa «Recalcular» para pedirlo.</p>}
          />
          {isLong && !expanded && (
            <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-white dark:from-[#0c0e12] pointer-events-none" />
          )}
        </div>
        {isLong && (
          <button
            type="button"
            onClick={() => setExpanded(v => !v)}
            className="mt-2 text-xs font-semibold rounded text-blue-600 hover:text-blue-800 dark:text-teal-300 dark:hover:text-teal-200 transition-colors duration-200 cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
          >
            {expanded ? 'Mostrar menos' : 'Leer completo'}
          </button>
        )}
      </div>
    </Panel>
  );
}
