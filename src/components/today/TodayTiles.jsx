// Piezas pequeñas de la portada: señal de la cabecera, tarjeta de carga y sus
// filas, reparto por zonas y el botón de "Preguntar al coach".
import { ArrowPathIcon, ChatBubbleLeftRightIcon } from '@heroicons/react/24/outline';
import { POLARIZED_TARGETS } from '../../lib/hrZones';
import { HERO_TEXT, TONE, ZONES, hoursStr } from './todayTheme';

// Una señal del readiness en la cabecera: valor, lectura contra su referencia
// y su tendencia (sparkline real) o su nivel (barra).
// Con `onClick` la tarjeta es un botón que lleva al gráfico de esa señal.
export function HeroSignal({ label, value, unit, note, tone = 'slate', spark, bar, onClick, part, weekLow }) {
  const stroke = (TONE[tone] ?? TONE.slate).stroke;
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      {...(onClick ? { type: 'button', onClick, title: `Ver el gráfico de ${label}` } : {})}
      className={`card rounded-lg px-3.5 py-3 flex flex-col gap-1 min-w-0 text-left transition-colors duration-100 hover:border-[#d0d3d9] dark:hover:border-[#34343a]${onClick ? ' cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600/60' : ''}`}
    >
      <div className="flex items-center gap-1.5">
        <span className="text-xs text-[#62666d] dark:text-[#8a8f98] truncate">{label}</span>
        {weekLow && <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400 whitespace-nowrap" title="La media de los últimos 7 días está peor que la del último mes">↓ semana</span>}
      </div>
      <div className="flex items-baseline gap-1">
        <span className="text-xl font-semibold tracking-[-0.02em] text-[#1b1c1f] dark:text-[#f7f8f8] tabular-nums leading-none">{value}</span>
        <span className="text-xs text-[#8a8f98]">{unit}</span>
        {part && (
          <span className="ml-auto text-[11px] text-[#8a8f98] tabular-nums whitespace-nowrap" title={`Aporta ${part.points} puntos con un peso del ${Math.round(part.weight * 100)} %${part.ref ? ` · ${part.ref}` : ''}`}>
            {part.points} pts
          </span>
        )}
      </div>
      <span className={`text-xs font-medium truncate ${HERO_TEXT[tone] ?? HERO_TEXT.slate}`}>{note}</span>
      {spark ? (
        <svg className="w-full h-3.5 mt-0.5" preserveAspectRatio="none" viewBox="0 0 100 24">
          <path d={spark} fill="none" stroke={stroke} strokeLinecap="round" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        </svg>
      ) : bar != null ? (
        <div className="h-1 my-[5px] rounded-full bg-[#e6e7ea] dark:bg-[#23252a] overflow-hidden">
          <div className="h-full rounded-full" style={{ width: `${bar}%`, background: stroke }} />
        </div>
      ) : <div className="h-3.5 mt-0.5" />}
    </Tag>
  );
}

// Una cifra de carga como tarjeta, con la anatomía de las señales del readiness:
// icono y etiqueta, punto de estado, valor, lectura en color y su gráfico.
// La tarjeta entera lleva al detalle; la explicación va en el title.
export function LoadTile({ label, value, unit, note, color, tip, onClick, className = '', children }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      {...(onClick ? { type: 'button', onClick } : {})}
      title={tip}
      className={`${className} group card px-4 py-3.5 rounded-lg flex flex-col gap-1.5 min-w-0 text-left ${onClick ? 'cursor-pointer' : ''} transition-colors duration-100 hover:border-[#d0d3d9] dark:hover:border-[#34343a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600/60`}
    >
      <div className="flex items-center gap-1.5 w-full">
        <span className="text-[13px] text-[#62666d] dark:text-[#8a8f98] truncate">{label}</span>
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
        <span className="text-[26px] font-semibold text-[#1b1c1f] dark:text-[#f7f8f8] tabular-nums leading-none tracking-[-0.03em]">{value}</span>
        {unit && <span className="text-xs text-[#8a8f98]">{unit}</span>}
      </div>
      <span className="text-xs font-medium truncate w-full" style={{ color }}>{note}</span>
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
      className="grid grid-cols-[4.75rem_minmax(0,1fr)] items-center gap-3 w-full [&:not(:first-child)]:pt-2.5 min-w-0 text-left rounded-md cursor-pointer -mx-1.5 px-1.5 py-1.5 transition-colors hover:bg-[#1b1c1f]/[0.04] dark:hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600/60"
    >
      <div className="flex flex-col gap-1 min-w-0">
        <span className="text-xs text-[#8a8f98] truncate">{label}</span>
        <span className="text-[22px] font-semibold text-[#1b1c1f] dark:text-[#f7f8f8] tabular-nums leading-none tracking-[-0.03em]">{value}</span>
        <span className="text-xs font-medium truncate" style={{ color }}>{note}</span>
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
        <div className="h-2 w-full rounded-full overflow-hidden flex gap-[2px] bg-[#e6e7ea] dark:bg-[#23252a]">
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
export function AskChatBtn({ onAsk, focus, label = 'Preguntar al coach' }) {
  if (!onAsk) return null;
  return (
    <button
      type="button"
      onClick={() => onAsk(focus)}
      title="Ampliar este análisis en el chat de IA"
      className="btn-ghost h-6 px-1.5 text-xs"
    >
      <ChatBubbleLeftRightIcon className="w-3.5 h-3.5" />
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
      className="btn mt-1"
    >
      <ArrowPathIcon className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
      {busy ? 'Sincronizando…' : 'Sincronizar ahora'}
    </button>
  );
}
