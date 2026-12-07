// Tú frente a ti hace un año (lib/yearOverYear): las mismas semanas, una tabla
// corta y su lectura. Verde = mejor que entonces.
import { Panel } from '../TodayVisuals';
import { yoyVerdict } from '../../lib/yearOverYear';
import { DASH, fmtDec } from './todayTheme';

const pace = (s) => (s == null ? DASH : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`);
const fmtDate = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });

function Delta({ value, unit = '', pct = false }) {
  if (value == null || value === 0) return <span className="text-slate-400">{value === 0 ? '=' : DASH}</span>;
  const good = value > 0;
  return (
    <span className={`font-medium tabular-nums ${good ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
      {good ? '+' : '−'}{fmtDec(Math.abs(value), pct || !Number.isInteger(value) ? 1 : 0)}{pct ? ' %' : unit}
    </span>
  );
}

export default function YearOverYearPanel({ yoy }) {
  if (!yoy) return null;
  const { now, before, deltas } = yoy;
  const rows = [
    { label: 'Km por semana', b: fmtDec(before.weeklyKm), n: fmtDec(now.weeklyKm), d: <Delta value={deltas.weeklyKm} unit=" km" /> },
    { label: 'Salidas', b: before.runs, n: now.runs, d: <Delta value={deltas.runs} /> },
    { label: 'Tirada más larga', b: `${fmtDec(before.longestKm)} km`, n: `${fmtDec(now.longestKm)} km`, d: <Delta value={deltas.longestKm} unit=" km" /> },
    { label: 'Fitness (CTL)', b: before.ctl ?? DASH, n: now.ctl ?? DASH, d: <Delta value={deltas.ctl} /> },
    { label: 'Ritmo en suave', b: `${pace(before.easyPaceSec)}/km`, n: `${pace(now.easyPaceSec)}/km`, d: <Delta value={deltas.easyPacePct} pct /> },
    { label: 'Eficiencia en suave', b: before.easyEf != null ? `${fmtDec(before.easyEf, 2)} m/lat` : DASH, n: now.easyEf != null ? `${fmtDec(now.easyEf, 2)} m/lat` : DASH, d: <Delta value={deltas.easyEfPct} pct /> },
  ];
  return (
    <Panel title="Frente a hace un año" sub={`Últimas ${yoy.weeks} semanas contra las mismas fechas de ${new Date(`${before.to}T00:00:00`).getFullYear()}`}>
      <p className="text-sm font-semibold text-slate-800 dark:text-white mb-3">{yoyVerdict(yoy)}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-xs text-slate-500 dark:text-white/55">
              <th className="text-left font-semibold py-1.5" />
              <th className="text-right font-semibold py-1.5">{fmtDate(before.from)} – {fmtDate(before.to)}</th>
              <th className="text-right font-semibold py-1.5">Ahora</th>
              <th className="text-right font-semibold py-1.5 w-20">Cambio</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-white/10">
            {rows.map((r) => (
              <tr key={r.label}>
                <td className="py-1.5 text-slate-600 dark:text-white/75">{r.label}</td>
                <td className="py-1.5 text-right tabular-nums text-slate-500 dark:text-white/55">{r.b}</td>
                <td className="py-1.5 text-right tabular-nums font-semibold text-slate-900 dark:text-white">{r.n}</td>
                <td className="py-1.5 text-right">{r.d}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500 dark:text-white/55 mt-2">
        Suave = salidas con FC media en Z1-Z2 ({before.easySessions} entonces, {now.easySessions} ahora). La eficiencia son metros por latido: más es mejor.
      </p>
    </Panel>
  );
}
