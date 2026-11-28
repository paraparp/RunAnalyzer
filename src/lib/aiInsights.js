// Lógica pura de AI Insights: parsing/validación de la respuesta del modelo,
// formateadores y derivación de badges. Sin React ni side-effects → testeable.

// ── Tipos de actividad ───────────────────────────────────────────────────────
// OJO: estos tipos son un criterio de PRESENTACIÓN (qué actividades muestran
// ritmo min/km en la UI), por eso incluyen Walk/Hike. El criterio CIENTÍFICO de
// "carrera" para el análisis (athleteContext.js → isRunning) es más estricto
// (solo Run/TrailRun/VirtualRun): no unificar sin revisar ambos usos.
import { formatPaceFromMinPerKm } from './timeFormat.js';

export const RUN_TYPES = ['Run', 'TrailRun', 'VirtualRun', 'Walk', 'Hike'];
export const RIDE_TYPES = ['Ride', 'VirtualRide'];

export const activityEmoji = (type) => {
  if (type === 'Ride' || type === 'VirtualRide') return '🚴';
  if (type === 'Run' || type === 'TrailRun' || type === 'VirtualRun') return '🏃';
  if (type === 'Swim') return '🏊';
  if (type === 'Walk' || type === 'Hike') return '🚶';
  if (type === 'WeightTraining') return '🏋️';
  if (type === 'Yoga') return '🧘';
  return '👟';
};

// ── Formateadores ────────────────────────────────────────────────────────────
// min/km → "M:SS" (redondeo por segundos totales: evita resultados tipo "5:60")
export const paceStr = (minPerKm) => formatPaceFromMinPerKm(minPerKm);

export const formatTs = (ts) => {
  if (!ts) return null;
  const d = new Date(ts);
  const now = new Date();
  const diffMin = Math.round((now - d) / 60000);
  if (diffMin < 2) return 'ahora mismo';
  if (diffMin < 60) return `hace ${diffMin} min`;
  const diffH = Math.round(diffMin / 60);
  if (diffH < 24) return `hace ${diffH}h`;
  return d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
};

// Frescura de datos con granularidad de día completo
export const formatDataDate = (input) => {
  if (!input) return null;
  const d = new Date(input);
  if (isNaN(d)) return null;
  const day0 = (x) => { const c = new Date(x); c.setHours(0, 0, 0, 0); return c.getTime(); };
  const days = Math.round((day0(new Date()) - day0(d)) / 86400000);
  if (days <= 0) return 'hoy';
  if (days === 1) return 'ayer';
  if (days < 7) return `hace ${days}d`;
  return d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
};

// ── Salida estructurada (esquema coachInsights) ─────────────────────────────
// El modelo devuelve un objeto validado por Zod en servidor; aquí se convierte
// a los bloques de texto + metadatos que consume la UI (misma forma que el
// antiguo protocolo "|||", así caché, seed del chat y componentes no cambian).
// Algunos modelos (Groq gpt-oss) dan la zona pero omiten fcMin/fcMax: se
// completan con los límites Karvonen de esa zona, los mismos que recibe el
// prompt, así que no se inventa nada. Muta `sesion` para que la validación de
// coherencia vea el rango completado.
export const fillSessionHr = (obj, zones) => {
  const s = obj?.sesion;
  const z = s?.zona && zones?.[Math.round(s.zona) - 1];
  if (!z) return obj;
  if (s.fcMin == null && z.lo) s.fcMin = z.lo;
  if (s.fcMax == null && z.hi) s.fcMax = z.hi;
  return obj;
};

export const coachObjectToBlocks = (obj) => {
  if (!obj || !Array.isArray(obj.diagnostico) || !Array.isArray(obj.tendencia)) return null;
  const join = (arr) => (Array.isArray(arr) ? arr.map(s => String(s).trim()).filter(Boolean).join('\n') : '');
  const cur = join(obj.diagnostico);
  const trend = join(obj.tendencia);
  // Respuesta aceptable: al menos diagnóstico + tendencia con contenido real.
  if (cur.length < 15 || trend.length < 15) return null;
  const s = obj.sesion ?? {};
  const hr = s.fcMin && s.fcMax ? ` · ${Math.round(s.fcMin)}-${Math.round(s.fcMax)} ppm`
    : s.fcMax ? ` · <${Math.round(s.fcMax)} ppm` : '';
  const zona = s.zona ? `Zona ${Math.round(s.zona)}${hr}` : null;
  return {
    cur,
    trend,
    nextWork: join(s.instrucciones),
    lastWork: join(obj.ultimoEntreno),
    meta: {
      estado: obj.estado ?? null,
      tendencia: obj.tendenciaClave ?? null,
      sesion: { tipo: s.tipo ?? null, distancia: s.distancia ?? null, ritmo: s.ritmo ?? null, zona, structured_workout: Array.isArray(s.structured_workout) ? s.structured_workout : null },
    },
  };
};

// Validación post-hoc de la prescripción contra la ciencia calculada (sci):
// el prompt exige estas reglas pero nada las garantizaba al recibir la
// respuesta. Devuelve avisos legibles para el atleta ([] si todo es coherente).
const EASY_TYPES = /regen|aer[oó]bico/i;
export const coachCoherenceWarnings = (obj, sci) => {
  const warns = [];
  const s = obj?.sesion;
  if (!s) return warns;
  if (s.fcMin && s.fcMax && s.fcMin >= s.fcMax) {
    warns.push('El rango de FC propuesto está invertido; ignóralo y guíate por la zona.');
  }
  if (sci?.fcmax && s.fcMax && s.fcMax > sci.fcmax) {
    warns.push(`El tope de FC propuesto (${Math.round(s.fcMax)} ppm) supera tu FCmax estimada (${sci.fcmax} ppm).`);
  }
  // Techo del volumen fácil: el fin de Z2 de Karvonen, que es el mismo número
  // que el prompt le da al coach. Con LT1 el validador avisaba de sesiones que
  // cumplían el prompt al pie de la letra. LT1 queda de respaldo.
  const easyCeil = sci?.zones?.[1]?.hi ?? sci?.lt?.lt1Hr ?? null;
  if (easyCeil && s.fcMax && s.tipo && EASY_TYPES.test(s.tipo) && s.fcMax > easyCeil + 3) {
    warns.push(`Sesión fácil con tope ${Math.round(s.fcMax)} ppm por encima del techo de tu volumen fácil (${easyCeil} ppm, fin de Z2): mantente por debajo del umbral aeróbico.`);
  }
  return warns;
};

const metaStr = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

// ── Workout parser para el ticket de prescripción ────────────────────────────
// Prioridad: 1) metadatos JSON del BLOQUE 5, 2) primer bullet con plantilla
// fija del BLOQUE 3 (**Tipo** · **X-Y km** · **M:SS-M:SS min/km** · **Zona N · ppm**),
// 3) heurísticas laxas sobre todo el texto (modelos que no respetan formato).
export const parseWorkout = (text, meta) => {
  if (!text && !meta?.sesion) return null;

  const result = { type: null, distance: null, pace: null, hrZone: null };

  const s = meta?.sesion;
  if (s) {
    result.type = metaStr(s.tipo);
    result.distance = metaStr(s.distancia);
    result.pace = metaStr(s.ritmo);
    result.hrZone = metaStr(s.zona);
  }

  const allFilled = result.type && result.distance && result.pace && result.hrZone;

  if (text && !allFilled) {
    // ── Plantilla estructurada: línea con ≥2 separadores " · " y unidades
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
    const ticketLine = lines.find(l => {
      const sepCount = (l.match(/·/g) || []).length;
      return sepCount >= 2 && /km/i.test(l) && /(ppm|zona)/i.test(l);
    });

    const stripBold = (str) => str.replace(/\*\*/g, '').trim();

    if (ticketLine) {
      const clean = ticketLine.replace(/^[-•*▸]\s*/, '');
      const fields = clean.split('·').map(f => stripBold(f));

      const TYPES = /(Regenerativo|Aeróbico base|Aerobico base|Tempo|Intervalos|Series|Rodaje largo|Fartlek|Base)/i;

      for (const f of fields) {
        if (!result.type && TYPES.test(f)) {
          result.type = f.match(TYPES)[1];
          continue;
        }
        if (!result.distance) {
          const dm = f.match(/[0-9]+(?:[.,][0-9]+)?(?:\s*-\s*[0-9]+(?:[.,][0-9]+)?)?\s*k?m\b/i);
          if (dm) { result.distance = dm[0].replace(/\s+/g, ' ').trim(); continue; }
        }
        if (!result.pace) {
          const pm = f.match(/[0-9]+:[0-9]{2}(?:\s*-\s*[0-9]+:[0-9]{2})?\s*(?:min\/km)?/i);
          if (pm && /min\/km|:/.test(f)) { result.pace = pm[0].replace(/\s+/g, ' ').trim(); continue; }
        }
        if (!result.hrZone) {
          const zm = f.match(/Zona\s*\d+(?:\s*·?\s*[0-9]+-[0-9]+\s*ppm)?/i)
            || f.match(/[0-9]+-[0-9]+\s*ppm/i);
          if (zm) { result.hrZone = zm[0].replace(/\s+/g, ' ').trim(); continue; }
        }
      }
      // La zona lleva el separador "·" dentro ("Zona 3 · 158-168 ppm"), así
      // que el split la parte en dos campos y se pierden los ppm: se recompone
      // desde la línea completa si falta o quedó sin rango de pulsaciones.
      if (!result.hrZone || !/ppm/i.test(result.hrZone)) {
        const zAll = clean.match(/Zona\s*\d+(?:\s*·?\s*[0-9]+-[0-9]+\s*ppm)?/i);
        if (zAll) result.hrZone = zAll[0].replace(/\s+/g, ' ').trim();
      }
    }

    // ── Fallback heurístico sobre todo el texto para campos que falten
    if (!result.type) {
      const tm = text.match(/\*\*(Regenerativo|Aeróbico base|Tempo|Intervalos|Rodaje largo|Fartlek|Series|Base)\*\*/i)
        || text.match(/(Regenerativo|Aeróbico base|Tempo|Intervalos|Rodaje largo|Fartlek|Series|Base)/i);
      if (tm) result.type = tm[1];
    }
    if (!result.distance) {
      const dm = text.match(/\*\*([0-9]+(?:[.,][0-9]+)?(?:\s*-\s*[0-9]+(?:[.,][0-9]+)?)?\s*k?m)\*\*/i)
        || text.match(/([0-9]+(?:[.,][0-9]+)?(?:\s*-\s*[0-9]+(?:[.,][0-9]+)?)?\s*km)\b/i);
      if (dm) result.distance = dm[1].replace(/\s+/g, ' ').trim();
    }
    if (!result.pace) {
      const pm = text.match(/\*\*([0-9]+:[0-9]{2}(?:\s*-\s*[0-9]+:[0-9]{2})?\s*min\/km)\*\*/i)
        || text.match(/([0-9]+:[0-9]{2}(?:\s*-\s*[0-9]+:[0-9]{2})?\s*min\/km)/i)
        || text.match(/([0-9]+:[0-9]{2}(?:\s*-\s*[0-9]+:[0-9]{2}))/i);
      if (pm) result.pace = pm[1].replace(/\s+/g, ' ').trim();
    }
    if (!result.hrZone) {
      const hm = text.match(/\*\*(Zona \d+(?:\s*·\s*[0-9]+-[0-9]+\s*ppm)?)\*\*/i)
        || text.match(/(Zona \d+\s*·?\s*[0-9]+-[0-9]+\s*ppm)/i)
        || text.match(/(Zona \d+)/i)
        || text.match(/([0-9]+-[0-9]+\s*ppm)/i);
      if (hm) result.hrZone = hm[1].replace(/\s+/g, ' ').trim();
    }
  }

  return {
    type: result.type || 'Base Aeróbica',
    distance: result.distance,
    pace: result.pace,
    hrZone: result.hrZone,
  };
};

// ── Badges de estado/tendencia ───────────────────────────────────────────────
// Prioridad: metadatos JSON del modelo; si faltan, heurística por keywords.
const META_STATUS = {
  recuperado: 'recuperado',
  fatigado: 'fatiga',
  sobreentrenado: 'sobreentrenamiento',
  en_forma: 'forma',
  adaptativo: 'adaptativo',
};

export const deriveStatusKey = (cur, meta) => {
  const fromMeta = META_STATUS[metaStr(meta?.estado)?.toLowerCase()];
  if (fromMeta) return fromMeta;
  if (!cur) return null;
  const text = cur.toLowerCase();
  if (text.includes('fatig') || text.includes('cansad')) return 'fatiga';
  if (text.includes('recuperad') || text.includes('estable')) return 'recuperado';
  if (text.includes('sobreentren')) return 'sobreentrenamiento';
  if (text.includes('forma') || text.includes('óptim') || text.includes('fuerte')) return 'forma';
  return 'adaptativo';
};

const META_TREND = ['progresion', 'estable', 'riesgo', 'estacional'];

export const deriveTrendKey = (trend, meta) => {
  const fromMeta = metaStr(meta?.tendencia)?.toLowerCase();
  if (META_TREND.includes(fromMeta)) return fromMeta;
  if (!trend) return null;
  const text = trend.toLowerCase();
  const negated = /interrump|estanc|meseta|estabil|caíd|caid|pérdida|perdida|insuficien|frena|detien/.test(text);
  if (text.includes('lesi') || text.includes('dolor') || text.includes('riesgo')) return 'riesgo';
  if (text.includes('estanc') || text.includes('meseta') || text.includes('estabil') || text.includes('interrump') || text.includes('insuficien')) return 'estable';
  if ((text.includes('progres') || text.includes('mejor')) && !negated) return 'progresion';
  return 'estacional';
};

// ── Badges del diagnóstico y de la tendencia (clave: deriveStatusKey / deriveTrendKey) ──
export const CUR_BADGES = {
  fatiga: { text: 'Fatiga', color: 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/20 dark:text-orange-400 dark:border-orange-900/50' },
  recuperado: { text: 'Recuperado', color: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/20 dark:text-emerald-400 dark:border-emerald-900/50' },
  sobreentrenamiento: { text: 'Sobreentrenamiento', color: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/20 dark:text-rose-400 dark:border-rose-900/50' },
  forma: { text: 'En Forma', color: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/20 dark:text-blue-400 dark:border-blue-900/50' },
  adaptativo: { text: 'Adaptativo', color: 'bg-slate-50 text-slate-600 border-slate-200 dark:bg-white/[0.06] dark:text-white/75 dark:border-white/10' },
};

export const TREND_BADGES = {
  riesgo: { text: 'Riesgo Lesión', color: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/20 dark:text-rose-400 dark:border-rose-900/50' },
  estable: { text: 'Estable', color: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/20 dark:text-amber-400 dark:border-amber-900/50' },
  progresion: { text: 'Progresión', color: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/20 dark:text-emerald-400 dark:border-emerald-900/50' },
  estacional: { text: 'Estacional', color: 'bg-slate-50 text-slate-600 border-slate-200 dark:bg-white/[0.06] dark:text-white/75 dark:border-white/10' },
};
