import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, Title, Text } from '@tremor/react';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip,
  ResponsiveContainer, ReferenceLine,
} from 'recharts';
import { projectPMC, raceFormKey } from '../lib/loadProjection';
import { getTrainingPlans, TRAINING_PLANS_EVENT } from '../lib/trainingPlans';
import { getPrimaryTargetRace, TARGET_RACES_EVENT } from '../lib/targetRaces';
import { COLORS, AXIS_TICK } from '../lib/palette';

/** Días de historia real que se pintan antes de la proyección, para dar contexto. */
const HISTORY_DAYS = 21;

function useStored(read, event) {
  const [value, setValue] = useState(read);
  useEffect(() => {
    const reload = () => setValue(read());
    window.addEventListener(event, reload);
    return () => window.removeEventListener(event, reload);
  }, [read, event]);
  return value;
}

const FORM_COLOR = {
  loaded: COLORS.risk, tight: COLORS.caution, fresh: COLORS.good, detrained: COLORS.caution,
};

const r1 = (v) => Math.round(v * 10) / 10;
const shortDate = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
};

/**
 * CTL/ATL/TSB proyectados sobre las sesiones planificadas, hasta la carrera
 * principal (o hasta la última sesión si no hay carrera). Recibe el PMC ya
 * calibrado: proyectar con otra calibración daría otro punto de partida.
 */
export default function LoadProjection({ pmc, activities }) {
  const { t } = useTranslation();
  const plans = useStored(getTrainingPlans, TRAINING_PLANS_EVENT);
  const race = useStored(getPrimaryTargetRace, TARGET_RACES_EVENT);

  const projection = useMemo(
    () => projectPMC(pmc, plans, { raceDate: race?.date, activities }),
    [pmc, plans, race?.date, activities],
  );

  const data = useMemo(() => {
    if (!projection) return [];
    const history = pmc.series.slice(-HISTORY_DAYS).map((p) => ({
      date: p.date, ctl: p.ctl, atl: p.atl, tsb: p.tsb,
    }));
    // El último punto real se repite como primero de la proyección: así las dos
    // líneas se tocan en vez de dejar un hueco de un día.
    const last = history[history.length - 1];
    if (last) Object.assign(last, { ctlP: last.ctl, atlP: last.atl, tsbP: last.tsb });
    const future = projection.series.map((p) => ({
      date: p.date, ctlP: r1(p.ctl), atlP: r1(p.atl), tsbP: r1(p.tsb), load: Math.round(p.load),
    }));
    return [...history, ...future];
  }, [projection, pmc]);

  if (!projection) return null;

  const rd = projection.race_day;
  const formKey = raceFormKey(rd?.tsb);
  const { methods } = projection;
  const estimated = methods.category + methods.none;

  return (
    <Card className="shadow-lg border-slate-200 dark:border-white/10">
      <Title className="text-slate-800 dark:text-white font-bold mb-1">{t('projection.title')}</Title>
      <Text className="text-slate-500 dark:text-white/55 text-xs mb-4">
        {rd
          ? t('projection.subtitle_race', { race: race?.name || t('projection.race'), n: projection.n_planned })
          : t('projection.subtitle_plan', { n: projection.n_planned })}
      </Text>

      {rd && (
        <div className="grid grid-cols-3 gap-3 mb-4">
          <div>
            <p className="text-label font-bold uppercase text-slate-500 dark:text-white/55">{t('projection.race_ctl')}</p>
            <p className="text-2xl font-black tabular-nums text-slate-800 dark:text-white">{Math.round(rd.ctl)}</p>
          </div>
          <div>
            <p className="text-label font-bold uppercase text-slate-500 dark:text-white/55">{t('projection.race_tsb')}</p>
            <p className="text-2xl font-black tabular-nums" style={{ color: FORM_COLOR[formKey] }}>
              {rd.tsb > 0 ? '+' : ''}{Math.round(rd.tsb)}
            </p>
          </div>
          <div>
            <p className="text-label font-bold uppercase text-slate-500 dark:text-white/55">{t('projection.peak')}</p>
            <p className="text-2xl font-black tabular-nums text-slate-800 dark:text-white">{Math.round(projection.peak.ctl)}</p>
            <p className="text-xs text-slate-500 dark:text-white/55">{shortDate(projection.peak.date)}</p>
          </div>
        </div>
      )}
      {rd && (
        <p className="text-sm mb-4" style={{ color: FORM_COLOR[formKey] }}>{t(`projection.form.${formKey}`)}</p>
      )}

      <div className="h-64 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
            <CartesianGrid stroke={COLORS.hairlineSoft} vertical={false} />
            <XAxis dataKey="date" tickFormatter={shortDate} tick={AXIS_TICK} tickLine={false}
              axisLine={{ stroke: COLORS.hairline }} minTickGap={24} />
            <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} />
            <RechartsTooltip
              labelFormatter={shortDate}
              formatter={(v, name) => [v, t(`projection.series.${name}`)]}
              contentStyle={{ fontSize: 12 }}
            />
            <ReferenceLine y={0} stroke={COLORS.hairline} />
            {rd && <ReferenceLine x={rd.date} stroke={COLORS.signal} strokeDasharray="4 3"
              label={{ value: t('projection.race'), position: 'top', fontSize: 11, fill: COLORS.inkMuted }} />}
            <Line dataKey="ctl" stroke={COLORS.seriesIndigo} strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line dataKey="atl" stroke={COLORS.seriesPink} strokeWidth={1.5} dot={false} isAnimationActive={false} />
            <Line dataKey="tsb" stroke={COLORS.seriesTeal} strokeWidth={1.5} dot={false} isAnimationActive={false} />
            <Line dataKey="ctlP" stroke={COLORS.seriesIndigo} strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
            <Line dataKey="atlP" stroke={COLORS.seriesPink} strokeWidth={1.5} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
            <Line dataKey="tsbP" stroke={COLORS.seriesTeal} strokeWidth={1.5} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <div className="flex flex-wrap gap-4 mt-3 text-xs text-slate-500 dark:text-white/55">
        {[['ctl', COLORS.seriesIndigo], ['atl', COLORS.seriesPink], ['tsb', COLORS.seriesTeal]].map(([k, c]) => (
          <span key={k} className="flex items-center gap-1.5">
            <span className="w-3 h-0.5" style={{ backgroundColor: c }} />{t(`projection.series.${k}`)}
          </span>
        ))}
        <span>{t('projection.dashed')}</span>
      </div>
      <p className="text-xs text-slate-500 dark:text-white/55 mt-2">
        {estimated
          ? t('projection.method_estimated', { count: estimated, n: projection.n_planned })
          : t('projection.method_steps')}
      </p>
    </Card>
  );
}
