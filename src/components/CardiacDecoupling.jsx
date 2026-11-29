import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, Title, Text, Select, SelectItem } from '@tremor/react';
import { formatPaceFromMinPerKm } from '../lib/timeFormat';
import { decouplingPct, decouplingLevel } from '../lib/decoupling';
import { activityWithinMonths } from '../lib/criticalSpeed';
import { scopeMonths } from '../lib/timeScope';
import useTimeScope from '../hooks/useTimeScope';
import {
  ScatterChart, Scatter, LineChart, Line, XAxis, YAxis, CartesianGrid,
  Tooltip as RechartsTooltip, ResponsiveContainer, Cell, ReferenceLine, ZAxis
} from 'recharts';
import { COLORS, AXIS_TICK } from '../lib/palette';
import ExpandableChart from './ExpandableChart';
import DurabilityByDuration from './DurabilityByDuration';

// Escala de niveles: la de lib/decoupling, compartida con la vista de sesión.
const getDecouplingLevelKey = decouplingLevel;

const LEVEL_COLORS = {
  excellent: COLORS.good,
  good: COLORS.goodBright,
  normal: COLORS.caution,
  high: COLORS.elevated,
  very_high: COLORS.risk,
};

// Definido fuera del componente: si se declara dentro del render, cada render crea un
// tipo nuevo y Recharts remonta el subárbol del tooltip entero.
function CustomTooltip({ active, payload }) {
  const { t } = useTranslation();
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="bg-white dark:bg-[#0c0e12] border border-slate-200 dark:border-white/10 rounded-lg shadow-lg p-3 text-xs">
      <p className="font-bold text-slate-700 dark:text-white/75 mb-1">{d.name}</p>
      <p className="text-slate-500 dark:text-white/55">{d.dateLabel} — {d.km} km — {d.duration} min</p>
      <p className="text-slate-600 dark:text-white/75">{t('decoupling.subtitle').split(' ')[0]}: {d.paceLabel}/km | FC: {d.hr} bpm</p>
      <p className="font-bold" style={{ color: d.color }}>
        Decoupling: {d.decoupling}% ({d.levelKey ? t(`decoupling.levels.${d.levelKey}`) : 'N/A'})
      </p>
    </div>
  );
}

export default function CardiacDecoupling({ activities }) {
  const { t } = useTranslation();
  // Período compartido (lib/timeScope): el control vive en la barra superior.
  const [scope] = useTimeScope();
  const [minDuration, setMinDuration] = useState('30');

  const { decouplingData, trendData, stats } = useMemo(() => {
    if (!activities || activities.length === 0) return { decouplingData: [], trendData: [], stats: null };

    const minMins = parseInt(minDuration);
    const months = scopeMonths(scope);
    // Meses de CALENDARIO sobre el día local, como el resto de las vistas: el
    // `months * 30 * 86400000` anterior daba 180 días cuando el selector dice 6 meses.
    const inWindow = activityWithinMonths(months);

    const results = activities
      .filter(a =>
        a.splits_metric &&
        a.splits_metric.length >= 4 &&
        a.average_heartrate > 0 &&
        a.moving_time >= minMins * 60 &&
        inWindow(a)
      )
      .map(a => {
        const dc = decouplingPct(a.splits_metric);
        if (dc === null) return null;

        const pace = a.average_speed > 0 ? 16.6667 / a.average_speed : 0;
        const levelKey = getDecouplingLevelKey(dc);
        const color = levelKey ? LEVEL_COLORS[levelKey] : COLORS.inkFaint;

        return {
          id: a.id,
          name: a.name,
          date: a.start_date,
          dateLabel: new Date(a.start_date).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }),
          km: (a.distance / 1000).toFixed(1),
          duration: Math.round(a.moving_time / 60),
          pace,
          paceLabel: formatPaceFromMinPerKm(pace),
          hr: Math.round(a.average_heartrate),
          decoupling: Math.round(dc * 10) / 10,
          levelKey,
          color,
        };
      })
      .filter(Boolean)
      .sort((a, b) => new Date(a.date) - new Date(b.date));

    // Trend: monthly average decoupling
    const monthly = {};
    results.forEach(r => {
      const month = r.date.slice(0, 7);
      if (!monthly[month]) monthly[month] = { values: [], sum: 0 };
      monthly[month].values.push(r.decoupling);
      monthly[month].sum += r.decoupling;
    });
    const trend = Object.entries(monthly)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, d]) => ({
        month: month.slice(5) + '/' + month.slice(2, 4),
        avgDecoupling: Math.round((d.sum / d.values.length) * 10) / 10,
        count: d.values.length,
      }));

    // Stats
    const last5 = results.slice(-5);
    const avgLast5 = last5.length > 0 ? last5.reduce((s, r) => s + r.decoupling, 0) / last5.length : 0;
    const bestDc = results.length > 0 ? Math.min(...results.map(r => r.decoupling)) : 0;
    const avgAll = results.length > 0 ? results.reduce((s, r) => s + r.decoupling, 0) / results.length : 0;

    // Trend direction
    const firstHalfAvg = results.length >= 4
      ? results.slice(0, Math.floor(results.length / 2)).reduce((s, r) => s + r.decoupling, 0) / Math.floor(results.length / 2)
      : null;
    const secondHalfAvg = results.length >= 4
      ? results.slice(Math.floor(results.length / 2)).reduce((s, r) => s + r.decoupling, 0) / (results.length - Math.floor(results.length / 2))
      : null;
    const improving = firstHalfAvg !== null && secondHalfAvg !== null ? secondHalfAvg < firstHalfAvg : null;

    const avgLast5Key = getDecouplingLevelKey(avgLast5);

    return {
      decouplingData: results,
      trendData: trend,
      stats: {
        total: results.length,
        avgLast5: Math.round(avgLast5 * 10) / 10,
        bestDc: Math.round(bestDc * 10) / 10,
        avgAll: Math.round(avgAll * 10) / 10,
        improving,
        levelLast5Key: avgLast5Key,
        levelLast5Color: avgLast5Key ? LEVEL_COLORS[avgLast5Key] : COLORS.inkFaint,
      },
    };
  }, [activities, scope, minDuration]);

  // El perfil por duración usa el período, pero no el filtro "+N min": repartir
  // por duración es justo su gracia.
  const scopedActivities = useMemo(() => {
    const inWindow = activityWithinMonths(scopeMonths(scope));
    return (activities || []).filter(inWindow);
  }, [activities, scope]);

  if (!decouplingData.length) {
    return (
      <div className="text-center py-12 text-slate-500 dark:text-white/55">
        <p className="text-sm">{t('decoupling.no_data')}</p>
        <p className="text-xs mt-2">{t('decoupling.no_data_hint')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Stat cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3">
        <div className="bg-white dark:bg-white/[0.03] rounded-xl border border-slate-200 dark:border-white/10 p-4">
          <p className="text-label font-bold uppercase text-slate-500 dark:text-white/55 mb-1">{t('decoupling.sessions_analyzed')}</p>
          <p className="text-2xl font-black text-slate-900 dark:text-white tabular-nums">{stats.total}</p>
          <p className="text-xs text-slate-500 dark:text-white/55 mt-0.5">{t('decoupling.with_complete_data')}</p>
        </div>
        <div className="bg-white dark:bg-white/[0.03] rounded-xl border border-slate-200 dark:border-white/10 p-4">
          <p className="text-label font-bold uppercase text-slate-500 dark:text-white/55 mb-1">{t('decoupling.last_5_avg')}</p>
          <p className="text-2xl font-black tabular-nums" style={{ color: stats.levelLast5Color }}>{stats.avgLast5}%</p>
          <p className="text-xs font-semibold mt-0.5" style={{ color: stats.levelLast5Color }}>
            {stats.levelLast5Key ? t(`decoupling.levels.${stats.levelLast5Key}`) : ''}
          </p>
        </div>
        <div className="bg-white dark:bg-white/[0.03] rounded-xl border border-slate-200 dark:border-white/10 p-4">
          <p className="text-label font-bold uppercase text-slate-500 dark:text-white/55 mb-1">{t('decoupling.best_session')}</p>
          <p className="text-2xl font-black text-emerald-600 dark:text-emerald-300 tabular-nums">{stats.bestDc}%</p>
          <p className="text-xs text-slate-500 dark:text-white/55 mt-0.5">{t('decoupling.min_decoupling')}</p>
        </div>
        <div className="bg-white dark:bg-white/[0.03] rounded-xl border border-slate-200 dark:border-white/10 p-4">
          <p className="text-label font-bold uppercase text-slate-500 dark:text-white/55 mb-1">{t('decoupling.global_avg')}</p>
          <p className="text-2xl font-black text-slate-700 dark:text-white/75 tabular-nums">{stats.avgAll}%</p>
          <p className="text-xs text-slate-500 dark:text-white/55 mt-0.5">{t('decoupling.all_sessions')}</p>
        </div>
        {stats.improving !== null && (
          <div className="bg-white dark:bg-white/[0.03] rounded-xl border border-slate-200 dark:border-white/10 p-4">
            <p className="text-label font-bold uppercase text-slate-500 dark:text-white/55 mb-1">{t('decoupling.trend')}</p>
            <p className={`text-2xl font-black tabular-nums ${stats.improving ? 'text-emerald-600 dark:text-emerald-300' : 'text-amber-600 dark:text-amber-300'}`}>
              {stats.improving ? `↗ ${t('decoupling.improving')}` : `↘ ${t('decoupling.worsening')}`}
            </p>
            <p className="text-xs text-slate-500 dark:text-white/55 mt-0.5">{t('decoupling.aerobic_efficiency')}</p>
          </div>
        )}
      </div>

      <DurabilityByDuration activities={scopedActivities} />

      {/* Controls */}
      <div className="flex gap-3">
        <Select value={minDuration} onValueChange={setMinDuration} className="w-36">
          <SelectItem value="20">+20 min</SelectItem>
          <SelectItem value="30">+30 min</SelectItem>
          <SelectItem value="45">+45 min</SelectItem>
          <SelectItem value="60">+60 min</SelectItem>
        </Select>
      </div>

      {/* Timeline chart */}
      <Card className="shadow-sm border-slate-200 dark:border-white/10 rounded-2xl">
        <Title className="text-slate-800 dark:text-white font-bold mb-1">{t('decoupling.title')}</Title>
        <Text className="text-slate-500 dark:text-white/55 text-sm mb-4">{t('decoupling.subtitle')}</Text>
        <ExpandableChart className="h-[320px] w-full" title={t('decoupling.title')} subtitle={t('decoupling.subtitle')}>
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={COLORS.hairline} />
              <XAxis
                dataKey="dateLabel"
                tick={AXIS_TICK}
                type="category"
                allowDuplicatedCategory={false}
              />
              <YAxis
                dataKey="decoupling"
                tick={AXIS_TICK}
                domain={[0, 'auto']}
                unit="%"
              />
              <ZAxis dataKey="km" range={[30, 150]} />
              <RechartsTooltip content={<CustomTooltip />} />
              <ReferenceLine y={5} stroke={COLORS.good} strokeDasharray="5 3" label={{ value: t('decoupling.good_threshold'), fontSize: 11, fill: COLORS.good }} />
              <ReferenceLine y={10} stroke={COLORS.caution} strokeDasharray="5 3" label={{ value: t('decoupling.high_threshold'), fontSize: 11, fill: COLORS.caution }} />
              <Scatter data={decouplingData} shape="circle">
                {decouplingData.map((entry, idx) => (
                  <Cell key={idx} fill={entry.color} fillOpacity={0.8} />
                ))}
              </Scatter>
            </ScatterChart>
          </ResponsiveContainer>
        </ExpandableChart>
      </Card>

      {/* Duration vs Decoupling scatter */}
      <Card className="shadow-sm border-slate-200 dark:border-white/10 rounded-2xl">
        <Title className="text-slate-800 dark:text-white font-bold mb-1">Duración vs Decoupling</Title>
        <Text className="text-slate-500 dark:text-white/55 text-sm mb-4">Relación entre la duración de la sesión y el desacoplamiento</Text>
        <ExpandableChart className="h-[280px] w-full" title="Duración vs Decoupling" subtitle="Relación entre la duración de la sesión y el desacoplamiento">
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={COLORS.hairline} />
              <XAxis
                dataKey="duration"
                tick={AXIS_TICK}
                type="number"
                unit=" min"
                name="Duración"
              />
              <YAxis
                dataKey="decoupling"
                tick={AXIS_TICK}
                domain={[0, 'auto']}
                unit="%"
                name="Decoupling"
              />
              <RechartsTooltip content={<CustomTooltip />} />
              <ReferenceLine y={5} stroke={COLORS.good} strokeDasharray="5 3" />
              <Scatter data={decouplingData} shape="circle">
                {decouplingData.map((entry, idx) => (
                  <Cell key={idx} fill={entry.color} fillOpacity={0.8} />
                ))}
              </Scatter>
            </ScatterChart>
          </ResponsiveContainer>
        </ExpandableChart>
      </Card>

      {/* Monthly trend */}
      {trendData.length > 1 && (
        <Card className="shadow-sm border-slate-200 dark:border-white/10 rounded-2xl">
          <Title className="text-slate-800 dark:text-white font-bold mb-1">Tendencia Mensual</Title>
          <Text className="text-slate-500 dark:text-white/55 text-sm mb-4">Media de decoupling por mes</Text>
          <ExpandableChart className="h-[240px] w-full" title="Tendencia Mensual" subtitle="Media de decoupling por mes">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={trendData}>
                <CartesianGrid strokeDasharray="3 3" stroke={COLORS.hairline} />
                <XAxis dataKey="month" tick={AXIS_TICK} />
                <YAxis tick={AXIS_TICK} domain={[0, 'auto']} unit="%" />
                <RechartsTooltip
                  formatter={(val) => [`${val}%`, 'Avg Decoupling']}
                  contentStyle={{ fontSize: 12 }}
                />
                <ReferenceLine y={5} stroke={COLORS.good} strokeDasharray="5 3" />
                <Line type="monotone" dataKey="avgDecoupling" stroke={COLORS.signal} strokeWidth={2} dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </ExpandableChart>
        </Card>
      )}

      {/* Interpretation guide */}
      <Card className="shadow-sm border-slate-200 dark:border-white/10 rounded-2xl">
        <Title className="text-slate-800 dark:text-white font-bold mb-3">{t('decoupling.how_to_interpret')}</Title>
        <div className="space-y-2 text-sm text-slate-600 dark:text-white/75">
          <p>El <span className="font-semibold">decoupling cardíaco</span> mide cuánto se desacopla tu frecuencia cardíaca del ritmo durante una sesión. Se compara la relación FC/ritmo de la primera mitad con la segunda mitad.</p>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mt-3">
            {[
              { range: '<3%', key: 'excellent', color: LEVEL_COLORS.excellent },
              { range: '3-5%', key: 'good', color: LEVEL_COLORS.good },
              { range: '5-8%', key: 'normal', color: LEVEL_COLORS.normal },
              { range: '8-12%', key: 'high', color: LEVEL_COLORS.high },
              { range: '>12%', key: 'very_high', color: LEVEL_COLORS.very_high },
            ].map(z => (
              <div key={z.key} className="text-center p-2 rounded-lg" style={{ backgroundColor: z.color + '15' }}>
                <p className="font-bold text-xs" style={{ color: z.color }}>{z.range}</p>
                <p className="text-xs text-slate-500 dark:text-white/55">{t(`decoupling.levels.${z.key}`)}</p>
              </div>
            ))}
          </div>
          <p className="text-xs text-slate-500 dark:text-white/55 mt-2">Un decoupling bajo indica buena eficiencia aeróbica. Si mejora con el tiempo, tu base aeróbica se está fortaleciendo.</p>
        </div>
      </Card>
    </div>
  );
}
