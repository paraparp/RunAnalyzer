import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, Title, Text } from '@tremor/react';
import { durabilityProfile, MIN_PER_CLASS, RECENT_DAYS, BREAKPOINT_PCT } from '../lib/durabilityProfile';
import { COLORS } from '../lib/palette';

const LEVEL_COLORS = {
  excellent: COLORS.good,
  good: COLORS.goodBright,
  normal: COLORS.caution,
  high: COLORS.elevated,
  very_high: COLORS.risk,
};

/** Tope de la barra: por encima del 15% todo es "muy alto" y no hace falta escala. */
const BAR_MAX_PCT = 15;
const fmt = (v) => (Math.round(v * 10) / 10).toLocaleString('es-ES', { minimumFractionDigits: 1 });

/**
 * Deriva típica (mediana) por duración de la salida. Recibe ya las actividades
 * del período elegido: el filtro de "+N min" de la pestaña no aplica aquí, el
 * reparto por duración es justo lo que se quiere ver.
 */
export default function DurabilityByDuration({ activities }) {
  const { t } = useTranslation();
  const profile = useMemo(() => durabilityProfile(activities), [activities]);

  const published = profile.classes.filter((c) => c.median_pct != null);
  if (!published.length) return null;

  const bp = profile.breakpoint;
  const lastPublished = published[published.length - 1];

  return (
    <Card className="shadow-sm border-slate-200 dark:border-white/10 rounded-2xl">
      <Title className="text-slate-800 dark:text-white font-semibold mb-1">{t('durability.title')}</Title>
      <Text className="text-slate-500 dark:text-white/55 text-sm mb-4">
        {t('durability.subtitle', { n: MIN_PER_CLASS })}
      </Text>

      <div className="space-y-3">
        {profile.classes.map((c) => {
          const has = c.median_pct != null;
          const color = has ? LEVEL_COLORS[c.level] : COLORS.inkFaint;
          const width = has ? Math.max(3, Math.min(100, (Math.max(0, c.median_pct) / BAR_MAX_PCT) * 100)) : 0;
          return (
            <div key={c.key} className="grid grid-cols-[5.5rem_1fr_auto] items-center gap-3 text-sm">
              <span className="text-slate-600 dark:text-white/75 tabular-nums">{t(`durability.classes.${c.key}`)}</span>
              <div className="h-3 rounded-full bg-slate-100 dark:bg-white/[0.06] overflow-hidden">
                {has && <div className="h-full rounded-full" style={{ width: `${width}%`, backgroundColor: color }} />}
              </div>
              <span className="text-right tabular-nums min-w-[7.5rem]">
                {has ? (
                  <>
                    <span className="font-semibold" style={{ color }}>{fmt(c.median_pct)}%</span>
                    <span className="text-xs text-slate-500 dark:text-white/55"> · {t('durability.n', { count: c.n })}</span>
                    {c.delta_pct != null && (
                      <span
                        className={`block text-xs ${c.delta_pct <= 0 ? 'text-emerald-600 dark:text-emerald-300' : 'text-amber-600 dark:text-amber-300'}`}
                        title={t('durability.delta_title', { days: RECENT_DAYS, before: fmt(c.before_median_pct), recent: fmt(c.recent_median_pct) })}
                      >
                        {c.delta_pct <= 0 ? '↘' : '↗'} {c.delta_pct > 0 ? '+' : ''}{fmt(c.delta_pct)} {t('durability.vs_before')}
                      </span>
                    )}
                  </>
                ) : (
                  <span className="text-xs text-slate-400 dark:text-white/40">
                    {c.n ? t('durability.few', { count: c.n }) : t('durability.none')}
                  </span>
                )}
              </span>
            </div>
          );
        })}
      </div>

      <p className="text-sm text-slate-600 dark:text-white/75 mt-4">
        {bp
          ? t('durability.breakpoint', { label: t(`durability.classes.${bp.key}`), pct: BREAKPOINT_PCT })
          : t('durability.no_breakpoint', { label: t(`durability.classes.${lastPublished.key}`), pct: BREAKPOINT_PCT })}
      </p>
      <p className="text-xs text-slate-500 dark:text-white/55 mt-1">{t('durability.method')}</p>
    </Card>
  );
}
