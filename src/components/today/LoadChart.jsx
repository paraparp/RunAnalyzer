// La gráfica protagonista de la portada: fitness (CTL) y fatiga (ATL) día a día,
// con los km de cada día de fondo. Un solo acento —el fitness, que es lo que el
// atleta construye—; la fatiga y el volumen van en neutros para no competir.
import { useMemo, useState } from 'react';
import { Bar, ComposedChart, Line, Area, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid } from 'recharts';
import { COLORS } from '../../lib/palette';
import { DASH, fmtDec, fmtSigned } from './todayTheme';

const RANGES = [
  { id: '6w', label: '6 sem', days: 42 },
  { id: '12w', label: '12 sem', days: 84 },
  { id: '6m', label: '6 meses', days: 182 },
];

const ACCENT = 'rgb(var(--accent))';
const AXIS = { fontSize: 11, fill: 'var(--c-ink-muted)' };

const dayLabel = (iso, opts) => new Date(iso + 'T00:00:00').toLocaleDateString('es-ES', opts);

function ChartTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded-md border border-[#e0e1e5] bg-white px-3 py-2 text-xs shadow-[0_8px_24px_rgba(0,0,0,0.08)] dark:border-[#2a2c31] dark:bg-[#18191a] dark:shadow-[0_8px_24px_rgba(0,0,0,0.5)]">
      <p className="mb-1.5 text-[#8a8f98] first-letter:uppercase">{dayLabel(d.date, { weekday: 'long', day: 'numeric', month: 'short' })}</p>
      <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 tabular-nums">
        <dt className="flex items-center gap-1.5 text-[#62666d] dark:text-[#8a8f98]"><span className="w-2 h-0.5 rounded-full" style={{ background: ACCENT }} />Fitness</dt>
        <dd className="text-right text-[#1b1c1f] dark:text-[#f7f8f8]">{fmtDec(d.ctl)}</dd>
        <dt className="flex items-center gap-1.5 text-[#62666d] dark:text-[#8a8f98]"><span className="w-2 h-0.5 rounded-full" style={{ background: COLORS.inkFaint }} />Fatiga</dt>
        <dd className="text-right text-[#1b1c1f] dark:text-[#f7f8f8]">{fmtDec(d.atl)}</dd>
        <dt className="text-[#62666d] dark:text-[#8a8f98] pl-3.5">Forma</dt>
        <dd className="text-right text-[#1b1c1f] dark:text-[#f7f8f8]">{fmtSigned(d.tsb)}</dd>
        <dt className="text-[#62666d] dark:text-[#8a8f98] pl-3.5">Corrido</dt>
        <dd className="text-right text-[#1b1c1f] dark:text-[#f7f8f8]">{d.km > 0 ? `${fmtDec(d.km)} km` : DASH}</dd>
      </dl>
    </div>
  );
}

function Legend({ color, label, value, bar = false }) {
  return (
    <span className="inline-flex items-baseline gap-1.5">
      <span aria-hidden="true" className={`self-center ${bar ? 'w-2 h-2.5 rounded-[2px]' : 'w-3 h-0.5 rounded-full'}`} style={{ background: color }} />
      <span className="text-xs text-[#62666d] dark:text-[#8a8f98]">{label}</span>
      {value != null && <span className="text-[13px] font-medium tabular-nums text-[#1b1c1f] dark:text-[#f7f8f8]">{value}</span>}
    </span>
  );
}

export default function LoadChart({ series, runs, stats, onNavigate }) {
  const [range, setRange] = useState('12w');
  const days = RANGES.find((r) => r.id === range).days;

  // Km corridos por día local (YYYY-MM-DD), para las barras de fondo.
  const kmByDay = useMemo(() => {
    const m = new Map();
    for (const r of runs ?? []) {
      const key = String(r.start_date_local || r.start_date || '').slice(0, 10);
      if (key) m.set(key, (m.get(key) ?? 0) + (r.distance || 0) / 1000);
    }
    return m;
  }, [runs]);

  const data = useMemo(
    () => (series ?? []).slice(-days).map((d) => ({ date: d.date, ctl: d.ctl, atl: d.atl, tsb: d.tsb, km: kmByDay.get(d.date) ?? 0 })),
    [series, days, kmByDay],
  );

  if (data.length < 7) return null;
  const last = data[data.length - 1];
  const first = data[0];
  const delta = last.ctl - first.ctl;
  const maxLoad = Math.max(...data.map((d) => Math.max(d.ctl, d.atl)), 10);
  const maxKm = Math.max(...data.map((d) => d.km), 5);
  // Eje Y con marcas redondas (5, 10, 20…), calculadas a mano: cuatro tramos.
  const yStep = [5, 10, 15, 20, 25, 30, 40, 50, 75, 100].find((s) => s * 4 >= maxLoad * 1.05) ?? 100;
  const yTicks = [0, 1, 2, 3, 4].map((k) => k * yStep);
  // Marcas del eje X: ~6 fechas repartidas, sin amontonarse.
  const step = Math.max(1, Math.round(data.length / 6));
  const ticks = data.filter((_, i) => i % step === 0).map((d) => d.date);

  return (
    <section className="card rounded-lg px-5 pt-4 pb-3">
      <header className="flex flex-wrap items-start gap-x-6 gap-y-3">
        <div>
          <button type="button" onClick={() => onNavigate('pmc')} className="text-[13px] text-[#62666d] dark:text-[#8a8f98] hover:text-[#1b1c1f] dark:hover:text-[#f7f8f8] transition-colors cursor-pointer">
            Fitness (CTL)
          </button>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-[32px] font-medium leading-none tracking-[-0.03em] tabular-nums text-[#1b1c1f] dark:text-[#f7f8f8]">{fmtDec(last.ctl)}</span>
            <span className={`text-[13px] tabular-nums ${delta >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
              {fmtSigned(delta)} en {RANGES.find((r) => r.id === range).label}
            </span>
          </div>
          {stats?.peakCTL > 0 && (
            <p className="mt-1 text-xs text-[#8a8f98] tabular-nums">
              {Math.round((last.ctl / stats.peakCTL) * 100)} % de tu pico ({fmtDec(stats.peakCTL)})
            </p>
          )}
        </div>

        <div className="flex items-center gap-4 self-end pb-0.5">
          <Legend color={ACCENT} label="Fitness" />
          <Legend color={COLORS.inkFaint} label="Fatiga" value={fmtDec(last.atl)} />
          <Legend color="var(--c-hairline-strong)" label="Km/día" bar />
        </div>

        <div role="group" aria-label="Rango" className="ml-auto flex items-center p-0.5 rounded-md border border-[#e6e7ea] dark:border-[#23252a] bg-[#f7f8f8] dark:bg-[#0f1011]">
          {RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              aria-pressed={range === r.id}
              onClick={() => setRange(r.id)}
              className={`h-6 px-2.5 rounded-[5px] text-xs font-medium tabular-nums transition-colors cursor-pointer ${range === r.id
                ? 'bg-white text-[#1b1c1f] shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:bg-[#232427] dark:text-[#f7f8f8] dark:shadow-none'
                : 'text-[#8a8f98] hover:text-[#1b1c1f] dark:hover:text-[#f7f8f8]'}`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </header>

      <div className="h-[280px] mt-4">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 0 }} barCategoryGap={1}>
            <CartesianGrid vertical={false} stroke="var(--c-hairline)" strokeDasharray="2 4" />
            <XAxis
              dataKey="date"
              ticks={ticks}
              tickFormatter={(iso) => dayLabel(iso, { day: 'numeric', month: 'short' }).replace('.', '')}
              tick={AXIS}
              tickLine={false}
              axisLine={false}
              dy={6}
            />
            <YAxis yAxisId="load" type="number" domain={[0, yTicks[4]]} ticks={yTicks} interval={0} tick={AXIS} tickLine={false} axisLine={false} width={28} tickMargin={6} />
            {/* Los km van en su propio eje, oculto y con techo alto, para quedarse en el tercio inferior. */}
            <YAxis yAxisId="km" hide orientation="right" width={0} domain={[0, maxKm * 3]} />
            <Tooltip content={<ChartTooltip />} cursor={{ stroke: 'var(--c-hairline-strong)', strokeWidth: 1 }} isAnimationActive={false} />
            <Bar yAxisId="km" dataKey="km" fill="var(--c-hairline-strong)" radius={[2, 2, 0, 0]} isAnimationActive={false} />
            <Area yAxisId="load" type="monotone" dataKey="ctl" stroke="none" fill={ACCENT} fillOpacity={0.08} isAnimationActive={false} />
            <Line yAxisId="load" type="monotone" dataKey="atl" stroke={COLORS.inkFaint} strokeWidth={1} strokeOpacity={0.8} dot={false} isAnimationActive={false} />
            <Line
              yAxisId="load"
              type="monotone"
              dataKey="ctl"
              stroke={ACCENT}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--c-paper)' }}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}
