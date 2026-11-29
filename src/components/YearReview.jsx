import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Card, Title, Text } from '@tremor/react';
import { ShareIcon, XMarkIcon, ArrowDownTrayIcon } from '@heroicons/react/24/outline';
import { buildYearReview, availableYears } from '../lib/yearReview';
import { formatDuration } from '../lib/timeFormat';
import { getTrainingPlans } from '../lib/trainingPlans';
import { getTargetRaces } from '../lib/targetRaces';
import { CANON_EFFORTS } from '../lib/criticalSpeed';
import { shareNodeAsImage, safeFileName } from '../lib/shareImage';
import useCalibratedPMC from '../hooks/useCalibratedPMC';

const FONT = "'Plus Jakarta Sans', Inter, system-ui, -apple-system, 'Segoe UI', sans-serif";
const TEAL = '20,184,166';
const LEVEL_ALPHA = [0, 0.3, 0.6, 1];
const EFFORT_LABEL = Object.fromEntries(CANON_EFFORTS.map((e) => [e.id, e.label]));

const nf = (v, d = 0) => Number(v).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d });
const pct = (cur, prev) => (prev > 0 ? ((cur - prev) / prev) * 100 : null);
const shortDate = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
};
const monthName = (m, style = 'short') => new Date(2000, m - 1, 1).toLocaleDateString(undefined, { month: style });

/** Mapa del año: una columna por semana (lunes arriba), un cuadro por día. */
function YearGrid({ review, dark = false, cell = null }) {
  const first = new Date(review.year, 0, 1);
  const offset = (first.getDay() + 6) % 7;
  const cols = Math.ceil((offset + review.days.length) / 7);
  const empty = dark ? 'rgba(255,255,255,0.06)' : undefined;
  return (
    <div
      className="grid gap-[2px]"
      style={{ gridTemplateColumns: `repeat(${cols}, ${cell ? `${cell}px` : 'minmax(0,1fr)'})`, gridAutoFlow: 'column', gridTemplateRows: 'repeat(7, auto)' }}
      role="img"
      aria-label={`${review.active_days} / ${review.days.length}`}
    >
      {Array.from({ length: offset }, (_, i) => <span key={`o${i}`} />)}
      {review.days.map((d, i) => {
        const lvl = review.levels[i];
        const future = d > review.to;
        return (
          <span
            key={d}
            title={`${shortDate(d)}`}
            className={`aspect-square rounded-[2px] ${lvl || dark ? '' : 'bg-slate-100 dark:bg-white/[0.06]'}`}
            style={{
              background: lvl ? `rgba(${TEAL},${LEVEL_ALPHA[lvl]})` : empty,
              opacity: future ? 0.35 : 1,
            }}
          />
        );
      })}
    </div>
  );
}

function Delta({ cur, prev }) {
  const { t } = useTranslation();
  const p = pct(cur, prev);
  if (p == null) return null;
  const up = p >= 0;
  return (
    <span className={`text-xs font-semibold ${up ? 'text-emerald-600 dark:text-emerald-300' : 'text-amber-600 dark:text-amber-300'}`}>
      {up ? '+' : ''}{nf(p)}% {t('year.vs_prev')}
    </span>
  );
}

function Stat({ label, value, unit, children }) {
  return (
    <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.03] p-4">
      <p className="text-label font-bold uppercase text-slate-500 dark:text-white/55 mb-1">{label}</p>
      <p className="text-2xl font-black tabular-nums text-slate-800 dark:text-white">
        {value}{unit && <span className="text-sm font-semibold text-slate-500 dark:text-white/55 ml-1">{unit}</span>}
      </p>
      {children}
    </div>
  );
}

function highlightText(h, t) {
  if (!h) return null;
  return {
    title: h.name || t(`year.highlight.${h.kind}`),
    sub: `${shortDate(h.date)} · ${nf(h.distance_km, 1)} km · ${formatDuration(h.moving_time_s)}`,
  };
}

/** La imagen para compartir: 540×675, el formato vertical de Instagram. */
function ShareYearCard({ cardRef, review }) {
  const { t } = useTranslation();
  const h = highlightText(review.highlight, t);
  const stats = [
    [t('year.km'), nf(review.totals.distKm)],
    [t('year.hours'), nf(review.totals.timeH)],
    [t('year.runs'), nf(review.totals.count)],
    [t('year.elev'), `${nf(review.totals.elevM / 1000, 1)}k`],
  ];
  return (
    <div
      ref={cardRef}
      style={{ fontFamily: FONT, width: 540, height: 675 }}
      className="relative overflow-hidden flex flex-col p-8 text-white bg-[#07090d] bg-gradient-to-br from-teal-400/25 via-[#07090d] to-orange-400/20"
    >
      <p className="text-xs font-bold uppercase tracking-widest text-teal-300">{t('year.share_kicker')}</p>
      <h2 className="mt-1 text-6xl font-black leading-none tabular-nums">{review.year}</h2>
      <p className="mt-2 text-lg font-bold text-white/85">{t(`year.persona.${review.persona}.title`)}</p>
      <div className="grid grid-cols-4 gap-3 mt-6">
        {stats.map(([label, value]) => (
          <div key={label}>
            <p className="text-3xl font-black tabular-nums leading-tight">{value}</p>
            <p className="text-[11px] font-bold uppercase text-white/50">{label}</p>
          </div>
        ))}
      </div>
      <div className="mt-6">
        <YearGrid review={review} dark cell={7} />
      </div>
      <div className="mt-6 grid grid-cols-2 gap-4 text-sm">
        {review.streak && (
          <div>
            <p className="text-[11px] font-bold uppercase text-white/50">{t('year.streak')}</p>
            <p className="font-black text-xl tabular-nums">{t('year.days', { count: review.streak.days })}</p>
          </div>
        )}
        <div>
          <p className="text-[11px] font-bold uppercase text-white/50">{t('year.active_days')}</p>
          <p className="font-black text-xl tabular-nums">{review.active_days}</p>
        </div>
      </div>
      {h && (
        <div className="mt-5">
          <p className="text-[11px] font-bold uppercase text-white/50">{t('year.highlight.label')}</p>
          <p className="font-bold leading-snug line-clamp-1">{h.title}</p>
          <p className="text-xs text-white/60">{h.sub}</p>
        </div>
      )}
      <p className="mt-auto text-xs font-bold text-white/40">RunAnalyzer</p>
    </div>
  );
}

function ShareYearButton({ review }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const cardRef = useRef(null);
  const title = t('year.share_title', { year: review.year });

  const share = async () => {
    setBusy(true);
    setError(null);
    try {
      await shareNodeAsImage(cardRef.current, { title, fileName: safeFileName(title, `${review.year}`) });
    } catch (e) {
      setError(e.message || t('year.share_error'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 h-9 px-3 rounded border border-slate-200 dark:border-white/10 text-sm font-semibold text-slate-600 dark:text-white/75 hover:border-teal-500 hover:text-teal-600 dark:hover:text-teal-300 transition-colors cursor-pointer"
      >
        <ShareIcon className="w-4 h-4" aria-hidden="true" /> {t('year.share')}
      </button>
      {open && createPortal(
        <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-[2000] bg-black/70 flex items-center justify-center p-4" onClick={() => setOpen(false)}>
          <div className="flex flex-col items-center gap-3 max-h-full overflow-auto" onClick={(e) => e.stopPropagation()}>
            <div className="origin-top scale-[0.62] sm:scale-75 -mb-[256px] sm:-mb-[169px] rounded-lg overflow-hidden shadow-2xl">
              <ShareYearCard cardRef={cardRef} review={review} />
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={share} disabled={busy} className="inline-flex items-center gap-1.5 h-9 px-4 rounded bg-teal-500 hover:bg-teal-400 text-slate-950 text-sm font-bold disabled:opacity-50 cursor-pointer">
                {navigator.canShare ? <ShareIcon className="w-4 h-4" /> : <ArrowDownTrayIcon className="w-4 h-4" />}
                {busy ? t('year.generating') : navigator.canShare ? t('year.share_image') : t('year.download_image')}
              </button>
              <button type="button" onClick={() => setOpen(false)} className="inline-flex items-center gap-1 h-9 px-3 rounded bg-white/10 text-white text-sm font-semibold hover:bg-white/20 cursor-pointer">
                <XMarkIcon className="w-4 h-4" /> {t('year.close')}
              </button>
            </div>
            {error && <p className="text-xs text-rose-300">{error}</p>}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

export default function YearReview({ activities, allActivities, onOpenActivity }) {
  const { t } = useTranslation();
  const years = useMemo(() => availableYears(activities), [activities]);
  const [year, setYear] = useState(() => new Date().getFullYear());
  const selected = years.includes(year) ? year : years[0];
  const { pmc } = useCalibratedPMC(allActivities ?? activities);
  const pmcSeries = pmc?.series ?? null;

  const review = useMemo(() => {
    if (selected == null) return null;
    return buildYearReview(activities, {
      year: selected, pmcSeries, plans: getTrainingPlans(), races: getTargetRaces(),
    });
  }, [activities, selected, pmcSeries]);

  if (!review) {
    return <p className="text-center py-12 text-sm text-slate-500 dark:text-white/55">{t('year.no_data')}</p>;
  }

  const { totals, prev } = review;
  const maxMonth = Math.max(...review.months.map((m) => m.km), 1);
  const h = highlightText(review.highlight, t);
  const weekdayName = new Date(2024, 0, 1 + review.favorite_weekday).toLocaleDateString(undefined, { weekday: 'long' });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-label font-bold uppercase text-teal-600 dark:text-teal-300">{t(`year.persona.${review.persona}.title`)}</p>
          <h1 className="text-4xl font-black tabular-nums text-slate-800 dark:text-white">{review.year}</h1>
          <p className="text-sm text-slate-500 dark:text-white/55 mt-1">{t(`year.persona.${review.persona}.desc`)}</p>
        </div>
        <div className="flex items-center gap-2">
          {years.length > 1 && (
            <select
              value={selected}
              onChange={(e) => setYear(Number(e.target.value))}
              className="h-9 rounded border border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.03] px-2 text-sm text-slate-700 dark:text-white/80"
              aria-label={t('year.pick_year')}
            >
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          )}
          <ShareYearButton review={review} />
        </div>
      </div>

      {review.in_progress && (
        <p className="text-xs text-slate-500 dark:text-white/55">{t('year.in_progress', { date: shortDate(review.to) })}</p>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat label={t('year.km')} value={nf(totals.distKm)} unit="km">{prev && <Delta cur={totals.distKm} prev={prev.distKm} />}</Stat>
        <Stat label={t('year.hours')} value={nf(totals.timeH)} unit="h">{prev && <Delta cur={totals.timeH} prev={prev.timeH} />}</Stat>
        <Stat label={t('year.runs')} value={nf(totals.count)}>{prev && <Delta cur={totals.count} prev={prev.count} />}</Stat>
        <Stat label={t('year.elev')} value={nf(totals.elevM)} unit="m">{prev && <Delta cur={totals.elevM} prev={prev.elevM} />}</Stat>
      </div>

      <Card className="shadow-sm border-slate-200 dark:border-white/10 rounded-2xl">
        <Title className="text-slate-800 dark:text-white font-bold mb-1">{t('year.grid_title')}</Title>
        <Text className="text-slate-500 dark:text-white/55 text-sm mb-4">
          {t('year.grid_subtitle', { active: review.active_days, weeks: review.active_weeks })}
        </Text>
        <YearGrid review={review} />
        <div className="flex items-center gap-1.5 mt-3 text-xs text-slate-500 dark:text-white/55">
          <span>{t('year.less')}</span>
          {[1, 2, 3].map((l) => <span key={l} className="w-3 h-3 rounded-[2px]" style={{ background: `rgba(${TEAL},${LEVEL_ALPHA[l]})` }} />)}
          <span>{t('year.more')}</span>
        </div>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <Stat label={t('year.streak')} value={review.streak ? t('year.days', { count: review.streak.days }) : '—'}>
          {review.streak && <p className="text-xs text-slate-500 dark:text-white/55">{shortDate(review.streak.from)} – {shortDate(review.streak.to)}</p>}
        </Stat>
        <Stat label={t('year.favorite_day')} value={weekdayName}>
          {review.favorite_daypart && <p className="text-xs text-slate-500 dark:text-white/55">{t(`year.daypart.${review.favorite_daypart}`)}</p>}
        </Stat>
        <Stat label={t('year.biggest_month')} value={review.biggest_month ? monthName(review.biggest_month.month, 'long') : '—'}>
          {review.biggest_month && <p className="text-xs text-slate-500 dark:text-white/55">{nf(review.biggest_month.km)} km</p>}
        </Stat>
      </div>

      <Card className="shadow-sm border-slate-200 dark:border-white/10 rounded-2xl">
        <Title className="text-slate-800 dark:text-white font-bold mb-4">{t('year.months_title')}</Title>
        <div className="flex items-end gap-1.5 h-40">
          {review.months.map((m) => (
            <div key={m.month} className="flex-1 flex flex-col items-center gap-1 h-full justify-end" title={`${nf(m.km)} km · ${m.count}`}>
              <span className="text-[10px] tabular-nums text-slate-500 dark:text-white/55">{m.km ? nf(m.km) : ''}</span>
              <div className="w-full rounded-t" style={{ height: `${(m.km / maxMonth) * 100}%`, minHeight: m.km ? 2 : 0, background: `rgba(${TEAL},0.85)` }} />
              <span className="text-[10px] uppercase text-slate-500 dark:text-white/55">{monthName(m.month).slice(0, 3)}</span>
            </div>
          ))}
        </div>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {h && (
          <Card className="shadow-sm border-slate-200 dark:border-white/10 rounded-2xl">
            <p className="text-label font-bold uppercase text-slate-500 dark:text-white/55 mb-1">{t('year.highlight.label')}</p>
            {review.highlight.activity_id && onOpenActivity ? (
              <button type="button" onClick={() => onOpenActivity(review.highlight.activity_id)} className="text-left text-lg font-black text-slate-800 dark:text-white hover:text-teal-600 dark:hover:text-teal-300 cursor-pointer">
                {h.title}
              </button>
            ) : (
              <p className="text-lg font-black text-slate-800 dark:text-white">{h.title}</p>
            )}
            <p className="text-sm text-slate-500 dark:text-white/55">{h.sub}</p>
          </Card>
        )}

        <Card className="shadow-sm border-slate-200 dark:border-white/10 rounded-2xl">
          <p className="text-label font-bold uppercase text-slate-500 dark:text-white/55 mb-2">{t('year.records')}</p>
          {review.records.length ? (
            <ul className="space-y-1.5">
              {review.records.map((r) => (
                <li key={r.id} className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="text-slate-600 dark:text-white/75">{EFFORT_LABEL[r.id] ?? r.id}</span>
                  <span className="tabular-nums">
                    <span className="font-bold text-slate-800 dark:text-white">{formatDuration(r.time_s)}</span>
                    {r.is_pr && <span className="ml-2 text-xs font-bold text-teal-600 dark:text-teal-300">{t('year.pr')}</span>}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500 dark:text-white/55">{t('year.no_records')}</p>
          )}
        </Card>
      </div>

      {(review.peak_ctl || review.plan) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {review.peak_ctl && (
            <Stat label={t('year.peak_ctl')} value={nf(review.peak_ctl.ctl)}>
              <p className="text-xs text-slate-500 dark:text-white/55">{shortDate(review.peak_ctl.date)}</p>
            </Stat>
          )}
          {review.plan && (
            <Stat label={t('year.plan')} value={`${nf(review.plan.pct)}%`}>
              <p className="text-xs text-slate-500 dark:text-white/55">{t('year.plan_detail', { done: review.plan.done, total: review.plan.total })}</p>
            </Stat>
          )}
        </div>
      )}
    </div>
  );
}
