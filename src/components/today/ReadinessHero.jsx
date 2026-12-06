// Estado ahora: el anillo de readiness, su histórico de 7 días y las cuatro
// señales del wearable que forman la nota.
import { ArrowPathIcon, ChatBubbleLeftRightIcon } from '@heroicons/react/24/outline';
import { fmt1 } from '../../lib/statusStats';
import { formatMinutesHm } from '../../lib/timeFormat';
import { Ring, DetailLink } from '../TodayVisuals';
import { HeroSignal } from './TodayTiles';
import { DASH, PRESS, TONE, readinessToneOf } from './todayTheme';

const PART_LABEL = { hrv: 'VFC', bb: 'Body Battery', sleep: 'Sueño', rhr: 'FC reposo', resp: 'Respiración', tsb: 'Forma (TSB)' };

function readinessTipOf(readiness, acwr) {
  if (!readiness) return 'Sin datos suficientes';
  return [
    ...readiness.breakdown.map(b => `${PART_LABEL[b.key]}: ${b.points} pts × ${Math.round(b.weight * 100)} %${b.ref ? `  (${b.ref})` : ''}`),
    `Media ponderada: ${readiness.raw}`,
    readiness.vetoes?.length ? `Veto (sin calidad hoy): ${readiness.vetoes.join(', ')}` : null,
    readiness.redFlags.length
      ? `Señales rojas: ${readiness.redFlags.join(', ')}${readiness.capped ? ` → tope ${readiness.score}` : ''}`
      : 'Sin señales rojas',
    acwr != null ? `ACWR ${acwr} (solo frena si > 1,5)` : null,
  ].filter(Boolean).join('\n');
}

function HistoryBars({ history, lang }) {
  if (!history.days.some(d => d.score != null)) return null;
  return (
    <div className="flex items-end gap-2 mt-1" aria-label="Readiness de los últimos 7 días">
      <div className="flex items-end gap-[3px] h-7">
        {history.days.map((d, i) => {
          const c = d.score == null ? 'rgba(255,255,255,0.15)' : TONE[readinessToneOf(d.score)].stroke;
          return (
            <div
              key={d.date}
              title={`${new Date(d.date + 'T00:00:00').toLocaleDateString(lang, { weekday: 'short', day: 'numeric' })}: ${d.score ?? 'sin datos'}`}
              className={`w-2 rounded-sm ${i === 6 ? 'ring-1 ring-white/60' : ''}`}
              style={{ height: `${d.score == null ? 15 : Math.max(10, d.score)}%`, background: c }}
            />
          );
        })}
      </div>
      <span className="text-[11px] font-semibold text-white/60 leading-none tabular-nums">
        7 d{history.delta != null && (
          <> · {history.delta > 2 ? '↑' : history.delta < -2 ? '↓' : '→'} {history.delta > 0 ? '+' : ''}{history.delta}</>
        )}
      </span>
    </div>
  );
}

export default function ReadinessHero({ state, acwr, hasPmc, lang, todayISO, onNavigate, askCoach, onSync, syncing }) {
  const { readiness, history, wearables, tones, hrvDeltaPct, rhrNow, garminStats } = state;
  const color = TONE[readinessToneOf(readiness?.score)].stroke;
  const partOf = (k) => readiness?.breakdown?.find(b => b.key === k) ?? null;
  const tone = (k) => tones[k] ?? 'slate';
  const [head, tail] = (readiness?.label ?? 'Sin datos de hoy · sincroniza el reloj').split(' · ');
  const sources = [
    wearables.hrv ? 'VFC' : null,
    wearables.rhr ? 'FC reposo' : null,
    wearables.bb ? 'Body Battery' : null,
    wearables.sleep ? 'sueño' : null,
    hasPmc ? 'PMC' : null,
  ].filter(Boolean).join(' · ') || 'Sin telemetría sincronizada';

  return (
    <section aria-label="Estado de hoy" className="dark relative overflow-hidden rounded bg-[#07090d] shell-glow bg-gradient-to-br from-white/[0.06] via-white/[0.02] to-white/[0.01] text-white border border-white/10">
      <div aria-hidden="true" className="absolute -left-24 -top-24 w-96 h-96 rounded-full blur-3xl opacity-25 pointer-events-none" style={{ background: color }} />
      <div aria-hidden="true" className="absolute -right-24 -bottom-32 w-96 h-96 rounded-full bg-orange-400/15 blur-3xl pointer-events-none" />

      <div className="relative grid grid-cols-1 xl:grid-cols-12 gap-3 p-3 sm:px-4">
        {/* Readiness: el número y lo que significa, con sus acciones */}
        <div className="xl:col-span-4 flex items-center gap-3.5">
          <div title={readinessTipOf(readiness, acwr)} className="cursor-help">
            <Ring value={readiness?.score} size={76} stroke={8} color={color} trackClass="text-white/10">
              <span className="text-[26px] font-black tabular-nums leading-none">{readiness?.score ?? DASH}</span>
            </Ring>
          </div>
          <div className="min-w-0 flex flex-col gap-1">
            <span
              className="text-label font-bold uppercase text-white/50 truncate"
              title={`${sources}${garminStats?.lastDate ? ` · último dato Garmin ${garminStats.lastDate}` : ''}`}
            >
              Readiness · tu estado hoy
            </span>
            <div className="flex items-baseline gap-2 flex-wrap">
              <h2 className="text-xl font-black tracking-tight leading-none" style={{ color }}>{head}</h2>
              {tail && <span className="text-sm font-semibold text-white/70 leading-none">{tail}</span>}
            </div>
            <div className="flex items-center gap-1 -ml-2 mt-0.5">
              {!readiness && onSync && (
                <button
                  type="button"
                  onClick={onSync}
                  disabled={syncing}
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold bg-white/10 text-white hover:bg-white/20 disabled:opacity-60 disabled:cursor-wait cursor-pointer focus-visible:outline-white ${PRESS}`}
                >
                  <ArrowPathIcon className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} /> {syncing ? 'Sincronizando…' : 'Sincronizar'}
                </button>
              )}
              {askCoach && readiness && (
                <button
                  type="button"
                  onClick={() => askCoach('readiness')}
                  className={`inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs font-bold text-white/70 hover:text-white hover:bg-white/10 cursor-pointer focus-visible:outline-white ${PRESS}`}
                >
                  <ChatBubbleLeftRightIcon className="w-3.5 h-3.5" /> Explícamelo
                </button>
              )}
              <DetailLink dark onClick={() => onNavigate('health')}>Salud</DetailLink>
            </div>
            <HistoryBars history={history} lang={lang} />
          </div>
        </div>

        {/* Las cuatro señales que forman el score */}
        <div className="xl:col-span-8 grid grid-cols-2 md:grid-cols-4 gap-2 content-center">
          <HeroSignal
            icon="monitor_heart"
            onClick={() => onNavigate('health/resumen?m=hrv')}
            label="VFC"
            value={wearables.hrv?.latest != null ? Math.round(wearables.hrv.latest) : DASH}
            unit="ms"
            note={hrvDeltaPct != null ? `${hrvDeltaPct >= 0 ? '+' : ''}${hrvDeltaPct}% vs 60 d` : (wearables.hrv?.status ?? 'Sin baseline')}
            tone={tone('hrv')}
            part={partOf('hrv')}
            weekLow={tones.week.hrv}
            spark={wearables.hrvSpark}
          />
          <HeroSignal
            icon="favorite"
            onClick={() => onNavigate('health/resumen?m=rhr')}
            label="FC reposo"
            value={rhrNow != null ? Math.round(rhrNow) : DASH}
            unit="ppm"
            note={wearables.rhr
              ? `${rhrNow - wearables.rhr.r28 >= 0 ? '+' : ''}${fmt1(rhrNow - wearables.rhr.r28)} vs 28 d${wearables.rhr.latest == null ? ' · media 7 d' : wearables.rhrDate !== todayISO ? ` · del ${wearables.rhrDate.slice(8)}` : ''}${wearables.resp ? ` · resp. ${fmt1(wearables.resp.latest)} rpm` : ''}`
              : 'Sin datos'}
            // Subir la FC de reposo es la mala noticia: el color va al revés que la VFC.
            tone={tone('rhr')}
            part={partOf('rhr')}
            weekLow={tones.week.rhr}
          />
          <HeroSignal
            icon="bedtime"
            onClick={() => onNavigate('health/resumen?m=sleep')}
            label="Sueño"
            value={wearables.sleep?.score ?? DASH}
            unit="/100"
            note={wearables.sleep?.durationMin
              ? `${formatMinutesHm(wearables.sleep.durationMin, DASH)}${wearables.sleep.deepMin ? ` · prof. ${formatMinutesHm(wearables.sleep.deepMin, DASH)}` : ''}${wearables.sleep.nightly ? '' : ' · media sem.'}`
              : 'Sin registro'}
            tone={tone('sleep')}
            part={partOf('sleep')}
            weekLow={tones.week.sleep}
            spark={wearables.sleepSpark}
          />
          <HeroSignal
            icon="battery_charging_full"
            onClick={() => onNavigate('health/resumen?m=bb')}
            label="Body Battery"
            value={wearables.bb?.high ?? DASH}
            unit="/100"
            note={wearables.bb?.high != null && wearables.bb?.low != null ? `+${wearables.bb.high - wearables.bb.low} recargado` : 'Sin recarga'}
            tone={tone('bb')}
            part={partOf('bb')}
            weekLow={tones.week.bb}
            bar={wearables.bb?.high}
          />
        </div>
      </div>
    </section>
  );
}
