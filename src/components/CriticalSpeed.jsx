import { useMemo, useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { BoltIcon } from '@heroicons/react/24/outline';
import {
    Line, XAxis, YAxis, CartesianGrid, ResponsiveContainer,
    Tooltip as RechartsTooltip, Scatter, ComposedChart, ReferenceLine,
} from 'recharts';
import {
    buildMeanMaxCurve, fitCriticalSpeed, fitCriticalSpeed3P, speedForDuration,
    CANON_EFFORTS, fmtTime, fmtPace, FIT_MIN_S, FIT_MAX_S, monthsAgoISO, predictTime,
} from '../lib/criticalSpeed';
import { computeLactateModel, trainingPaces } from '../lib/lactateThreshold';
import { getPrimaryTargetRace, TARGET_RACES_EVENT } from '../lib/targetRaces';
import { DISTANCE_M } from '../lib/raceDistances';
import useHrParams from '../hooks/useHrParams';
import { vdotFromCurve } from '../lib/vdot';
import { scopeMonths } from '../lib/timeScope';
import useTimeScope from '../hooks/useTimeScope';
import { COLORS } from '../lib/palette';

const labelOf = (id) => CANON_EFFORTS.find((e) => e.id === id)?.label || id;

const VIOLET = COLORS.seriesViolet;
const HILLY_M_PER_KM = 10;
const CARD = 'bg-white dark:bg-white/[0.03] rounded-2xl border border-slate-100 dark:border-white/10 shadow-sm';
const H3 = 'text-sm font-black text-slate-900 dark:text-white uppercase tracking-tight';
const MUTED = 'text-slate-500 dark:text-white/55';
// Clases completas para que Tailwind las vea: la rejilla se adapta al nº de tarjetas.
const GRID_COLS = { 3: 'lg:grid-cols-3', 4: 'lg:grid-cols-4', 5: 'lg:grid-cols-5' };

const Delta = ({ value, unit, better }) => {
    if (value == null || !Number.isFinite(value) || Math.round(value) === 0) return null;
    const good = better === 'lower' ? value < 0 : value > 0;
    return (
        <span className={`ml-1.5 text-xs font-bold ${good ? 'text-emerald-600 dark:text-emerald-300' : 'text-rose-600 dark:text-rose-300'}`}>
            {value > 0 ? '+' : ''}{Math.round(value)}{unit}
        </span>
    );
};

const LegendItem = ({ swatch, label }) => (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${MUTED}`}>{swatch}{label}</span>
);
const dotSwatch = (color) => <span className="w-2.5 h-2.5 rounded-full" style={{ background: color }} />;
const lineSwatch = (color, dash) => (
    <svg width="18" height="4" aria-hidden="true">
        <line x1="0" y1="2" x2="18" y2="2" stroke={color} strokeWidth="2" strokeDasharray={dash} />
    </svg>
);

const Metric = ({ label, value, unit, hint, extra, tone = 'text-slate-900 dark:text-white' }) => (
    <div className={`${CARD} p-5`}>
        <p className={`text-label font-bold uppercase ${MUTED} mb-1.5`}>{label}</p>
        <p className={`text-3xl font-black tabular-nums leading-none ${tone}`}>
            {value}
            {unit && <span className={`text-sm font-bold ${MUTED} ml-1`}>{unit}</span>}
            {extra}
        </p>
        {hint && <p className={`text-xs font-medium ${MUTED} mt-2`}>{hint}</p>}
    </div>
);

const CriticalSpeed = ({ activities = [] }) => {
    const { t } = useTranslation();
    // Período compartido (lib/timeScope): el control vive en la barra superior.
    const [scope] = useTimeScope();
    const months = scopeMonths(scope);

    // Curva del periodo elegido y la del periodo ANTERIOR de igual duración, para
    // ver si la curva se ha movido y por dónde.
    const { curve, previous, fit, fit3p, fitPrev } = useMemo(() => {
        const from = monthsAgoISO(months);
        const cur = buildMeanMaxCurve(activities, { from });
        const prev = months
            ? buildMeanMaxCurve(activities, { from: monthsAgoISO(months * 2), to: from })
            : [];
        // El ajuste de tres parámetros es un COMPLEMENTO: solo sale si hay
        // esfuerzos cortos que den curvatura, y no toca la CS ni el D′ que se
        // muestran. Añade el techo de velocidad que al de dos parámetros le falta.
        return {
            curve: cur,
            previous: prev,
            fit: fitCriticalSpeed(cur),
            fit3p: fitCriticalSpeed3P(cur),
            fitPrev: prev.length ? fitCriticalSpeed(prev) : null,
        };
    }, [activities, months]);

    // Actividad de origen de cada esfuerzo: cuántas sesiones distintas sostienen
    // el ajuste (con una sola, el R² es alto por construcción) y cuáles tienen
    // desnivel (el ritmo bruto en cuesta infravalora la velocidad).
    const hillyIds = useMemo(() => {
        const s = new Set();
        for (const a of activities) {
            if (a.distance > 0 && ((a.total_elevation_gain || 0) / a.distance) * 1000 > HILLY_M_PER_KM) s.add(a.id);
        }
        return s;
    }, [activities]);
    const support = useMemo(() => {
        if (!fit) return null;
        const used = curve.filter((p) => fit.used_ids.includes(p.id));
        return {
            sessions: new Set(used.map((p) => p.activity_id)).size,
            hilly: used.filter((p) => hillyIds.has(p.activity_id)).length,
        };
    }, [fit, curve, hillyIds]);

    // Carrera objetivo principal: el ritmo objetivo se lee contra CS y D′.
    const [race, setRace] = useState(getPrimaryTargetRace);
    useEffect(() => {
        const reload = () => setRace(getPrimaryTargetRace());
        window.addEventListener(TARGET_RACES_EVENT, reload);
        return () => window.removeEventListener(TARGET_RACES_EVENT, reload);
    }, []);
    const raceInfo = useMemo(() => {
        if (!fit || !race) return null;
        const distM = DISTANCE_M[race.distance];
        if (!distM) return null;
        const pred = (fit3p && predictTime(fit3p, distM)) || predictTime(fit, distM);
        const goalS = race.goalTimeMin != null ? race.goalTimeMin * 60 : null;
        const v = goalS ? distM / goalS : null;
        const above = v && v > fit.cs_m_s;
        return {
            pred,
            goalS,
            v,
            goalPace: goalS ? (goalS / 60) / (distM / 1000) : null,
            pctCs: v ? (v / fit.cs_m_s) * 100 : null,
            // Por encima de CS el D′ se gasta a (v − CS) m/s.
            tlim: above ? fit.d_prime_m / (v - fit.cs_m_s) : null,
            dUsed: above ? (v - fit.cs_m_s) * goalS : null,
        };
    }, [fit, fit3p, race]);

    // Umbral por FC, estimado sin usar la curva (hr.lt2), para contrastar la CS.
    const { hrrest } = useHrParams(activities);
    const lt = useMemo(() => computeLactateModel(activities, months, { hrrest }), [activities, months, hrrest]);
    const paces = useMemo(() => (fit ? trainingPaces(fit.cs_m_s) : []), [fit]);

    // Serie del modelo: velocidad sostenible para cada duración (escala log).
    // Si hay ajuste de tres parámetros se pinta encima, en discontinua: es la
    // misma curva salvo por el extremo corto, donde el de dos se dispara.
    const modelSeries = useMemo(() => {
        if (!fit) return [];
        const out = [];
        for (let s = 90; s <= 14400; s *= 1.12) {
            const tt = Math.round(s);
            const v = speedForDuration(fit, s);
            const row = { t: tt, modelPace: (1000 / v) / 60 };
            if (fit3p) row.model3pPace = (1000 / speedForDuration(fit3p, s)) / 60;
            out.push(row);
        }
        return out;
    }, [fit, fit3p]);

    const points = useMemo(() => curve.map((p) => ({
        t: p.time_s, pointPace: p.pace_min_km, id: p.id, label: labelOf(p.id), date: p.date,
    })), [curve]);

    const prevPoints = useMemo(() => previous.map((p) => ({
        t: p.time_s, prevPace: p.pace_min_km, id: p.id, label: labelOf(p.id),
    })), [previous]);

    const chartData = useMemo(
        () => [...modelSeries, ...points, ...prevPoints].sort((a, b) => a.t - b.t),
        [modelSeries, points, prevPoints],
    );

    // La MISMA curva leída con la tabla de Daniels: CS y D′ describen la asíntota
    // y la reserva, el VDOT pone ese esfuerzo en una escala comparable.
    const vdot = useMemo(() => vdotFromCurve(curve), [curve]);
    const metricCount = 3 + (vdot ? 1 : 0) + (fit3p ? 1 : 0);

    const header = (
        <div className={`${CARD} p-6 sm:p-8`}>
            <div className="flex items-center gap-4">
                <div className="p-3 bg-violet-100 dark:bg-violet-400/10 text-violet-600 dark:text-violet-300 rounded-2xl">
                    <BoltIcon className="w-8 h-8" />
                </div>
                <div>
                    <h2 className="text-2xl font-black text-slate-900 dark:text-white tracking-tight leading-none mb-1.5 uppercase">{t('cs.title')}</h2>
                    <p className={`${MUTED} text-sm font-medium`}>{t('cs.subtitle')}</p>
                </div>
            </div>
        </div>
    );

    if (!fit) {
        return (
            <div className="space-y-6 max-w-6xl mx-auto fade-in">
                {header}
                <div className={`${CARD} p-16 text-center`}>
                    <h3 className="text-xl font-black text-slate-900 dark:text-white uppercase tracking-tight mb-2">{t('cs.no_fit_title')}</h3>
                    <p className={`${MUTED} font-medium max-w-md mx-auto`}>{t('cs.no_fit_desc')}</p>
                    {curve.length > 0 && (
                        <p className={`text-xs font-bold ${MUTED} mt-4`}>{t('cs.no_fit_found', { count: curve.length })}</p>
                    )}
                </div>
            </div>
        );
    }

    const concentrated = support.sessions <= 1;
    const fewSessions = support.sessions < 3;
    const ltDiff = lt?.hr?.lt2 ? (lt.hr.lt2 - fit.cs_pace_min_km) * 60 : null;
    const warnText = 'text-sm font-medium text-amber-800 dark:text-amber-200';

    let raceVerdict = null;
    if (raceInfo?.goalS) {
        if (raceInfo.tlim == null) raceVerdict = t('cs.race_below');
        else if (raceInfo.dUsed < fit.d_prime_m) {
            raceVerdict = t('cs.race_above_ok', { used: Math.round(raceInfo.dUsed), dp: Math.round(fit.d_prime_m) });
        } else {
            raceVerdict = t('cs.race_above', {
                time: fmtTime(raceInfo.tlim),
                dist: ((raceInfo.tlim * raceInfo.v) / 1000).toFixed(1),
                race: fmtTime(raceInfo.goalS),
            });
        }
    }

    return (
        <div className="space-y-6 max-w-6xl mx-auto fade-in">
            {header}

            <div className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${GRID_COLS[metricCount]}`}>
                <Metric
                    label={t('cs.cs')}
                    value={fmtPace(fit.cs_pace_min_km)}
                    unit="/km"
                    extra={fitPrev && <Delta value={(fit.cs_pace_min_km - fitPrev.cs_pace_min_km) * 60} unit=" s" better="lower" />}
                    hint={fitPrev
                        ? `${t('cs.cs_hint', { speed: fit.cs_m_s.toFixed(2) })} · ${t('cs.vs_prev')}: ${fmtPace(fitPrev.cs_pace_min_km)}/km`
                        : t('cs.cs_hint', { speed: fit.cs_m_s.toFixed(2) })}
                    tone="text-violet-600 dark:text-violet-300"
                />
                <Metric
                    label={t('cs.d_prime')}
                    value={Math.round(fit.d_prime_m)}
                    unit="m"
                    extra={fitPrev && <Delta value={fit.d_prime_m - fitPrev.d_prime_m} unit=" m" better="higher" />}
                    hint={t('cs.d_prime_hint')}
                />
                <Metric
                    label={t('cs.quality')}
                    value={`${(fit.r2 * 100).toFixed(1)}%`}
                    hint={t('cs.quality_sessions', { n: fit.n, sessions: support.sessions })}
                    tone={fewSessions
                        ? 'text-amber-600 dark:text-amber-300'
                        : fit.r2 > 0.99 ? 'text-emerald-600 dark:text-emerald-300' : fit.r2 > 0.97 ? 'text-slate-900 dark:text-white' : 'text-amber-600 dark:text-amber-300'}
                />
                {vdot && (
                    <Metric
                        label="VDOT"
                        value={vdot.vdot}
                        hint={t('cs.vdot_hint', { effort: labelOf(vdot.anchor.id), time: fmtTime(vdot.anchor.time_s) })}
                        tone="text-teal-700 dark:text-teal-300"
                    />
                )}
                {fit3p && (
                    <Metric
                        label={t('cs.v_max')}
                        value={fit3p.v_max_m_s.toFixed(1)}
                        unit="m/s"
                        hint={t('cs.v_max_hint', { pace: fmtPace(fit3p.v_max_pace_min_km) })}
                    />
                )}
            </div>

            {(fewSessions || support.hilly > 0) && (
                <div className="rounded-2xl border border-amber-200 dark:border-amber-400/20 bg-amber-50 dark:bg-amber-400/10 p-4 space-y-1">
                    {concentrated && <p className={warnText}>{t('cs.concentrated')}</p>}
                    {!concentrated && fewSessions && <p className={warnText}>{t('cs.few_sessions', { sessions: support.sessions })}</p>}
                    {support.hilly > 0 && <p className={warnText}>{t('cs.hilly_warn', { n: support.hilly })}</p>}
                </div>
            )}

            {/* Curva */}
            <div className={`${CARD} p-5 sm:p-6`}>
                <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
                    <h3 className={H3}>{t('cs.curve_title')}</h3>
                    <p className={`text-xs font-medium ${MUTED}`}>{t('cs.curve_legend')}</p>
                </div>
                <div className="h-80">
                    <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart data={chartData} margin={{ top: 8, right: 12, bottom: 8, left: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke={COLORS.hairline} vertical={false} />
                            <XAxis
                                dataKey="t"
                                type="number"
                                scale="log"
                                domain={[90, 14400]}
                                ticks={[120, 300, 600, 1200, 1800, 3600, 7200, 14400]}
                                tickFormatter={(v) => (v >= 3600 ? `${v / 3600}h` : `${Math.round(v / 60)}′`)}
                                tick={{ fontSize: 11, fill: COLORS.inkMuted, fontWeight: 700 }}
                                stroke={COLORS.hairlineStrong}
                            />
                            <YAxis
                                reversed
                                domain={['auto', 'auto']}
                                tickFormatter={(v) => fmtPace(v)}
                                tick={{ fontSize: 11, fill: COLORS.inkMuted, fontWeight: 700 }}
                                stroke={COLORS.hairlineStrong}
                                width={46}
                            />
                            <RechartsTooltip
                                contentStyle={{ borderRadius: 'var(--radius)', border: `1px solid ${COLORS.hairline}`, fontSize: 12 }}
                                labelFormatter={(v) => fmtTime(v)}
                                formatter={(value, name, item) => [
                                    `${fmtPace(value)}/km`,
                                    item?.payload?.label
                                        ? `${item.payload.label}${item.payload.date ? ` · ${item.payload.date}` : ''}`
                                        : t('cs.model'),
                                ]}
                            />
                            {/* Ventana en la que el modelo es válido */}
                            <ReferenceLine x={FIT_MIN_S} stroke={COLORS.inkFaint} strokeDasharray="4 4" />
                            <ReferenceLine x={FIT_MAX_S} stroke={COLORS.inkFaint} strokeDasharray="4 4" />
                            {raceInfo?.goalPace && (
                                <ReferenceLine y={raceInfo.goalPace} stroke={COLORS.caution} strokeDasharray="6 3" strokeWidth={1.5} />
                            )}
                            <Line
                                type="monotone" dataKey="modelPace" stroke={VIOLET} strokeWidth={2}
                                dot={false} isAnimationActive={false} connectNulls
                            />
                            {fit3p && (
                                <Line
                                    type="monotone" dataKey="model3pPace" stroke={VIOLET} strokeWidth={2}
                                    strokeDasharray="5 4" strokeOpacity={0.65}
                                    dot={false} isAnimationActive={false} connectNulls
                                />
                            )}
                            <Scatter dataKey="prevPace" fill={COLORS.inkFaint} shape="circle" isAnimationActive={false} />
                            <Scatter dataKey="pointPace" fill={VIOLET} shape="circle" isAnimationActive={false} />
                        </ComposedChart>
                    </ResponsiveContainer>
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1.5 mt-3">
                    <LegendItem swatch={dotSwatch(VIOLET)} label={t('cs.legend_bests')} />
                    <LegendItem swatch={lineSwatch(VIOLET)} label={t('cs.legend_model')} />
                    {fit3p && <LegendItem swatch={lineSwatch(VIOLET, '5 4')} label={t('cs.legend_model3p')} />}
                    {prevPoints.length > 0 && <LegendItem swatch={dotSwatch(COLORS.inkFaint)} label={t('cs.legend_prev')} />}
                    {raceInfo?.goalPace && <LegendItem swatch={lineSwatch(COLORS.caution, '6 3')} label={t('cs.legend_goal')} />}
                    <LegendItem swatch={lineSwatch(COLORS.inkFaint, '4 4')} label={t('cs.legend_window')} />
                </div>
                {fit3p && (
                    <p className={`text-xs font-medium ${MUTED} mt-3`}>{t('cs.model_3p_note', { n: fit3p.n })}</p>
                )}
            </div>

            <div className={`grid grid-cols-1 gap-4 ${raceInfo ? 'lg:grid-cols-2' : ''}`}>
                {/* Carrera objetivo */}
                {raceInfo && (
                    <div className={`${CARD} p-5 sm:p-6`}>
                        <h3 className={`${H3} mb-1`}>{t('cs.race_title')}</h3>
                        <p className="text-base font-bold text-slate-900 dark:text-white">
                            {race.name || race.distance?.toUpperCase()}
                            {race.date && <span className={`${MUTED} font-medium`}> · {race.date}</span>}
                        </p>
                        {raceInfo.goalS ? (
                            <div className="mt-3 space-y-2 text-sm text-slate-700 dark:text-white/75">
                                <p className="font-bold">{t('cs.race_goal', { time: fmtTime(raceInfo.goalS), pace: fmtPace(raceInfo.goalPace) })}</p>
                                <p className="font-bold text-amber-700 dark:text-amber-300">{t('cs.race_pct_cs', { pct: raceInfo.pctCs.toFixed(0) })}</p>
                                <p>{raceVerdict}</p>
                            </div>
                        ) : (
                            <p className={`mt-3 text-sm ${MUTED}`}>{t('cs.race_no_goal')}</p>
                        )}
                        {raceInfo.pred && (
                            <p className={`mt-3 text-xs font-medium ${MUTED}`}>
                                {t('cs.race_model', { time: fmtTime(raceInfo.pred.time_s) })}
                                {raceInfo.pred.optimistic && ` ${t('cs.race_model_opt')}`}
                            </p>
                        )}
                    </div>
                )}

                {/* Contraste con el umbral por FC */}
                <div className={`${CARD} p-5 sm:p-6`}>
                    <h3 className={`${H3} mb-3`}>{t('cs.lt_title')}</h3>
                    {ltDiff != null ? (
                        <div className="space-y-3">
                            <div className="flex flex-wrap gap-8">
                                <div>
                                    <p className={`text-label font-bold uppercase ${MUTED}`}>{t('cs.lt_hr_pace')}</p>
                                    <p className="text-2xl font-black tabular-nums text-slate-900 dark:text-white">
                                        {fmtPace(lt.hr.lt2)}<span className={`text-sm font-bold ${MUTED} ml-1`}>/km</span>
                                    </p>
                                    <p className={`text-xs ${MUTED}`}>{t('cs.lt_diff', { diff: `${ltDiff > 0 ? '+' : ''}${Math.round(ltDiff)}` })}</p>
                                </div>
                                {lt.lt2Hr && (
                                    <div>
                                        <p className={`text-label font-bold uppercase ${MUTED}`}>{t('cs.lt_hr')}</p>
                                        <p className="text-2xl font-black tabular-nums text-slate-900 dark:text-white">
                                            {lt.lt2Hr}<span className={`text-sm font-bold ${MUTED} ml-1`}>ppm</span>
                                        </p>
                                    </div>
                                )}
                            </div>
                            <p className={`text-xs ${MUTED}`}>{t('cs.lt_hr_pace_hint')}</p>
                            <p className={`text-sm font-medium ${Math.abs(ltDiff) <= 10 ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300'}`}>
                                {Math.abs(ltDiff) <= 10 ? t('cs.lt_agree') : t('cs.lt_disagree')}
                            </p>
                        </div>
                    ) : (
                        <p className={`text-sm ${MUTED}`}>{t('cs.lt_none')}</p>
                    )}
                </div>
            </div>

            {/* Ritmos de entrenamiento derivados de la CS */}
            <div className={`${CARD} p-5 sm:p-6`}>
                <h3 className={`${H3} mb-4`}>{t('cs.paces_title')}</h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                    {paces.map((z) => {
                        const isGoal = raceInfo?.goalPace && raceInfo.goalPace <= z.slow && raceInfo.goalPace >= z.fast;
                        return (
                            <div
                                key={z.key}
                                className={`rounded-xl p-3 ring-1 ${isGoal ? 'ring-amber-300 bg-amber-50 dark:bg-amber-400/10 dark:ring-amber-400/30' : 'ring-slate-200 dark:ring-white/10'}`}
                            >
                                <p className={`text-label font-bold uppercase ${MUTED}`}>{t(`cs.zone_${z.key}`)}</p>
                                <p className="text-sm font-black tabular-nums text-slate-900 dark:text-white mt-1">{fmtPace(z.slow)}–{fmtPace(z.fast)}</p>
                                <p className={`text-xs ${MUTED}`}>{Math.round(z.lo * 100)}–{Math.round(z.hi * 100)}% CS</p>
                            </div>
                        );
                    })}
                </div>
                <p className={`text-xs font-medium ${MUTED} mt-4`}>{t('cs.paces_hint')}</p>
            </div>

            {/* Esfuerzos que sostienen el ajuste */}
            <div className={`${CARD} p-5 sm:p-6`}>
                <h3 className={`${H3} mb-4`}>{t('cs.efforts_title')}</h3>
                <div className="flex flex-wrap gap-2">
                    {curve.map((p) => {
                        const used = fit.used_ids.includes(p.id);
                        return (
                            <span
                                key={p.id}
                                title={`${p.activity_name || ''} · ${p.date}`}
                                className={`inline-flex items-center gap-2 pl-2.5 pr-3 py-1.5 rounded-full ring-1 ${used ? 'bg-violet-50 dark:bg-violet-400/10 ring-violet-200 text-violet-700 dark:text-violet-300' : 'bg-white dark:bg-white/[0.03] ring-slate-200 dark:ring-white/10 text-slate-500 dark:text-white/55'}`}
                            >
                                <span className="text-label font-bold uppercase">{labelOf(p.id)}</span>
                                <span className="text-xs font-bold tabular-nums">{fmtTime(p.time_s)}</span>
                                <span className="text-xs font-bold tabular-nums opacity-60">{fmtPace(p.pace_min_km)}/km</span>
                                {hillyIds.has(p.activity_id) && (
                                    <span className="text-label font-bold uppercase text-amber-600 dark:text-amber-300">{t('cs.hilly_tag')}</span>
                                )}
                            </span>
                        );
                    })}
                </div>
                <p className={`text-xs font-medium ${MUTED} mt-4`}>{t('cs.efforts_hint')}</p>
            </div>
        </div>
    );
};

export default CriticalSpeed;
