// Piezas pequeñas de la portada: señal de la cabecera, tarjeta de carga y sus
// filas, reparto por zonas y el botón de "Preguntar al coach".
import { ArrowPathIcon, ChatBubbleLeftRightIcon } from '@heroicons/react/24/outline';
import { POLARIZED_TARGETS } from '../../lib/hrZones';
import { HERO_TEXT, PRESS, TONE, ZONES, hoursStr } from './todayTheme';

// Una señal del readiness en la cabecera: valor, lectura contra su referencia
// y su tendencia (sparkline real) o su nivel (barra).
// Con `onClick` la tarjeta es un botón que lleva al gráfico de esa señal.
export function HeroSignal({ icon, label, value, unit, note, tone = 'slate', spark, bar, onClick, part, weekLow }) {
  const stroke = (TONE[tone] ?? TONE.slate).stroke;
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      {...(onClick ? { type: 'button', onClick, title: `Ver el gráfico de ${label}` } : {})}
      className={`px-3 py-2 rounded bg-white/[0.06] border border-white/10 flex flex-col gap-0.5 min-w-0 text-left transition-colors duration-200 hover:bg-white/[0.09] hover:border-white/20${onClick ? ' cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40' : ''}`}
    >
      <div className="flex items-center gap-1.5">
        <span className="material-symbols-outlined text-[16px] text-white/50">{icon}</span>
        <span className="text-label font-bold uppercase text-white/50 truncate">{label}</span>
        {weekLow && <span className="text-[10px] font-bold text-amber-300/90 whitespace-nowrap" title="La media de los últimos 7 días está peor que la del último mes">↓ semana</span>}
        <span className="ml-auto w-2 h-2 rounded-full shrink-0" style={{ background: stroke, boxShadow: `0 0 8px ${stroke}` }} />
      </div>
      <div className="flex items-baseline gap-1">
        <span className="text-xl font-black text-white tabular-nums leading-none">{value}</span>
        <span className="text-xs text-white/40 font-semibold">{unit}</span>
        {part && (
          <span className="ml-auto text-[11px] font-bold text-white/45 tabular-nums" title={`Aporta ${part.points} puntos con un peso del ${Math.round(part.weight * 100)} %${part.ref ? ` · ${part.ref}` : ''}`}>
            {part.points} pts · {Math.round(part.weight * 100)}%
          </span>
        )}
      </div>
      <span className={`text-xs font-bold truncate ${HERO_TEXT[tone] ?? HERO_TEXT.slate}`}>{note}</span>
      {spark ? (
        <svg className="w-full h-3.5 mt-0.5" preserveAspectRatio="none" viewBox="0 0 100 24">
          <path d={spark} fill="none" stroke={stroke} strokeLinecap="round" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        </svg>
      ) : bar != null ? (
        <div className="h-1.5 my-[4px] rounded-full bg-white/10 overflow-hidden">
          <div className="h-full rounded-full" style={{ width: `${bar}%`, background: stroke }} />
        </div>
      ) : <div className="h-3.5 mt-0.5" />}
    </Tag>
  );
}

// Una cifra de carga como tarjeta, con la anatomía de las señales del readiness:
// icono y etiqueta, punto de estado, valor, lectura en color y su gráfico.
// La tarjeta entera lleva al detalle; la explicación va en el title.
export function LoadTile({ icon, label, value, unit, note, color, tip, onClick, className = '', children }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      {...(onClick ? { type: 'button', onClick } : {})}
      title={tip}
      className={`${className} group px-4 py-3.5 rounded border border-slate-200/80 bg-gradient-to-b from-white to-slate-50 shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col gap-1.5 min-w-0 text-left ${onClick ? 'cursor-pointer' : ''} transition-colors duration-200 hover:border-slate-300 hover:shadow-[0_4px_14px_-6px_rgba(15,23,42,0.18)] dark:border-white/10 dark:from-white/[0.05] dark:to-white/[0.02] dark:shadow-none dark:hover:bg-white/[0.05] dark:hover:border-white/25 ${PRESS}`}
    >
      <div className="flex items-center gap-1.5 w-full">
        <span className="material-symbols-outlined text-[16px] text-slate-400">{icon}</span>
        <span className="text-label font-bold uppercase text-slate-500 dark:text-white/50 truncate">{label}</span>
        <span className="ml-auto w-2 h-2 rounded-full shrink-0" style={{ background: color, boxShadow: `0 0 8px ${color}` }} />
      </div>
      {value !== undefined && <TileFigure value={value} unit={unit} note={note} color={color} />}
      <div className={`${value !== undefined ? 'mt-auto pt-3' : 'flex-1'} w-full flex flex-col gap-1.5`}>{children}</div>
    </Tag>
  );
}

// La cifra de una tarjeta: valor con unidad y su lectura en color.
function TileFigure({ value, unit, note, color }) {
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <div className="flex items-baseline gap-1">
        <span className="text-[26px] font-black text-slate-900 dark:text-white tabular-nums leading-none tracking-tight">{value}</span>
        {unit && <span className="text-xs text-slate-400 font-semibold">{unit}</span>}
      </div>
      <span className="text-xs font-bold truncate w-full" style={{ color }}>{note}</span>
    </div>
  );
}

// Una línea clicable de una tarjeta: la cifra (etiqueta, valor y lectura) al
// inicio y su escala a continuación, alineada con las de las otras líneas.
export function TileRow({ label, value, note, color, tip, onClick, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={tip}
      className="grid grid-cols-[4.75rem_minmax(0,1fr)] items-center gap-3 w-full [&:not(:first-child)]:pt-2.5 min-w-0 text-left rounded cursor-pointer -mx-1.5 px-1.5 py-1.5 transition-colors hover:bg-slate-100/70 dark:hover:bg-white/[0.08] focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500"
    >
      <div className="flex flex-col gap-1 min-w-0">
        <span className="text-[11px] font-semibold text-slate-400 truncate">{label}</span>
        <span className="text-[22px] font-black text-slate-900 dark:text-white tabular-nums leading-none tracking-tight">{value}</span>
        <span className="text-xs font-bold truncate" style={{ color }}>{note}</span>
      </div>
      <div className="flex flex-col gap-1.5 min-w-0">{children}</div>
    </button>
  );
}

// Pie de un gráfico de tarjeta: sus marcas repartidas a lo ancho.
export function TileAxis({ children }) {
  return <div className="flex justify-between gap-1.5 text-[11px] leading-none text-slate-400 tabular-nums">{children}</div>;
}

// Reparto de una ventana en una barra fina: las cinco zonas, su lectura y la
// marca del objetivo de volumen fácil.
export function ZoneBar({ label, mix }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-2 text-[11px]">
        <span className="text-slate-500">{label}</span>
        {mix.hasData ? (
          <span className="text-slate-500 tabular-nums">
            <b className="text-slate-900 dark:text-white">{Math.round(mix.groups.low)} %</b> fácil en {hoursStr(mix.totalSec)}
          </span>
        ) : (
          <span className="text-slate-400">Sin sesiones con FC</span>
        )}
      </div>
      <div className="relative">
        <div className="h-2.5 w-full rounded-full overflow-hidden flex gap-[2px] bg-slate-200 dark:bg-white/10">
          {mix.hasData && ZONES.map((z, i) => mix.pct[i] > 0 && (
            <div
              key={z.name}
              className="h-full"
              style={{ width: `${mix.pct[i]}%`, background: z.color }}
              title={`${z.name} ${z.role}: ${mix.pct[i]} % (${hoursStr(mix.times[i])})`}
            />
          ))}
        </div>
        <div
          className="absolute -top-1 -bottom-1 w-[2px] rounded bg-slate-900 dark:bg-white"
          style={{ left: `${POLARIZED_TARGETS.low}%` }}
        />
      </div>
    </div>
  );
}

// "Preguntar al coach" sobre un bloque: deja la semilla del contexto y abre el chat.
export function AskChatBtn({ onAsk, focus, label = 'Preguntar al coach', dark = false }) {
  if (!onAsk) return null;
  return (
    <button
      type="button"
      onClick={() => onAsk(focus)}
      title="Ampliar este análisis en el chat de IA"
      className={`shrink-0 inline-flex items-center gap-1.5 text-xs font-semibold rounded cursor-pointer focus-visible:outline-blue-500 ${PRESS} ${dark
        ? 'text-white/70 hover:text-white'
        : 'text-slate-500 hover:text-slate-900 dark:text-white/55 dark:hover:text-white'}`}
    >
      <ChatBubbleLeftRightIcon className="w-4 h-4" />
      {label}
    </button>
  );
}

// Botón "Sincronizar ahora" de los estados vacíos.
export function SyncNowBtn({ onClick, busy }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className={`mt-1 flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-900 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold text-white cursor-pointer focus-visible:outline-blue-500 ${PRESS}`}
    >
      <ArrowPathIcon className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
      {busy ? 'Sincronizando…' : 'Sincronizar ahora'}
    </button>
  );
}
