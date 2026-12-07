// Lenguaje visual compartido por los bloques de la portada (Hoy): tonos, escalas
// de estado y formateadores. Sin componentes: solo constantes y funciones puras.
import { COLORS } from '../../lib/palette';

export const DASH = '—';

// Zonas de Karvonen con los colores de la vista de Zonas: el mismo reparto no
// puede cambiar de pinta según dónde se mire.
export const ZONES = [
  { name: 'Z1', role: 'Recuperación', color: COLORS.inkFaint },
  { name: 'Z2', role: 'Base',         color: '#38bdf8' },
  { name: 'Z3', role: 'Aeróbico',     color: '#4ade80' },
  { name: 'Z4', role: 'Umbral',       color: '#fb923c' },
  { name: 'Z5', role: 'VO2max',       color: COLORS.riskLight },
];

export const VERDICT = {
  ok:   { label: 'Cumples el 80/20.', cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' },
  gray: { label: 'Demasiado tiempo en zona gris.', cls: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300' },
  low:  { label: 'Falta trabajo de calidad.', cls: 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300' },
  mod:  { label: 'Reparto mixto.', cls: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300' },
};

export const WEEKDAYS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
export const DISPLAY = "font-['Inter',sans-serif] tracking-[-0.02em]";
// Respuesta física de los botones: transición, hundirse al pulsar y foco visible.
export const PRESS = 'transition-all duration-200 active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';

export const TONE = {
  emerald: { icon: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400', stroke: COLORS.good, text: 'text-emerald-600 dark:text-emerald-400', pill: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' },
  blue:    { icon: 'bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400',             stroke: '#4ea7fc', text: 'text-blue-600 dark:text-blue-400',       pill: 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300' },
  orange:  { icon: 'bg-orange-50 text-orange-600 dark:bg-orange-950/60 dark:text-orange-400',     stroke: '#f97316', text: 'text-orange-600 dark:text-orange-400',   pill: 'bg-orange-50 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300' },
  amber:   { icon: 'bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400',         stroke: COLORS.caution, text: 'text-amber-600 dark:text-amber-400',     pill: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300' },
  rose:    { icon: 'bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400',             stroke: COLORS.risk, text: 'text-rose-600 dark:text-rose-400',       pill: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300' },
  slate:   { icon: 'bg-slate-100 text-slate-500 dark:bg-white/[0.06] dark:text-white/55',           stroke: COLORS.inkFaint, text: 'text-slate-500',                         pill: 'bg-slate-100 text-slate-500 dark:bg-white/[0.06] dark:text-white/55' },
};

// Tonos de las señales sobre el fondo oscuro de la cabecera.
export const HERO_TEXT = {
  emerald: 'text-emerald-600 dark:text-emerald-400',
  blue:    'text-sky-600 dark:text-sky-400',
  amber:   'text-amber-600 dark:text-amber-400',
  orange:  'text-orange-600 dark:text-orange-400',
  rose:    'text-rose-600 dark:text-rose-400',
  slate:   'text-[#8a8f98]',
};

/** Tono de una nota de readiness (0-100), con los cortes del anillo. */
export const readinessToneOf = (score) => (score == null ? 'slate'
  : score >= 80 ? 'emerald'
  : score >= 62 ? 'blue'
  : score >= 45 ? 'amber'
  : 'rose');

// ── Escalas de estado ────────────────────────────────────────────────────────
// Cada cifra de estado se pinta sobre SU escala, con los cortes que ya usa la
// app: readiness (athleteContext), TSB (formZone), ACWR (acwrZone) y los de las
// señales del wearable que la portada llevaba en sus tonos.
export const C_GOOD = COLORS.good, C_WARN = COLORS.caution, C_BAD = COLORS.risk, C_FRESH = '#38bdf8', C_TRANS = '#a78bfa';

export const TSB_BANDS = [
  { key: 'overloaded', to: -20,      color: C_BAD },
  { key: 'loaded',     to: -10,      color: C_WARN },
  { key: 'optimal',    to: 5,        color: C_GOOD },
  { key: 'fresh',      to: 15,       color: C_FRESH },
  { key: 'transition', to: Infinity, color: C_TRANS },
];
export const ACWR_BANDS = [
  { key: 'underload', to: 0.8,      color: C_FRESH },
  { key: 'optimal',   to: 1.3,      color: C_GOOD },
  { key: 'caution',   to: 1.5,      color: C_WARN },
  { key: 'danger',    to: Infinity, color: C_BAD },
];
export const ACWR_INFO = {
  underload: 'Semana por debajo de tu carga habitual.',
  optimal:   'La carga aguda acompaña a la crónica: progresión sana.',
  caution:   'Estás cargando más rápido de lo habitual.',
  danger:    'Subida brusca frente a tu base: riesgo de lesión.',
};
export const bandColor = (bands, v) => (v == null || !Number.isFinite(v) ? COLORS.inkFaint : (bands.find(b => v <= b.to) ?? bands[bands.length - 1]).color);

export const fmtSigned = (v, digits = 1) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(digits).replace('.', ',')}`;
export const fmtDec = (v, digits = 1) => (v == null || !Number.isFinite(v) ? DASH : v.toFixed(digits).replace('.', ','));

export const hoursStr = (sec) => {
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return h ? `${h} h ${String(m).padStart(2, '0')}′` : `${m}′`;
};

// Path de sparkline a partir de una serie de valores reales (nulls incluidos).
export const sparkPath = (values, { w = 100, h = 24, pad = 3 } = {}) => {
  const pts = (values || []).map((v, i) => [i, v]).filter(([, v]) => v != null && Number.isFinite(v));
  if (pts.length < 2) return null;
  const vals = pts.map(([, v]) => v);
  const min = Math.min(...vals), max = Math.max(...vals);
  const span = max - min || 1;
  const n = (values || []).length - 1 || 1;
  return pts
    .map(([i, v], k) => {
      const x = (i / n) * w;
      const y = h - pad - ((v - min) / span) * (h - pad * 2);
      return `${k === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
};

