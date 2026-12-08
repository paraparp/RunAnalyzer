import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ComposedChart, Line, Area, XAxis, YAxis, CartesianGrid, ReferenceArea,
  Tooltip as RechartsTooltip, ResponsiveContainer,
} from 'recharts';
import { MapContainer, TileLayer, Polyline, CircleMarker, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { getSessionStreams } from '../services/strava';
import { buildChartSeries, segmentStats, bestEfficiencyWindows, SESSION_STREAM_KEYS } from '../lib/streamChart';
import { formatDuration, formatPaceFromSpeed } from '../lib/timeFormat';
import { efficiencyMPerBeat } from '../lib/efficiencyFactor';
import { efAtRef } from '../lib/efficiencyModel';
import { getLightMapTileUrl, getDarkMapTileUrl, getMapAttribution } from '../lib/mapTiles';
import useTheme from '../hooks/useTheme';
import { COLORS, AXIS_TICK } from '../lib/palette';

// Gráfico de streams de la vista de sesión: una fila por métrica, sincronizadas
// por distancia (`syncId`), con selección de tramo por arrastre y mapa enlazado.
// Los números del tramo los da lib/streamChart sobre la muestra completa; aquí
// solo se presenta.

const METRICS = [
  { key: 'pace', color: COLORS.signal, reversed: true },
  { key: 'hr', color: COLORS.risk },
  { key: 'alt', color: COLORS.inkFaint, area: true },
  { key: 'cad', color: COLORS.seriesViolet },
  { key: 'watts', color: COLORS.caution },
];

const paceLabel = (s) => (s == null ? '—' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`);
const fmtValue = (key, v, t) => {
  if (v == null) return '—';
  if (key === 'pace') return `${paceLabel(v)} /km`;
  if (key === 'hr') return `${v} ${t('session.u_bpm')}`;
  if (key === 'alt') return `${Math.round(v)} m`;
  if (key === 'cad') return `${v} spm`;
  return `${v} W`;
};

function FitTo({ bounds }) {
  const map = useMap();
  useEffect(() => {
    if (bounds?.length > 1) map.fitBounds(bounds, { padding: [20, 20] });
  }, [map, bounds]);
  return null;
}

// MapLibre pesa: el mapa 3D solo se descarga al pulsar "3D".
const Route3DMap = lazy(() => import('./Route3DMap'));

function StreamsMap({ track, selection, hover, series }) {
  const { isDark } = useTheme();
  const [is3d, setIs3d] = useState(false);
  if (track.length < 2) return null;
  const toggle = (
    <button
      type="button"
      onClick={() => setIs3d((v) => !v)}
      title={is3d ? 'Volver al mapa plano enlazado al gráfico' : 'Relieve 3D con la ruta coloreada por ritmo o FC'}
      className="absolute right-2 top-2 z-[1000] px-2.5 py-1 rounded bg-white/90 dark:bg-slate-900/90 shadow text-xs font-semibold text-slate-700 dark:text-white cursor-pointer"
    >
      {is3d ? '2D' : '3D'}
    </button>
  );
  if (is3d) {
    return (
      <div className="relative isolate h-64 lg:h-full min-h-[240px] rounded overflow-hidden border border-slate-100 dark:border-white/10">
        <Suspense fallback={<div className="w-full h-full grid place-items-center text-xs text-slate-500">Cargando mapa 3D…</div>}>
          <Route3DMap series={series} className="w-full h-full" />
        </Suspense>
        {toggle}
      </div>
    );
  }
  return (
    <div className="relative isolate h-64 lg:h-full min-h-[240px] rounded overflow-hidden border border-slate-100 dark:border-white/10">
      {toggle}
      <MapContainer bounds={track} scrollWheelZoom={false} className="w-full h-full" style={{ background: COLORS.hairlineSoft }}>
        <TileLayer key={isDark ? 'dark' : 'light'} url={isDark ? getDarkMapTileUrl() : getLightMapTileUrl()} attribution={getMapAttribution(isDark ? 'dark' : 'light')} />
        <Polyline positions={track} pathOptions={{ color: COLORS.paper, weight: 6, opacity: 0.9 }} />
        <Polyline positions={track} pathOptions={{ color: COLORS.signalPale, weight: 3 }} />
        {selection?.length > 1 && (
          <>
            <Polyline positions={selection} pathOptions={{ color: isDark ? COLORS.signalLight : COLORS.signalDeep, weight: 5 }} />
            <FitTo bounds={selection} />
          </>
        )}
        {hover && (
          <CircleMarker center={hover} radius={6} pathOptions={{ color: COLORS.paper, weight: 2, fillColor: COLORS.risk, fillOpacity: 1 }} />
        )}
      </MapContainer>
    </div>
  );
}

// Colores de los mejores tramos marcados (3 / 5 / 10 km).
const BEST_COLORS = ['#10b981', '#f59e0b', '#8b5cf6'];

function SegmentPanel({ stats, whole, t, onZoom, onClear, zoomed, efModel }) {
  // Eficiencia del tramo (m por latido) frente a la de la sesión entera.
  // Normalizada (desnivel + velocidad) si hay modelo, como la tarjeta de la sesión;
  // la bruta queda como dato secundario.
  const norm = (s) => (s ? efAtRef(s.gap_speed_ms || s.speed_ms, s.avg_hr, efModel) : null);
  const efRawSeg = efficiencyMPerBeat(stats.speed_ms, stats.avg_hr);
  const ef = norm(stats) ?? efRawSeg;
  const efGap = efModel ? efRawSeg : efficiencyMPerBeat(stats.gap_speed_ms, stats.avg_hr);
  const efWhole = whole ? (norm(whole) ?? efficiencyMPerBeat(whole.speed_ms, whole.avg_hr)) : null;
  const efDelta = ef != null && efWhole ? ((ef / efWhole) - 1) * 100 : null;
  const efTone = efDelta == null || Math.abs(efDelta) < 1 ? 'text-slate-900 dark:text-white'
    : efDelta > 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300';
  const items = [
    [t('session.streams_distance'), `${(stats.distance_m / 1000).toFixed(2)} km`],
    [t('session.streams_time'), formatDuration(stats.time_s)],
    [t('session.grp_pace'), `${formatPaceFromSpeed(stats.speed_ms)} /km`],
    ['GAP', stats.gap_speed_ms ? `${formatPaceFromSpeed(stats.gap_speed_ms)} /km` : '—'],
    [t('session.streams_avg_hr'), stats.avg_hr ? `${stats.avg_hr} ${t('session.u_bpm')}` : '—'],
    [t('session.streams_max_hr'), stats.max_hr ? `${stats.max_hr} ${t('session.u_bpm')}` : '—'],
    [t('session.cadence'), stats.avg_cadence ? `${stats.avg_cadence} spm` : '—'],
    ['D+ / D−', stats.gain_m != null ? `${stats.gain_m} / ${stats.loss_m} m` : '—'],
    [t('session.streams_drift'), stats.drift_pct != null ? `${stats.drift_pct > 0 ? '+' : ''}${stats.drift_pct}%` : '—', t('session.streams_drift_hint')],
  ];
  return (
    <div className="rounded bg-teal-50 dark:bg-teal-400/10 border border-teal-200 dark:border-teal-300/25 p-3" role="region" aria-label={t('session.streams_segment')}>
      <div className="flex items-center justify-between gap-2 mb-2">
        <p className="text-xs font-medium text-teal-700 dark:text-teal-300">{t('session.streams_segment')}</p>
        <div className="flex gap-1">
          {!zoomed && (
            <button type="button" onClick={onZoom} className="px-2 py-0.5 rounded text-xs font-semibold text-teal-700 dark:text-teal-300 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
              {t('session.streams_zoom')}
            </button>
          )}
          <button type="button" onClick={onClear} className="px-2 py-0.5 rounded text-xs font-semibold text-blue-800 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            {t('session.streams_clear')}
          </button>
        </div>
      </div>
      {ef != null && (
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 mb-3 pb-3 border-b border-teal-200 dark:border-teal-300/25" title={t('session.ef_aerobic_hint')}>
          <span className="text-xs text-blue-800">{t('session.efficiency_title')}</span>
          <span className={`text-2xl font-semibold tabular-nums ${efTone}`}>
            {ef.toFixed(2)}<span className="ml-1 text-xs font-semibold text-slate-500 dark:text-white/55">{t('session.u_ef')}</span>
          </span>
          {efDelta != null && (
            <span className={`text-sm font-semibold tabular-nums ${efTone}`}>
              {efDelta > 0 ? '+' : ''}{efDelta.toFixed(1)}% <span className="font-medium text-slate-500 dark:text-white/55">vs {t('session.streams_whole', 'sesión completa')} ({efWhole.toFixed(2)})</span>
            </span>
          )}
          {efGap != null && (
            <span className="text-xs tabular-nums text-slate-600 dark:text-white/75">{efModel ? t('session.ef_raw_short', 'bruta') : 'EF GAP'} {efGap.toFixed(2)}</span>
          )}
        </div>
      )}
      <dl className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-x-4 gap-y-2">
        {items.map(([label, value, title]) => (
          <div key={label} title={title}>
            <dt className="text-xs text-blue-800">{label}</dt>
            <dd className="text-sm font-semibold text-slate-900 dark:text-white tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export default function SessionStreams({ activityId, accessToken, fallback = null, efModel = null }) {
  const { t } = useTranslation();
  // `id` del último resultado: si no coincide con la sesión pedida, está cargando.
  const [state, setState] = useState({ id: null, streams: null, error: null });
  const [enabled, setEnabled] = useState({ pace: true, hr: true, alt: true, cad: false, watts: false });
  const [drag, setDrag] = useState(null);       // { a, b } índices de `series` mientras se arrastra
  const [sel, setSel] = useState(null);         // { a, b } índices de `series` del tramo fijado
  const [zoom, setZoom] = useState(null);       // { a, b } ventana visible
  const [hoverIdx, setHoverIdx] = useState(null);
  const [touchArmed, setTouchArmed] = useState(false); // dedo apoyado, aún sin moverse
  const [attempt, setAttempt] = useState(0);
  const [marked, setMarked] = useState({}); // { [distance_m]: true } mejores tramos marcados

  useEffect(() => {
    if (!accessToken || !activityId) return;
    let alive = true;
    getSessionStreams(accessToken, activityId, SESSION_STREAM_KEYS)
      .then((streams) => alive && setState({ id: activityId, streams, error: null }))
      .catch((e) => alive && setState({ id: activityId, streams: null, error: e.message || 'error' }));
    return () => { alive = false; };
  }, [accessToken, activityId, attempt]);

  const retry = () => {
    setState({ id: null, streams: null, error: null });
    setAttempt((n) => n + 1);
  };

  const series = useMemo(() => buildChartSeries(state.streams), [state.streams]);
  const available = useMemo(
    () => METRICS.filter((m) => series.some((p) => p[m.key] != null)),
    [series],
  );
  const track = useMemo(() => series.filter((p) => p.lat != null).map((p) => [p.lat, p.lng]), [series]);

  const view = zoom ? series.slice(zoom.a, zoom.b + 1) : series;
  const offset = zoom ? zoom.a : 0;

  const stats = useMemo(
    () => (sel ? segmentStats(state.streams, series[sel.a].i, series[sel.b].i) : null),
    [sel, series, state.streams],
  );
  const bestWindows = useMemo(() => bestEfficiencyWindows(state.streams, undefined, { model: efModel }), [state.streams, efModel]);
  const wholeStats = useMemo(
    () => (series.length > 1 ? segmentStats(state.streams, series[0].i, series[series.length - 1].i) : null),
    [series, state.streams],
  );
  const selTrack = useMemo(
    () => (sel ? series.slice(sel.a, sel.b + 1).filter((p) => p.lat != null).map((p) => [p.lat, p.lng]) : null),
    [sel, series],
  );

  if (!accessToken) return null;
  if (state.id !== activityId) {
    return <div role="status" className="h-48 rounded bg-slate-50 dark:bg-white/[0.04] motion-safe:animate-pulse flex items-center justify-center text-xs text-slate-500 dark:text-white/55">{t('session.streams_loading')}</div>;
  }
  if (state.error) {
    return (
      <div className="space-y-4">
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded border border-amber-200 dark:border-amber-300/25 bg-amber-50 dark:bg-amber-400/10 px-4 py-3">
          <p className="text-sm text-amber-900 dark:text-amber-200" title={state.error}>{t('session.streams_error')}</p>
          <button type="button" onClick={retry} className="px-3 py-1.5 rounded bg-white dark:bg-white/[0.03] border border-amber-300 text-xs font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            {t('session.streams_retry')}
          </button>
        </div>
        {fallback}
      </div>
    );
  }
  if (series.length < 2 || !available.length) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-slate-500 dark:text-white/55">{t('session.streams_none')}</p>
        {fallback}
      </div>
    );
  }

  // Recharts 3 da el índice activo como string.
  const idxOf = (st) => {
    const n = Number(st?.activeTooltipIndex);
    return Number.isFinite(n) ? n + offset : null;
  };
  const onDown = (st) => { const i = idxOf(st); if (i != null) setDrag({ a: i, b: i }); };
  const onMove = (st) => {
    const i = idxOf(st);
    if (i == null) return;
    setHoverIdx(i);
    if (drag) setDrag((d) => ({ ...d, b: i }));
  };
  const onUp = () => {
    if (drag && Math.abs(drag.b - drag.a) >= 2) setSel({ a: Math.min(drag.a, drag.b), b: Math.max(drag.a, drag.b) });
    setDrag(null);
    setTouchArmed(false);
  };
  const onTouchStart = () => setTouchArmed(true);
  const onTouchMove = (st) => {
    const i = idxOf(st);
    if (i == null) return;
    setHoverIdx(i);
    if (touchArmed && !drag) setDrag({ a: i, b: i });
    else if (drag) setDrag((d) => ({ ...d, b: i }));
  };
  const band = drag ?? sel;
  const hover = hoverIdx != null && series[hoverIdx]?.lat != null ? [series[hoverIdx].lat, series[hoverIdx].lng] : null;
  const shown = available.filter((m) => enabled[m.key]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1">
          {available.map((m) => (
            <button
              key={m.key}
              type="button"
              aria-pressed={!!enabled[m.key]}
              onClick={() => setEnabled((e) => ({ ...e, [m.key]: !e[m.key] }))}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-semibold border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${enabled[m.key] ? 'border-slate-300 dark:border-white/10 bg-white dark:bg-white/[0.03] text-slate-800 dark:text-white' : 'border-transparent bg-slate-50 dark:bg-white/[0.04] text-slate-500 dark:text-white/55 hover:text-slate-700 dark:hover:text-white'}`}
            >
              <span className="w-2 h-2 rounded-[50%]" style={{ background: enabled[m.key] ? m.color : COLORS.hairlineStrong }} aria-hidden="true" />
              {t(`session.streams_metric_${m.key}`)}
            </button>
          ))}
        </div>
        {zoom
          ? <button type="button" onClick={() => setZoom(null)} className="rounded text-xs font-semibold text-teal-700 dark:text-teal-300 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">{t('session.streams_reset')}</button>
          : <span className="text-xs text-slate-500 dark:text-white/55">{t('session.streams_hint')}</span>}
      </div>

      {bestWindows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('session.best_ef_title', 'Mejor eficiencia')}>
          <span className="text-xs font-medium text-slate-500 dark:text-white/55">{t('session.best_ef_title', 'Mejor eficiencia')}</span>
          {bestWindows.map((w, k) => {
            const color = BEST_COLORS[k % BEST_COLORS.length];
            const on = !!marked[w.distance_m];
            const select = () => {
              const a = series.findIndex((p) => p.i >= w.i0);
              let b = series.findIndex((p) => p.i >= w.i1);
              if (b < 0) b = series.length - 1;
              if (a >= 0 && b - a >= 2) { setSel({ a, b }); setZoom(null); }
            };
            return (
              <span key={w.distance_m} className={`inline-flex items-center rounded border text-xs ${on ? 'border-slate-300 dark:border-white/20 bg-white dark:bg-white/[0.05]' : 'border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.03]'}`}>
                <label className="inline-flex items-center gap-1.5 pl-2 pr-1.5 py-1 cursor-pointer">
                  <input
                    type="checkbox" checked={on}
                    onChange={() => setMarked((m) => ({ ...m, [w.distance_m]: !m[w.distance_m] }))}
                    className="w-3.5 h-3.5" style={{ accentColor: color }}
                  />
                  <span className="w-2 h-2 rounded-[50%]" style={{ background: color }} aria-hidden="true" />
                  <span className="font-semibold text-slate-800 dark:text-white">{w.distance_m / 1000} km</span>
                  <span className="font-semibold tabular-nums text-slate-900 dark:text-white">{w.ef.toFixed(2)}</span>
                  {w.gap && <span className="text-label font-semibold text-slate-500 dark:text-white/55">GAP</span>}
                </label>
                <button
                  type="button" onClick={select}
                  title={`${formatPaceFromSpeed(w.speed_ms)} /km${w.gap_speed_ms ? ` (GAP ${formatPaceFromSpeed(w.gap_speed_ms)})` : ''} · EF ${w.ef_raw.toFixed(2)} · ${Math.round(w.avg_hr)} ${t('session.u_bpm')} · km ${(series.find((p) => p.i >= w.i0)?.km ?? 0).toFixed(1)}`}
                  className="px-1.5 py-1 border-l border-slate-200 dark:border-white/10 tabular-nums text-slate-500 dark:text-white/55 hover:text-teal-700 dark:hover:text-teal-300 focus-visible:outline-2 focus-visible:outline-accent"
                >
                  {formatPaceFromSpeed(w.gap_speed_ms ?? w.speed_ms)} · {Math.round(w.avg_hr)}
                </button>
              </span>
            );
          })}
        </div>
      )}

      {stats && (
        <SegmentPanel
          stats={stats} whole={wholeStats} t={t} zoomed={!!zoom} efModel={efModel}
          onZoom={() => setZoom(sel)}
          onClear={() => { setSel(null); setZoom(null); }}
        />
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2 min-w-0 select-none touch-pan-y" onMouseLeave={() => { setHoverIdx(null); if (drag) onUp(); }}>
          {shown.map((m, k) => (
            <div key={m.key} className="h-28">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={view} syncId="session-streams" syncMethod="value"
                  margin={{ top: 6, right: 8, left: 0, bottom: 0 }}
                  onMouseDown={onDown} onMouseMove={onMove} onMouseUp={onUp}
                  onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onUp}
                >
                  <CartesianGrid stroke={COLORS.hairlineSoft} vertical={false} />
                  <XAxis
                    dataKey="km" type="number" domain={['dataMin', 'dataMax']}
                    hide={k !== shown.length - 1}
                    tick={AXIS_TICK} tickLine={false} axisLine={false} unit=" km"
                    tickFormatter={(v) => v.toFixed(1)}
                  />
                  <YAxis
                    dataKey={m.key} reversed={m.reversed} width={52}
                    domain={['auto', 'auto']} tick={AXIS_TICK} tickLine={false} axisLine={false}
                    tickFormatter={(v) => (m.key === 'pace' ? paceLabel(v) : Math.round(v))}
                  />
                  <RechartsTooltip
                    cursor={{ stroke: COLORS.inkFaint, strokeWidth: 1 }}
                    labelFormatter={(v) => `${Number(v).toFixed(2)} km`}
                    formatter={(v) => [fmtValue(m.key, v, t), t(`session.streams_metric_${m.key}`)]}
                    isAnimationActive={false}
                  />
                  {m.area
                    ? <Area dataKey={m.key} stroke={m.color} fill={m.color} fillOpacity={0.25} isAnimationActive={false} connectNulls />
                    : <Line dataKey={m.key} stroke={m.color} strokeWidth={1.5} dot={false} isAnimationActive={false} />}
                  {bestWindows.map((w, wk) => marked[w.distance_m] && (
                    <ReferenceArea
                      key={`best-${w.distance_m}`}
                      x1={series.find((p) => p.i >= w.i0)?.km} x2={(series.find((p) => p.i >= w.i1) ?? series[series.length - 1]).km}
                      fill={BEST_COLORS[wk % BEST_COLORS.length]} fillOpacity={0.12}
                      stroke={BEST_COLORS[wk % BEST_COLORS.length]} strokeOpacity={0.6}
                    />
                  ))}
                  {band && series[band.a] && series[band.b] && (
                    <ReferenceArea
                      x1={series[Math.min(band.a, band.b)].km} x2={series[Math.max(band.a, band.b)].km}
                      fill={COLORS.signal} fillOpacity={0.08} stroke={COLORS.signal} strokeOpacity={0.3}
                    />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          ))}
        </div>
        <StreamsMap track={track} selection={selTrack} hover={hover} series={series} />
      </div>
    </div>
  );
}
