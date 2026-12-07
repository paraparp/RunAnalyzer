// Desglose del tiempo para la sesión más inmediata del plan: horas de 6 a 22 h,
// la mejor franja marcada y los días vecinos por si conviene moverla.
import { alternatives, COND_ICON, COND_LABEL } from '../lib/forecast';
import WeatherSource from './WeatherSource';

const FROM = 6, TO = 22;

const weekday = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('es-ES', { weekday: 'long' });

function windowText(w) {
  if (!w) return null;
  const rain = w.rain >= 50 ? `${Math.round(w.rain)} % lluvia` : 'sin lluvia';
  return `${w.start}–${w.end} h · ${rain}${w.wbgt != null ? ` · WBGT ${Math.round(w.wbgt)}` : ''}`;
}

export default function SessionWeather({ days, date, todayISO, onMove, source = null }) {
  const day = days?.[date];
  if (!day?.hours?.length) return null;
  const w = day.window;
  const hours = day.hours.filter((h) => h.h >= FROM && h.h < TO);
  const { options, better } = alternatives(days, date, todayISO);
  const nowH = date === todayISO ? new Date().getHours() : -1;

  return (
    <div className="mt-3 rounded-xl border border-slate-100 dark:border-white/10 bg-slate-50/60 dark:bg-white/[0.03] p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="text-xs font-semibold text-slate-700 dark:text-white/80">
          {COND_ICON[day.cond]} {COND_LABEL[day.cond]} · {day.lo}–{day.hi}°
          {day.p >= 30 && <span className="font-semibold text-slate-500 dark:text-white/55"> · {day.p} % lluvia</span>}
        </p>
        {w && (
          <p className="text-xs text-slate-500 dark:text-white/55">
            Mejor franja <span className="font-semibold text-teal-700 dark:text-teal-300">{windowText(w)}</span>
            {w.penaltyPct >= 2 && <span className="text-amber-600 dark:text-amber-400"> · +{Math.round(w.penaltyPct)} % a ritmo exigente</span>}
          </p>
        )}
      </div>

      {/* Horas: icono, temperatura y barra de probabilidad de lluvia; la mejor franja resaltada. */}
      <div className="mt-2 flex gap-px overflow-x-auto" role="img" aria-label={`Previsión por horas del ${weekday(date)}`}>
        {hours.map((h) => {
          const inBest = w && h.h >= w.start && h.h < w.end;
          const past = h.h < nowH;
          return (
            <div
              key={h.h}
              title={`${h.h} h · ${Math.round(h.t)}° · ${h.p} % lluvia${h.wbgt != null ? ` · WBGT ${Math.round(h.wbgt)}` : ''}`}
              className={`flex-1 min-w-[1.6rem] flex flex-col items-center gap-0.5 py-1 rounded ${inBest ? 'bg-teal-100/80 dark:bg-teal-400/15' : ''} ${past ? 'opacity-35' : ''}`}
            >
              <span className="text-[9px] text-slate-400 dark:text-white/40 tabular-nums">{h.h}</span>
              <span className="text-[11px] leading-none" aria-hidden>{COND_ICON[h.cond]}</span>
              <span className="text-[10px] font-semibold text-slate-600 dark:text-white/70 tabular-nums">{Math.round(h.t)}°</span>
              <span className="w-1.5 h-4 rounded-sm bg-slate-200 dark:bg-white/10 flex items-end overflow-hidden">
                <span className="w-full bg-sky-400 dark:bg-sky-500" style={{ height: `${h.p}%` }} />
              </span>
            </div>
          );
        })}
      </div>

      {options.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-white/55">
          {options.map((o) => (
            <span key={o.date} className={o.date === better?.date ? 'font-semibold text-teal-700 dark:text-teal-300' : ''}>
              <span className="capitalize">{weekday(o.date)}</span>: {COND_ICON[o.cond]} {o.lo}–{o.hi}°{o.window ? ` · mejor ${o.window.start}–${o.window.end} h` : ''}
            </span>
          ))}
          {better && onMove && (
            <button type="button" onClick={() => onMove(better.date)} className="font-semibold text-teal-700 dark:text-teal-300 underline decoration-dotted">
              Mover al {weekday(better.date)}
            </button>
          )}
        </div>
      )}

      <WeatherSource source={source} className="mt-2" />
    </div>
  );
}
