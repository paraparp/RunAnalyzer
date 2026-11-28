// Última carrera: recorrido real, cifras, ritmo por km y la lectura del coach.
import { lazy, Suspense } from 'react';
import { formatPaceFromSpeed, formatDuration } from '../../lib/timeFormat';
import { COLORS } from '../../lib/palette';
import { CoachText } from '../CoachAI';
import { DetailLink, Panel } from '../TodayVisuals';
import { AskChatBtn, SyncNowBtn } from './TodayTiles';
import { DASH, DISPLAY, PRESS, ZONES, fmtDec } from './todayTheme';

// Leaflet pesa ~440 kB y solo pinta la miniatura del último rodaje: bajo demanda,
// para que no viaje en el bundle inicial.
const RouteMap = lazy(() => import('../RouteMap'));

function SplitBars({ splits }) {
  if (splits.length < 2) return null;
  const speeds = splits.map(sp => sp.speed);
  const lo = Math.min(...speeds), hi = Math.max(...speeds), span = hi - lo || 1;
  return (
    <div>
      <p className="text-xs text-slate-500 mb-1.5">Ritmo por kilómetro (más alto, más rápido; color por zona de FC)</p>
      <div className="flex items-end gap-1 h-16">
        {splits.map((sp, i) => (
          <div
            key={i}
            className="flex-1 min-w-[3px] rounded"
            style={{ height: `${30 + ((sp.speed - lo) / span) * 70}%`, background: sp.zoneIdx >= 0 ? ZONES[sp.zoneIdx].color : COLORS.signalLight }}
            title={`Km ${i + 1}: ${formatPaceFromSpeed(sp.speed, DASH)}/km${sp.hr ? `, ${sp.hr} ppm` : ''}`}
          />
        ))}
      </div>
    </div>
  );
}

export default function LastRunPanel({ lastRun, runCount, lastActivity, ai, lang, busy, onSync, onNavigate, askCoach }) {
  const open = () => onNavigate(`activity/${lastRun.id}`);
  return (
    <Panel
      className="lg:col-span-8"
      title="Última carrera"
      sub={`${runCount} carreras en total`}
      link={lastRun && (
        <span className="flex items-center gap-4">
          <DetailLink onClick={() => onNavigate('log')}>Historial</DetailLink>
          <DetailLink onClick={open}>Ver la sesión</DetailLink>
        </span>
      )}
    >
      {!lastRun ? (
        <div className="py-6 flex flex-col items-start gap-2 max-w-prose">
          <p className="text-sm font-semibold text-slate-900 dark:text-white">Aún no hay carreras sincronizadas.</p>
          <p className="text-xs text-slate-500 leading-relaxed">Tu última salida aparecerá aquí con su recorrido, el ritmo por kilómetro y la lectura del coach.</p>
          <SyncNowBtn onClick={onSync} busy={busy} />
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-1 sm:grid-cols-8 gap-4">
            <div
              role="button"
              tabIndex={0}
              onClick={open}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } }}
              className={`sm:col-span-3 cursor-pointer rounded overflow-hidden hover:opacity-90 focus-visible:outline-blue-500 ${PRESS}`}
              title="Abrir la sesión"
            >
              <Suspense fallback={<div className="w-full aspect-square max-h-48 bg-slate-900/[0.06] dark:bg-white/[0.06]" />}>
                <RouteMap encoded={lastRun.polyline} interactive={false} className="relative w-full aspect-square max-h-48" />
              </Suspense>
            </div>

            <div className="sm:col-span-5 flex flex-col gap-3 min-w-0">
              <div className="min-w-0">
                <p className={`${DISPLAY} text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white truncate`}>{lastRun.name}</p>
                <p className="text-xs text-slate-500 first-letter:uppercase">
                  {lastRun.date.toLocaleDateString(lang, { weekday: 'long', day: 'numeric', month: 'long' })}, {lastRun.date.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })}
                </p>
              </div>
              <dl className="grid grid-cols-3 gap-x-4 gap-y-3">
                {[
                  { label: 'Distancia', value: fmtDec(lastRun.distKm, 2), unit: 'km' },
                  { label: 'Tiempo', value: lastRun.movingTime != null ? formatDuration(lastRun.movingTime) : DASH },
                  { label: 'Ritmo', value: lastRun.pace, unit: '/km' },
                  {
                    label: 'FC media',
                    value: lastRun.hr ?? DASH,
                    unit: lastRun.hr != null ? `ppm${lastRun.zoneIdx >= 0 ? `, Z${lastRun.zoneIdx + 1}` : ''}` : null,
                    dot: lastRun.zoneIdx >= 0 ? ZONES[lastRun.zoneIdx].color : null,
                  },
                  { label: 'Desnivel', value: lastRun.elev != null ? `+${lastRun.elev}` : DASH, unit: lastRun.elev != null ? 'm' : null },
                  { label: 'Eficiencia', value: fmtDec(lastRun.ef, 2), unit: lastRun.ef != null ? 'm/lat' : null },
                ].map(m => (
                  <div key={m.label} className="min-w-0">
                    <dt className="text-xs text-slate-500">{m.label}</dt>
                    <dd className="flex items-baseline gap-1 min-w-0">
                      {m.dot && <span className="w-2 h-2 rounded-full shrink-0 self-center" style={{ background: m.dot }} />}
                      <span className={`${DISPLAY} text-lg font-extrabold tabular-nums text-slate-900 dark:text-white`}>{m.value}</span>
                      {m.unit && <span className="text-xs text-slate-500 truncate">{m.unit}</span>}
                    </dd>
                  </div>
                ))}
              </dl>
              <SplitBars splits={lastRun.splits} />
            </div>
          </div>

          <div className="flex flex-col gap-2.5 min-w-0 pt-4 border-t border-slate-100 dark:border-white/10">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-slate-700 dark:text-white">Cómo la ejecutaste</span>
              <AskChatBtn onAsk={askCoach} focus="briefing" />
            </div>
            {lastActivity && lastActivity.id !== lastRun.id && ai.lastWork && (
              <p className="text-xs text-slate-500">El análisis del coach es de tu última actividad, «{lastActivity.name}».</p>
            )}
            <CoachText
              ai={ai}
              text={ai.lastWork}
              accent="text-amber-500"
              fallback={<p className="text-sm text-slate-500">El coach aún no ha analizado esta sesión. Pulsa «Recalcular» para pedirlo.</p>}
            />
          </div>
        </div>
      )}
    </Panel>
  );
}
