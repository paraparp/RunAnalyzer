// ============================================================================
// mcp-store — capa de acceso a datos para el servidor MCP.
//
// Lee las filas del usuario en `user_storage` (Supabase) con la SERVICE ROLE key
// (salta RLS; el usuario ya viene resuelto y verificado desde el token OAuth) y
// reproduce el mismo reshape que hace el DataExporter del front, para que Claude
// y ChatGPT reciban exactamente los datos que la app ya expone.
// ============================================================================
import { createClient } from '@supabase/supabase-js';
import { detectMaxHR } from '../../src/lib/hrZones.js';
import { parseTimeToMinutes, formatMinutes, daysUntil } from '../../src/lib/timeFormat.js';
import { detectPlanFormat } from '../../src/lib/planFormat.js';
import { DISTANCE_M, RACE_KEYS, RACE_DISTANCES } from '../../src/lib/raceDistances.js';
import { buildMeanMaxCurve, fitCriticalSpeed, predictTime } from '../../src/lib/criticalSpeed.js';
import { predictRaces, DEFAULT_WINDOW_MONTHS } from '../../src/lib/racePrediction.js';
import { computeSplitDecoupling } from '../../src/lib/decoupling.js';
import { projectPMC } from '../../src/lib/loadProjection.js';
import { durabilityProfile, MIN_PER_CLASS, RECENT_DAYS, BREAKPOINT_PCT } from '../../src/lib/durabilityProfile.js';
import { gapFactor } from '../../src/lib/gap.js';
import { hasStreamGap } from '../../src/lib/streamGap.js';
import { FLAT_EFFORTS_VERSION } from '../../src/lib/flatEfforts.js';
import {
  HR_SOURCES, parseHrSourcePolicy, resolveHrSource, resolveActivityHrSource, matchGarminByStart,
} from '../../src/lib/hrSource.js';
import { hrAtFixedEffort, DEFAULT_WINDOW_MIN } from '../../src/lib/aerobicForm.js';
import { efficiencyMPerBeat } from '../../src/lib/efficiencyFactor.js';
import { athleteEfficiencyModel, normalizedEfficiency } from '../../src/lib/efficiencyModel.js';
import { dayKey } from '../../src/lib/trainingLoad.js';
import { computeCalibratedPMC, OVERRIDES_KEY as HR_OVERRIDES_KEY } from '../../src/lib/loadCalibration.js';
import { sessionHeat } from '../../src/lib/weather.js';
import { runsByDay, workoutActual, weeklyVolume, isRestWorkout } from '../../src/lib/planActuals.js';
import { WORKOUT_CATEGORIES, workoutCategory, lintWorkout } from '../../src/lib/workoutProtocol.js';

const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

let _client = null;
function service() {
  if (_client) return _client;
  if (!url || !serviceKey) {
    throw new Error('Faltan SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY en el servidor');
  }
  _client = createClient(url, serviceKey, { auth: { persistSession: false } });
  return _client;
}

/**
 * Marca un authorization code (por su `jti`) como consumido. La inserción con PK
 * en `jti` es atómica: si ya existía (violación de unicidad 23505) devolvemos
 * false → el code se está reusando (replay) y debe rechazarse.
 */
export async function consumeAuthCode(jti, expUnix) {
  const { error } = await service()
    .from('oauth_used_codes')
    .insert({ jti, expires_at: new Date(expUnix * 1000).toISOString() });
  if (error) {
    if (error.code === '23505') return false; // ya canjeado
    throw new Error(`oauth_used_codes insert: ${error.message}`);
  }
  return true;
}

// Cache de lecturas por (userId, key). `stravaData` pesa varios MB y varias tools lo
// releen (incluso dos veces dentro de la misma request). TTL corto: dedup dentro de
// una request y entre requests rápidas seguidas, sin arrastrar datos rancios.
const _cache = new Map(); // `${userId}:${key}` -> { value, ts }
const CACHE_TTL_MS = 15000;

/** Lee una clave del almacén del usuario y la parsea como JSON (o null). */
export async function readKey(userId, key) {
  const ck = `${userId}:${key}`;
  const hit = _cache.get(ck);
  if (hit && Date.now() - hit.ts < CACHE_TTL_MS) return hit.value;
  if (hit) _cache.delete(ck); // caducado: no dejar crecer el Map sin límite en lambdas calientes
  const { data, error } = await service()
    .from('user_storage')
    .select('value')
    .eq('user_id', userId)
    .eq('key', key)
    .maybeSingle();
  if (error) throw new Error(`user_storage read "${key}": ${error.message}`);
  let value = null;
  if (data?.value) { try { value = JSON.parse(data.value); } catch { value = null; } }
  _cache.set(ck, { value, ts: Date.now() });
  return value;
}

/**
 * Lee una clave de TODOS los usuarios, sin cache: [{ user_id, value }]. Cruza la
 * frontera entre usuarios, así que quien la llame debe haber comprobado el rol.
 */
export async function readKeyAllUsers(key) {
  const { data, error } = await service()
    .from('user_storage')
    .select('user_id,value')
    .eq('key', key);
  if (error) throw new Error(`user_storage read "${key}": ${error.message}`);
  return (data ?? []).map((row) => {
    let value = null;
    if (row.value) { try { value = JSON.parse(row.value); } catch { value = null; } }
    return { user_id: row.user_id, value };
  });
}

/** Invalida la entrada cacheada de una clave (tras escribirla desde otro sitio). */
function invalidateKey(userId, key) {
  _cache.delete(`${userId}:${key}`);
}

/**
 * Lectura saltándose el cache. La usa el sync antes de MEZCLAR y reescribir un
 * blob: partir de una copia de hasta 15 s de antigüedad puede pisar una escritura
 * reciente del front.
 */
export async function readKeyFresh(userId, key) {
  invalidateKey(userId, key);
  return readKey(userId, key);
}

/** Escribe (upsert) una clave del almacén del usuario y refresca el cache local. */
export async function writeKey(userId, key, value) {
  const str = JSON.stringify(value);
  const { error } = await service()
    .from('user_storage')
    .upsert({ user_id: userId, key, value: str, updated_at: new Date().toISOString() },
      { onConflict: 'user_id,key' });
  if (error) throw new Error(`user_storage write "${key}": ${error.message}`);
  _cache.set(`${userId}:${key}`, { value, ts: Date.now() });
}

/** user_id de todos los usuarios que tienen guardada una clave dada (para el cron). */
export async function listUsersWithKey(key) {
  const { data, error } = await service()
    .from('user_storage')
    .select('user_id')
    .eq('key', key);
  if (error) throw new Error(`user_storage list "${key}": ${error.message}`);
  return [...new Set((data || []).map((r) => r.user_id))];
}

// ── Reshape (espejo de DataExporter / flatEfforts) ──────────────────────────
const RUNNING_TYPES = ['Run', 'TrailRun', 'VirtualRun'];
export const isRunning = (a) => RUNNING_TYPES.includes(a.type) || RUNNING_TYPES.includes(a.sport_type);

const round = (n, d = 2) => (n == null ? null : parseFloat(Number(n).toFixed(d)));

export const calcPace = (speed) => {
  if (!speed || speed === 0) return null;
  const pace = 16.6667 / speed;                    // min/km
  const min = Math.floor(pace);
  const sec = Math.floor((pace - min) * 60);
  return `${min}:${sec.toString().padStart(2, '0')}`;
};

/** Resumen ligero de una actividad (para listados). */
export function shapeSummary(a) {
  const running = isRunning(a);
  return {
    id: a.id,
    name: a.name,
    date: a.start_date,
    type: a.type,
    distance_km: round(a.distance / 1000),
    distance_m: a.distance != null ? Math.round(a.distance) : null,
    moving_time_min: round(a.moving_time / 60),
    // Tiempo total de la sesión (puerta a puerta), no solo el que el reloj cuenta como
    // movimiento: en tiradas largas la diferencia llega a 5 min y es una métrica de
    // entrenamiento real (paradas en semáforos, avituallamiento) para maratón.
    elapsed_time_min: round(a.elapsed_time / 60),
    stopped_time_s: a.elapsed_time && a.moving_time
      ? Math.round(a.elapsed_time - a.moving_time) : null,
    ...(running
      ? { pace_per_km: calcPace(a.average_speed) }
      : { speed_kmh: round((a.average_speed || 0) * 3.6, 1) }),
    avg_hr: a.average_heartrate ?? null,
    max_hr: a.max_heartrate ?? null,
    // Nunca null: sin Garmin correlacionado el origen es desconocido, no "sin banda".
    hr_source: hrOf(a).hr_source,                 // 'strap' | 'wrist' | 'unknown'
    hr_source_origin: hrOf(a).hr_source_origin,   // sensors | cutoff | missing
    elevation_gain_m: a.total_elevation_gain ?? null,
    has_laps: !!(a.laps && a.laps.length),
    has_garmin: !!a._garmin, // hay running dynamics de la banda correlacionados
  };
}

/** Lap real del reloj (garmin) con ritmo/GAP formateados. */
const shapeGarminLap = (l) => ({
  lap_index: l.lap_index,
  intensity_type: l.intensity_type,          // INTERVAL / REST / RECOVERY / ACTIVE …
  // distance_km redondeado a 2 decimales implica ±5 m, o sea ±1,7 s/km al derivar el
  // ritmo de un lap corto. El metro entero es el dato bueno para recalcular.
  distance_m: l.distance_m != null ? Math.round(l.distance_m) : null,
  distance_km: round(l.distance_m / 1000, 3),
  duration_s: l.duration_s != null ? round(l.duration_s, 1) : null,
  duration_min: round(l.duration_s / 60),
  pace_per_km: calcPace(l.avg_speed_ms),
  gap_pace_per_km: l.gap_speed_ms ? calcPace(l.gap_speed_ms) : null,
  avg_hr: l.avg_hr ?? null,
  max_hr: l.max_hr ?? null,
  cadence_spm: l.cadence_spm ?? null,  // Garmin: steps/min (ambas piernas)
  avg_power_w: l.avg_power_w ?? null,
  norm_power_w: l.norm_power_w ?? null,
  gct_balance_pct: l.gct_balance_pct ?? null,
  elevation_gain_m: l.elevation_gain_m ?? null,
});

// Los autolaps por km/milla llegan de Garmin con intensity_type "INTERVAL" aunque
// sean un rodaje continuo, lo que hace ese campo inservible para clasificar sesiones.
// Si los laps son de distancia casi uniforme (~1 km o ~1 milla) los marcamos como
// autolaps para que un agente sepa que intensity_type no refleja estructura real.
function shapeGarminLaps(laps) {
  const ds = laps.map((l) => l.distance_m).filter((v) => typeof v === 'number' && v > 0);
  let autolap = false;
  if (ds.length >= 3) {
    const sorted = [...ds].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] || 0;
    const near = (t) => median > 0 && Math.abs(median - t) / t <= 0.03;
    const uniform = ds.filter((v) => Math.abs(v - median) / median <= 0.05).length / ds.length;
    if (uniform >= 0.7 && (near(1000) || near(1609))) autolap = true;
  }
  return laps.map((l) => ({ ...shapeGarminLap(l), is_autolap: autolap }));
}

// ── Calor: penalización recalculada en lectura ──────────────────────────────
// La penalización por WBGT se recalcula aquí en vez de servir la del cache por dos
// razones: (1) el cache guarda valores del modelo lineal viejo, que sobreestimaba el
// doble, y rehacer el sync de todo el histórico para corregirlo no compensa; (2) el
// ajuste por intensidad depende de la FC media de la sesión y de la FCmax del atleta,
// que no están disponibles en el momento del sync de Garmin.
//
// Se devuelven las DOS cifras: la de tabla (referencia a intensidad de competición) y
// la de esta sesión. Mezclarlas es justo el error que hacía inservible el número.
function shapeWeather(w, avgHr, hrMax) {
  // El cálculo vive en src/lib/weather.js › sessionHeat, compartido con la vista de
  // sesión del front: aquí solo se redondea y se añade la explicación para el LLM.
  const h = sessionHeat(w, avgHr, hrMax);
  if (!h) return null;
  const r1 = (v) => (v == null ? null : round(v, 1));
  return {
    ...w,
    temp_c: r1(h.temp_c),
    dew_point_c: r1(h.dew_point_c),
    wbgt_c: h.wbgt_c,
    // Cómo se decidió la escala: 'dew_point' (el punto de rocío y la humedad son
    // coherentes con una sola interpretación), 'mixed' (cada lectura venía en una
    // escala distinta: fila vieja del cache) o 'threshold' (respaldo por magnitud,
    // porque faltaba el rocío o las dos interpretaciones empataban).
    unit_source: h.unit_source,
    wbgt_plausible: h.wbgt_plausible,
    heat_penalty_pct: r1(h.heat_penalty_pct),
    heat_penalty_basis: 'intensidad de competición (~90 % FCmax)',
    heat_penalty_session_pct: r1(h.heat_penalty_session_pct),
    intensity_factor: h.intensity_factor != null ? round(h.intensity_factor, 2) : null,
    pct_hr_max: r1(h.pct_hr_max),
    heat_note: !h.wbgt_plausible
      ? `WBGT ${h.wbgt_c} fuera de rango físico: la temperatura de origen (${w.temp_c}) tiene la unidad mal etiquetada y no se puede recuperar. No uses el calor de esta sesión.`
      : h.intensity_factor == null
        ? 'Sin FC media o sin FCmax: solo se puede dar la penalización de tabla, que asume ritmo de competición y sobreestima un rodaje suave.'
        : 'heat_penalty_session_pct es la cifra aplicable a ESTA sesión; heat_penalty_pct es la referencia de tabla a ritmo de competición.',
  };
}

// ── Coherencia cabecera vs laps ─────────────────────────────────────────────
// La cabecera de Strava y la suma de los laps no siempre cuadran (pausas contadas de
// forma distinta, laps recortados): 11,31 km / 59,70 min de cabecera frente a 11,28 km
// / 60,46 min sumando laps son 5 s/km de diferencia, suficiente para invalidar una
// comparación de ritmos. Se avisa cuando la desviación pasa del 1 %.
const CONSISTENCY_TOL_PCT = 1;
function lapConsistency(a) {
  const laps = Array.isArray(a.laps) ? a.laps : [];
  if (!laps.length || !a.distance || !a.moving_time) return null;
  let dist = 0, time = 0;
  for (const l of laps) { dist += l.distance || 0; time += l.moving_time || 0; }
  if (!dist || !time) return null;
  const dPct = ((dist - a.distance) / a.distance) * 100;
  const tPct = ((time - a.moving_time) / a.moving_time) * 100;
  const off = Math.abs(dPct) > CONSISTENCY_TOL_PCT || Math.abs(tPct) > CONSISTENCY_TOL_PCT;
  const paceOf = (d, t) => (d && t ? calcPace(d / t) : null);
  return {
    consistent: !off,
    header: { distance_m: Math.round(a.distance), moving_time_s: a.moving_time, pace_per_km: paceOf(a.distance, a.moving_time) },
    laps_sum: { distance_m: Math.round(dist), moving_time_s: Math.round(time), pace_per_km: paceOf(dist, time), lap_count: laps.length },
    delta: {
      distance_m: Math.round(dist - a.distance),
      moving_time_s: Math.round(time - a.moving_time),
      distance_pct: round(dPct, 2),
      moving_time_pct: round(tPct, 2),
    },
    warning: off
      ? `La suma de los ${laps.length} laps no cuadra con la cabecera (>${CONSISTENCY_TOL_PCT} % de desviación). `
        + 'Los ritmos derivados de una y otra fuente NO son comparables entre sí; elige una y mantenla.'
      : null,
  };
}

// Secciones opcionales de get_activity. Por defecto van todas; con `include` el
// cliente pide solo las que necesita (una actividad completa ~10-12k tokens: la
// polyline y los laps triplicados —garmin.laps/laps/splits_metric— son el grueso).
const FULL_SECTIONS = ['garmin', 'laps', 'splits', 'best_efforts', 'flat_efforts', 'decoupling', 'gap', 'map'];

/**
 * Detalle completo. `include` (array) limita las secciones devueltas; el resumen base
 * (id, nombre, distancia, ritmo, FC…) va siempre. Sin `include` se devuelve todo.
 */
export function shapeFull(a, include = null, { hrMax = null } = {}) {
  const running = isRunning(a);
  const want = Array.isArray(include) && include.length
    ? new Set(include.map((s) => (s === 'splits_metric' ? 'splits' : s === 'polyline' ? 'map' : s)))
    : new Set(FULL_SECTIONS);
  const out = { ...shapeSummary(a) };

  if (want.has('garmin')) {
    out.garmin = a._garmin ? {
      garmin_id: a._garmin.garmin_id,
      hr_source: hrOf(a).hr_source,                                 // banda vs muñeca
      hr_source_origin: hrOf(a).hr_source_origin,                   // cómo se supo
      data_quality: a._garmin.data_quality ?? null,
      dynamics: a._garmin.dynamics,      // cadencia, GCT, oscilación vertical, zancada…
      power: a._garmin.power,            // vatios de carrera
      training: a._garmin.training,      // training effect, carga, VO2max
      // temp, humedad, WBGT y penalización por calor, recalculada al vuelo: el valor
      // cacheado se generó con el modelo lineal antiguo (sobreestimaba ~×2) y el ajuste
      // por intensidad necesita la FC de la sesión, que aquí sí tenemos.
      weather: shapeWeather(a._garmin.weather, a.average_heartrate, hrMax),
      // Los laps reales del reloj pesan mucho (~3k tokens): solo si se piden con
      // include:["laps"]; así "garmin" trae dynamics/power/weather sin arrastrarlos.
      ...(want.has('laps') ? { laps: shapeGarminLaps(a._garmin.laps || []) } : {}),
      calories: a._garmin.calories,
      steps: a._garmin.steps,
    } : null;
  }
  out.kudos = a.kudos_count ?? null;
  out.avg_speed_ms = a.average_speed ?? null;
  if (want.has('map')) out.map_polyline = a.map?.summary_polyline ?? null;
  if (want.has('laps')) {
    out.laps = (a.laps || []).map((l) => ({
      lap_index: l.lap_index,
      distance_m: l.distance != null ? Math.round(l.distance) : null,
      distance_km: round(l.distance / 1000, 3),
      moving_time_s: l.moving_time ?? null,
      elapsed_time_s: l.elapsed_time ?? null,
      moving_time_min: round(l.moving_time / 60),
      ...(running ? { pace_per_km: calcPace(l.average_speed) } : { speed_kmh: round((l.average_speed || 0) * 3.6, 1) }),
      avg_hr: l.average_heartrate ?? null,
      max_hr: l.max_heartrate ?? null,
      // Strava da la cadencia de CARRERA por pierna (~90) → x2 para spm de ambas, y así
      // coincide con la de Garmin (~180) en la misma respuesta. En bici NO se dobla:
      // ahí `average_cadence` ya son rpm de biela (doblarlo daba 170 rpm en un lap de 85).
      ...(running
        ? { cadence_spm: l.average_cadence ? round(l.average_cadence * 2, 1) : null }
        : { cadence_rpm: l.average_cadence ?? null }),
      elevation_gain_m: l.total_elevation_gain ?? null, // desnivel POSITIVO del lap
    }));
  }
  if (want.has('splits')) {
    out.splits_metric = (a.splits_metric || []).map((s) => ({
      split: s.split,
      distance_m: s.distance != null ? Math.round(s.distance) : null,
      distance_km: round(s.distance / 1000, 3),
      moving_time_s: s.moving_time ?? null,
      moving_time_min: round(s.moving_time / 60),
      pace_per_km: running ? calcPace(s.average_speed) : undefined,
      elevation_difference_m: s.elevation_difference ?? null, // desnivel NETO del split (puede ser −)
      avg_hr: s.average_heartrate ?? null,
    }));
  }
  if (want.has('best_efforts')) {
    out.best_efforts = (a.best_efforts || []).map((b) => ({
      name: b.name,
      distance_m: b.distance,
      elapsed_time_s: b.elapsed_time,
      moving_time_s: b.moving_time,
    }));
  }
  if (want.has('flat_efforts')) {
    // Se quitan las claves internas del cache (`_v` = versión del algoritmo,
    // `_grade_source` = de dónde salió la pendiente): el consumidor solo debe ver
    // { '1k': {time,distance,elevation,gain,loss}, '2k': {...} }.
    const flat = Object.fromEntries(
      Object.entries(a.flat_efforts ?? {}).filter(([k]) => !k.startsWith('_')),
    );
    out.flat_efforts = a.flat_efforts ? flat : null;
  }
  if (want.has('decoupling')) out.decoupling = computeDecoupling(a); // deriva cardíaca (durabilidad)
  if (want.has('gap')) out.gap = computeGap(a);                      // ritmo ajustado por desnivel
  // Va siempre (es diminuto y su ausencia se leería como "todo cuadra"), aunque no se
  // hayan pedido los laps: precisamente ahí es donde más falta hace el aviso.
  const consistency = lapConsistency(a);
  if (consistency) out.data_consistency = consistency;
  return out;
}

// ── Desacoplamiento / durabilidad (mejor predictor de maratón) ───────────────
// El cálculo vive en src/lib/decoupling.js, compartido con la UI: eran dos
// definiciones distintas —y con el ratio invertido en el front— así que la misma
// sesión daba dos cifras. Aquí se elige la ventana 'durability' (km 5–10 vs
// último 25%, que descarta el calentamiento) y se traduce a la forma MCP: un
// motivo cuando no calcula, en vez de un null mudo que no distingue "roto" de
// "no aplica".
const decoupNull = (reason) => ({ decoupling_pct: null, reason });
const DECOUP_REASONS = {
  no_splits: 'Sin splits por km',
  few_splits: 'Menos de 10 km/splits',
  no_hr_in_windows: 'Sin FC por split en las ventanas comparadas',
};
export function computeDecoupling(a) {
  if (!Array.isArray(a.splits_metric) || !a.splits_metric.length) return decoupNull(DECOUP_REASONS.no_splits);
  // La deriva necesita tiempo para desarrollarse: por debajo de 45 min es ruido.
  if ((a.moving_time || 0) < 2700) return decoupNull('Sesión < 45 min (deriva poco informativa)');

  const d = computeSplitDecoupling(a.splits_metric, { window: 'durability' });
  if (d.pct == null) return decoupNull(DECOUP_REASONS[d.reason] ?? d.reason);
  return {
    decoupling_pct: round(d.pct, 1),
    initial: { window: d.initial.window, avg_hr: round(d.initial.avg_hr, 0), avg_speed_ms: round(d.initial.avg_speed_ms, 3) },
    final: { window: d.final.window, avg_hr: round(d.final.avg_hr, 0), avg_speed_ms: round(d.final.avg_speed_ms, 3) },
  };
}

// ── GAP ──────────────────────────────────────────────────────────────────────
// El modelo (Minetti amortiguado con K_UP/K_DOWN y topes) vive en src/lib/gap.js,
// que es también el que usan la tabla del dashboard y los parciales: así la tool
// MCP y la UI no pueden volver a divergir. Esta era la copia canónica.
//
// DOS RESOLUCIONES DE ENTRADA, no dos modelos:
//
//   1. `stream_gap` — integración muestra a muestra sobre los streams de altitud
//      (`src/lib/streamGap.js`), cacheada por actividad. Es la MEDIDA.
//   2. splits de 1 km — sólo conoce el desnivel NETO de cada km, así que las
//      subidas y bajadas dentro del mismo kilómetro se cancelan antes de entrar al
//      modelo y un km rompepiernas se procesa como llano. Es una COTA INFERIOR.
//
// El respaldo (2) sigue existiendo porque el enriquecido de streams va por backlog:
// una actividad recién sincronizada aún no lo tiene. Cada respuesta dice de cuál
// de los dos viene, y el respaldo publica su `caveat` cuando el desnivel bruto
// delata que se ha perdido oscilación.

/** GAP desde `stream_gap`: el ajuste ya integrado sobre la pendiente instantánea. */
function gapFromStreams(a) {
  const sg = a.stream_gap;
  if (!hasStreamGap(sg)) return null;
  const per_split = (sg.per_km ?? []).map((k) => ({
    split: k.km,
    grade_pct: k.distance_m > 0 ? round((k.net_m / k.distance_m) * 100, 1) : 0,
    gain_m: k.gain_m,
    loss_m: k.loss_m,
    gap_pace: calcPace(k.gap_speed_ms),
  }));
  // La cobertura baja no invalida el número (el agregado ya exige 80%), pero sí
  // conviene decir sobre cuánta sesión se ha medido: el resto eran pausas o huecos.
  const partial = sg.coverage_pct != null && sg.coverage_pct < 97;
  return {
    source: 'computed (Minetti amortiguado K_up=0.5/K_down=0.35, muestra a muestra sobre streams de altitud)',
    gap_pace: calcPace(sg.distance_m / sg.gap_time_s),
    elevation: {
      gain_m: sg.gain_m,                        // D+ real DENTRO del recorrido (con histéresis)
      loss_m: sg.loss_m,                        // D− real, el que el neto por km escondía
      net_m: sg.net_m,
      activity_gain_m: a.total_elevation_gain ?? null,
      grade_source: sg.grade_source,            // grade_smooth (Strava) | altitude (derivada)
      distance_m: sg.distance_m,
    },
    caveat: partial
      ? `Medido sobre el ${sg.coverage_pct}% de la distancia: el resto son pausas o huecos de GPS, `
        + 'que se descartan en vez de repartir su tiempo por el tramo.'
      : null,
    per_split,
  };
}

/** Respaldo por parciales de 1 km, mientras no estén los streams de la actividad. */
function gapFromSplits(a) {
  const splits = a.splits_metric;
  if (!Array.isArray(splits) || !splits.length) return null;
  let dist = 0, gapTime = 0, netElev = 0;
  const per_split = [];
  for (const s of splits) {
    const d = s.distance || 0;
    const sp = s.average_speed || 0;
    if (!d || !sp || d < 500) continue;              // ignora parciales cortos (ruido de pendiente)
    const grade = s.elevation_difference != null ? s.elevation_difference / d : 0;
    const gapSpeed = sp * gapFactor(grade);          // velocidad equivalente en llano
    dist += d; gapTime += d / gapSpeed; netElev += s.elevation_difference || 0;
    per_split.push({ split: s.split, grade_pct: round(grade * 100, 1), gap_pace: calcPace(gapSpeed) });
  }
  if (!dist || !gapTime) return null;
  // Etiquetado explícito: este GAP es cálculo propio (Minetti amortiguado sobre splits
  // por km) y NO coincide con `garmin.laps[].gap_pace` (avgGradeAdjustedSpeed del reloj,
  // modelo distinto y por lap). No mezclar: pueden diferir ~30 s/km en el mismo km.
  //
  // Con el desnivel NETO por split, el sesgo es sistemático y hacia el lado equivocado:
  // en un circuito ondulado el GAP sale casi igual al ritmo real cuando debería salir
  // algo más rápido. Publicamos el desnivel bruto de la actividad frente al neto
  // agregado para que se vea cuánta oscilación se ha perdido, en vez de fingir precisión.
  const gross = a.total_elevation_gain ?? null;
  const rolling = gross != null && Math.abs(netElev) < gross * 0.5;
  return {
    source: 'computed (Minetti amortiguado K_up=0.5/K_down=0.35, por split de 1 km, desnivel neto)',
    gap_pace: calcPace(dist / gapTime),
    elevation: {
      net_m: round(netElev, 0),                 // suma de los desniveles NETOS por split
      activity_gain_m: gross,                   // desnivel POSITIVO acumulado (Strava)
      splits_used: per_split.length,
    },
    // Aviso, no error: con estas dos cifras un agente sabe si puede fiarse del número.
    caveat: rolling
      ? 'Recorrido ondulado (desnivel bruto >> neto): este respaldo trabaja sobre el desnivel neto por km, '
        + 'así que subidas y bajadas dentro del mismo km se cancelan y este GAP INFRAESTIMA el ajuste. '
        + 'Trátalo como cota inferior; el cálculo por streams (muestra a muestra) llega con el enriquecido.'
      : null,
    per_split,
  };
}

/**
 * Ritmo ajustado por desnivel (GAP) agregado y por split. Prefiere la medida por
 * streams; si esa actividad todavía no está enriquecida, cae a los parciales.
 */
export function computeGap(a) {
  return gapFromStreams(a) ?? gapFromSplits(a);
}

// ── Consultas de alto nivel ─────────────────────────────────────────────────
// Compara por fecha de calendario (YYYY-MM-DD) en vez de por Date: `from`/`to` son
// fechas puras y antes se parseaban en hora local mientras que las fechas de
// actividad vienen en UTC, lo que descolocaba los límites según el TZ del server.
function inRange(dateIso, from, to) {
  if (!from && !to) return true;
  const day = String(dateIso).slice(0, 10); // YYYY-MM-DD
  if (from && day < from) return false;
  if (to && day > to) return false;
  return true;
}

// Correlaciona actividades de Garmin con las de Strava por hora de inicio (UTC),
// con tolerancia de ±3 min, y adjunta el registro Garmin como `a._garmin`.
function attachGarmin(stravaList, garminList) {
  const paired = matchGarminByStart(stravaList, garminList);
  for (const a of stravaList) {
    const g = paired.get(a.id);
    if (g) a._garmin = g;
  }
}

// ── Origen de la FC (banda vs muñeca) ───────────────────────────────────────
// Las reglas viven en `src/lib/hrSource.js`, porque el front las aplica igual sobre
// el almacén del navegador. Aquí queda solo lo que depende de Supabase: leer la
// política declarada por el atleta.

async function getHrSourcePolicy(userId) {
  return parseHrSourcePolicy(await readKey(userId, 'hr_strap_since'));
}

/** Aplica la política a la lista cruda de Garmin (no muta lo almacenado). */
function withHrSource(garmin, policy) {
  return garmin.map((g) => ({ ...g, ...resolveHrSource(g, policy) }));
}

/**
 * Origen de FC ya resuelto de una actividad. `getActivities` lo deja en `a._hr`;
 * el respaldo cubre a quien llame a shapeSummary o filterActivities con una
 * actividad suelta, para que degrade al dato de los sensores en vez de volver
 * 'unknown' TODO en silencio.
 */
const hrOf = (a) => a?._hr ?? (HR_SOURCES.has(a?._garmin?.hr_source)
  ? { hr_source: a._garmin.hr_source, hr_source_origin: a._garmin.hr_source_origin ?? 'sensors' }
  : { hr_source: 'unknown', hr_source_origin: 'missing' });

/**
 * Actividades de Strava (reciente primero) con las running dynamics de Garmin
 * ya correlacionadas y adjuntas en `a._garmin` cuando hay coincidencia.
 */
export async function getActivities(userId) {
  const [raw, garminRaw, policy] = await Promise.all([
    readKey(userId, 'stravaData'),
    readKey(userId, 'garmin_activities'),
    getHrSourcePolicy(userId),
  ]);
  const list = Array.isArray(raw) ? raw : raw?.activities;
  if (!Array.isArray(list)) return [];
  const sorted = [...list].sort((a, b) => new Date(b.start_date) - new Date(a.start_date));
  const garmin = Array.isArray(garminRaw) ? garminRaw : garminRaw?.activities;
  if (Array.isArray(garmin) && garmin.length) attachGarmin(sorted, withHrSource(garmin, policy));
  // El origen de FC se resuelve DESPUÉS de correlacionar y para TODA actividad, no
  // solo para las que tienen pareja en Garmin (ver resolveActivityHrSource).
  for (const a of sorted) a._hr = resolveActivityHrSource(a, a._garmin, policy);
  return sorted;
}

/** Lista cruda de actividades de Garmin (garmin_activities) sin correlacionar. */
async function getGarminActivitiesRaw(userId) {
  const [raw, policy] = await Promise.all([
    readKey(userId, 'garmin_activities'),
    getHrSourcePolicy(userId),
  ]);
  const list = Array.isArray(raw) ? raw : raw?.activities;
  return Array.isArray(list) ? withHrSource(list, policy) : [];
}

/** Fila de running dynamics tomando Garmin como fuente (Strava opcional). */
function shapeDynamicsFromGarmin(g, strava = null) {
  const d = g?.dynamics;
  if (!d) return null;
  const speed = g.duration_s && g.distance_m ? g.distance_m / g.duration_s : null;
  return {
    garmin_id: g.garmin_id,
    strava_id: strava?.id ?? null,
    date: strava?.start_date || g.start_time,
    name: strava?.name || g.name,
    distance_km: round((g.distance_m ?? 0) / 1000),
    pace_per_km: speed ? calcPace(speed) : null,
    avg_hr: g.avg_hr ?? strava?.average_heartrate ?? null,
    hr_source: g.hr_source ?? 'unknown',
    hr_source_origin: g.hr_source_origin ?? 'missing',
    cadence_spm: d.cadence_spm ?? null,
    ground_contact_ms: d.ground_contact_ms ?? null,
    gct_balance_pct: d.gct_balance_pct ?? null,
    gct_balance_source: d.gct_balance_source ?? null, // 'laps' si se reconstruyó
    stride_length_cm: d.stride_length_cm ?? null,
    vertical_oscillation_cm: d.vertical_oscillation_cm ?? null,
    vertical_ratio_pct: d.vertical_ratio_pct ?? null,
    avg_power_w: g.power?.avg_w ?? null,
    aerobic_te: g.training?.aerobic_te ?? null,
    anaerobic_te: g.training?.anaerobic_te ?? null,
    training_load: g.training?.training_load ?? null,
    vo2max: g.training?.vo2max ?? null,
  };
}

const DYNAMICS_METRICS = ['cadence_spm', 'ground_contact_ms', 'gct_balance_pct', 'stride_length_cm',
  'vertical_oscillation_cm', 'vertical_ratio_pct', 'avg_power_w', 'aerobic_te', 'anaerobic_te',
  'training_load', 'vo2max'];

// Los calentamientos y vueltas a la calma que el reloj graba sueltos (1-2 km trotando)
// entran en la media con el mismo peso que una tirada de 20 km y la ensucian: cadencia
// baja, GCT alto, zancada corta. Se excluyen por defecto; `min_distance_km: 0` los
// recupera. Los runs excluidos siguen contándose en `_diagnostics`.
const DYNAMICS_MIN_KM = 3;

/**
 * Running dynamics leyendo de `garmin_activities` directamente (la dinámica vive
 * ahí), con Strava como enriquecimiento opcional por hora de inicio. Incluye un
 * bloque `_diagnostics` que localiza en qué capa se rompe si salen cero filas.
 */
export async function listRunningDynamics(userId,
  { from, to, limit = 50, offset = 0, min_distance_km = DYNAMICS_MIN_KM } = {}) {
  const garmin = await getGarminActivitiesRaw(userId);
  const stravaRaw = await readKey(userId, 'stravaData');
  const stravaList = Array.isArray(stravaRaw) ? stravaRaw : (stravaRaw?.activities || []);

  const byMin = new Map();
  for (const s of stravaList) {
    const t = Date.parse(s.start_date);
    if (!Number.isNaN(t)) byMin.set(Math.round(t / 60000), s);
  }
  const runs = garmin.filter((g) => (g.type || '').includes('run'));

  const minKm = Math.max(0, min_distance_km ?? 0);
  let correlated = 0, tooShort = 0;
  const rows = [];
  for (const g of runs) {
    if (g.start_time && !inRange(g.start_time, from, to)) continue;
    if (minKm && (g.distance_m ?? 0) / 1000 < minKm) { tooShort++; continue; }
    let strava = null;
    const t = Date.parse(g.start_time);
    if (!Number.isNaN(t)) {
      const base = Math.round(t / 60000);
      for (let dd = 0; dd <= 3 && !strava; dd++) strava = byMin.get(base + dd) || byMin.get(base - dd) || null;
    }
    const row = shapeDynamicsFromGarmin(g, strava);
    if (!row) continue;
    if (strava) correlated++;
    rows.push(row);
  }
  rows.sort((a, b) => new Date(b.date) - new Date(a.date));

  const avg = (key) => {
    const vals = rows.map((r) => r[key]).filter((v) => typeof v === 'number');
    return vals.length ? Math.round((vals.reduce((s, v) => s + v, 0) / vals.length) * 10) / 10 : null;
  };
  const off = Math.max(0, offset);
  const lim = Math.min(200, Math.max(1, limit));
  return {
    count: rows.length,                                  // total en el rango (ya filtrado)
    offset: off, limit: lim,
    // Las medias se calculan SOLO sobre los runs que pasan min_distance_km, para que un
    // calentamiento suelto de 1,6 km a 7:06 no arrastre la cadencia media hacia abajo.
    min_distance_km: minKm,
    excluded_short_runs: tooShort,
    averages: Object.fromEntries(DYNAMICS_METRICS.map((m) => [m, avg(m)])), // medias sobre el rango filtrado
    runs: rows.slice(off, off + lim),                    // página, para no saturar el contexto
    _diagnostics: {
      garmin_activities_loaded: garmin.length,
      garmin_runs: runs.length,
      runs_excluded_by_min_distance: tooShort,
      runs_with_dynamics: rows.length,
      strava_activities_loaded: stravaList.length,
      strava_correlated: correlated,
      // `garmin_activities` es la MISMA clave que alimenta el bloque `garmin` de
      // get_activity: no hay dos rutas de datos. Si aquí sale 0, get_activity también
      // devuelve garmin:null; si allí ves dinámica, es que la clave se vació después.
      hint:
        garmin.length === 0 ? 'garmin_activities VACÍO en user_storage → vuelve a sincronizar Garmin desde la app. Es la misma clave que usa get_activity, así que ahí también saldrá garmin:null.'
        : runs.length === 0 ? 'Hay actividades Garmin pero ninguna de tipo run → revisa el typeKey en normalizeGarminActivity.'
        : rows.length === 0 ? 'Hay carreras Garmin pero sin bloque dynamics → la banda no lo grabó o normalizeGarminActivity lo pierde.'
        : correlated === 0 ? 'Dynamics OK y ya se muestran; Strava no correlaciona (stravaData desfasado), pero ya no bloquea.'
        : 'ok',
    },
  };
}

export function filterActivities(list, {
  from, to, sport, only_running, min_distance_km, max_distance_km,
  avg_hr_min, avg_hr_max, hr_min, hr_max, flat_only, hr_source,
} = {}) {
  // `avg_hr_min/avg_hr_max` filtran por FC MEDIA. Nombres nuevos para evitar la
  // colisión con el `hr_max` (FCmax del atleta) de detect_threshold_efforts; se
  // aceptan los antiguos hr_min/hr_max por retrocompatibilidad.
  const loHr = avg_hr_min ?? hr_min;
  const hiHr = avg_hr_max ?? hr_max;
  return list.filter((a) => {
    if (!inRange(a.start_date, from, to)) return false;
    if (only_running && !isRunning(a)) return false;
    if (sport && a.type !== sport && a.sport_type !== sport) return false;
    if (hr_source && hrOf(a).hr_source !== hr_source) return false;
    const km = (a.distance || 0) / 1000;
    if (min_distance_km && km < min_distance_km) return false;
    if (max_distance_km && km > max_distance_km) return false;
    // Sin FC media no se puede afirmar que la sesion cumpla NINGUNA de las dos cotas.
    // `null <= hiHr` es true por coercion, asi que un filtro de "FC media por debajo
    // de X" colaba las sesiones sin pulsometro, justo las que no se puede saber.
    if ((loHr || hiHr) && !(a.average_heartrate > 0)) return false;
    if (loHr && !(a.average_heartrate >= loHr)) return false;
    if (hiHr && !(a.average_heartrate <= hiHr)) return false;
    if (flat_only) {
      const gainPerKm = km ? (a.total_elevation_gain || 0) / km : Infinity;
      if (gainPerKm > 10) return false;                // <10 m/km = llano
    }
    return true;
  });
}

export function summarizeActivities(list) {
  const by_type = {};
  let dist = 0, time = 0, elev = 0;
  for (const a of list) {
    by_type[a.type] = (by_type[a.type] || 0) + 1;
    dist += a.distance || 0;
    time += a.moving_time || 0;
    elev += a.total_elevation_gain || 0;
  }
  const dates = list.map((a) => a.start_date).sort();
  return {
    count: list.length,
    total_distance_km: round(dist / 1000, 1),
    total_moving_time_h: round(time / 3600, 1),
    total_elevation_gain_m: Math.round(elev),
    by_type,
    date_range: dates.length ? { first: dates[0], last: dates[dates.length - 1] } : null,
  };
}

/**
 * Agregados combinando Strava y Garmin. Strava es la fuente base; añadimos las
 * actividades de Garmin NO correlacionadas (p.ej. calentamiento/vuelta a la calma
 * registrados sueltos en el reloj) para no infravalorar el volumen semanal. Devuelve
 * el resumen Strava + `garmin_only` (lo que aporta Garmin) + `combined` (total real).
 */
export async function activityStats(userId, args = {}) {
  const all = await getActivities(userId);
  const stravaList = filterActivities(all, args);
  const base = summarizeActivities(stravaList);

  const garmin = await getGarminActivitiesRaw(userId);
  const correlated = new Set(all.filter((a) => a._garmin).map((a) => a._garmin.garmin_id));
  const onlyRun = args.only_running;
  const gOnly = garmin.filter((g) => {
    if (correlated.has(g.garmin_id)) return false;                 // ya cuenta vía Strava
    if (onlyRun && !(g.type || '').includes('run')) return false;
    if (g.start_time && !inRange(g.start_time, args.from, args.to)) return false;
    return true;
  });
  let gDist = 0, gTime = 0;
  for (const g of gOnly) { gDist += g.distance_m || 0; gTime += g.duration_s || 0; }

  const garmin_only = {
    count: gOnly.length,
    distance_km: round(gDist / 1000, 1),
    moving_time_h: round(gTime / 3600, 1),
    note: gOnly.length ? 'Actividades presentes en Garmin pero no en Strava (no correlacionadas).' : undefined,
  };
  const combined = {
    count: base.count + gOnly.length,
    total_distance_km: round((base.total_distance_km || 0) + gDist / 1000, 1),
    total_moving_time_h: round((base.total_moving_time_h || 0) + gTime / 3600, 1),
  };

  // Desglose semanal (km, tiempo y rampa % vs semana previa): para seguir la subida
  // de volumen sin tener que llamar una vez por semana.
  if (args.granularity === 'weekly') {
    const byWeek = new Map();
    for (const a of stravaList) {
      const day = (a.start_date || '').slice(0, 10);
      if (!day) continue;
      const wk = mondayOf(day);
      const acc = byWeek.get(wk) || { week_start: wk, count: 0, dist: 0, time: 0 };
      acc.count++; acc.dist += a.distance || 0; acc.time += a.moving_time || 0;
      byWeek.set(wk, acc);
    }
    const weeks = [...byWeek.values()].sort((x, y) => x.week_start.localeCompare(y.week_start));
    const weekly = weeks.map((w, i) => {
      const km = round(w.dist / 1000, 1);
      const prevKm = i > 0 ? weeks[i - 1].dist / 1000 : null;
      return {
        week_start: w.week_start, count: w.count,
        distance_km: km, moving_time_h: round(w.time / 3600, 1),
        ramp_pct: prevKm ? round((km / prevKm - 1) * 100, 1) : null,
      };
    });
    return { source: 'strava', granularity: 'weekly', weeks: weekly, garmin_only, combined };
  }
  return { source: 'strava', ...base, garmin_only, combined };
}

// ── Comparador de sesiones equivalentes ──────────────────────────────────────
// "Todas mis salidas llanas de 10 km con FC entre 142 y 152". La gracia no es filtrar
// (eso ya lo hace list_activities) sino poner las sesiones comparables una al lado de
// otra con la métrica que decide si hay progreso: el índice de eficiencia (metros
// recorridos por latido). El ritmo solo no vale, porque un día vas a 150 ppm y otro a
// 145; m/latido normaliza el coste cardíaco y hace la serie comparable.
// La eficiencia que se publica es la NORMALIZADA de src/lib/efficiencyModel.js, la
// misma que ve el atleta en toda la app: GAP (desnivel) llevado a su ritmo de
// referencia con la pendiente FC~ritmo de su histórico (velocidad). El cociente crudo
// sube solo con ir más rápido (la FC tiene intercepto) y se publica aparte, como
// `efficiency_raw_m_per_beat`, solo informativo.
const efficiencyIndex = (distanceM, timeS, avgHr) =>
  distanceM && timeS ? efficiencyMPerBeat(distanceM / timeS, avgHr) : null;

const median = (arr) => {
  if (!arr.length) return null;
  const s = [...arr].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * Sesiones equivalentes a una referencia (o a unos criterios sueltos), con eficiencia
 * y tendencia. `reference_id` toma distancia y FC de esa actividad y busca sus pares.
 */
export async function compareSimilarSessions(userId, {
  reference_id, distance_km, distance_tolerance_pct = 10,
  avg_hr_min, avg_hr_max, hr_tolerance_bpm = 5,
  flat_only, from, to, sport, limit = 25,
  include_races = false, hr_source: hr_source_filter,
} = {}) {
  const all = await getActivities(userId);
  const hrMax = estimateHrMax(all);

  let reference = null;
  if (reference_id != null) {
    reference = all.find((x) => String(x.id) === String(reference_id));
    if (!reference) return { error: `Actividad de referencia ${reference_id} no encontrada.` };
    // De la referencia salen la distancia y la banda de FC; lo que venga explícito manda.
    distance_km = distance_km ?? (reference.distance || 0) / 1000;
    if (reference.average_heartrate) {
      avg_hr_min = avg_hr_min ?? reference.average_heartrate - hr_tolerance_bpm;
      avg_hr_max = avg_hr_max ?? reference.average_heartrate + hr_tolerance_bpm;
    }
  }
  if (!distance_km) {
    return { error: 'Hace falta distance_km o reference_id para definir qué sesiones son equivalentes.' };
  }

  const tol = Math.max(0, distance_tolerance_pct) / 100;
  const pool = filterActivities(all, {
    from, to, sport, only_running: !sport, flat_only,
    min_distance_km: distance_km * (1 - tol),
    max_distance_km: distance_km * (1 + tol),
    avg_hr_min, avg_hr_max,
    hr_source: hr_source_filter,
  });

  // Las COMPETICIONES se excluyen por defecto. Una carrera a 4:44 dentro de un grupo
  // de rodajes tiene la misma distancia y puede caer dentro de la banda de FC, pero
  // no es una sesión equivalente: mete su ritmo y su eficiencia en la mediana y en la
  // tendencia como si lo fuera. Se marca con `workout_type === 1` de Strava.
  const isRace = (a) => a.workout_type === 1;
  const excluded_races = include_races ? [] : pool.filter(isRace).map((a) => ({
    id: a.id, date: a.start_date, name: a.name, pace_per_km: calcPace(a.average_speed),
  }));
  const matched = include_races ? pool : pool.filter((a) => !isRace(a));

  // Modelo sobre TODO el histórico (no solo el grupo): la pendiente FC~ritmo es del
  // atleta, y con 5-10 sesiones parecidas en ritmo no se puede estimar.
  const efModel = athleteEfficiencyModel(all);
  const sessions = matched
    .map((a) => {
      const raw = efficiencyIndex(a.distance, a.moving_time, a.average_heartrate);
      const norm = normalizedEfficiency(a, all, { model: efModel });
      const gap = computeGap(a);
      const weather = shapeWeather(a._garmin?.weather, a.average_heartrate, hrMax);
      return {
        id: a.id,
        date: a.start_date,
        name: a.name,
        distance_m: Math.round(a.distance || 0),
        moving_time_s: a.moving_time ?? null,
        elapsed_time_s: a.elapsed_time ?? null,
        pace_per_km: calcPace(a.average_speed),
        gap_pace_per_km: gap?.gap_pace ?? null,
        avg_hr: a.average_heartrate ?? null,
        hr_source: hrOf(a).hr_source,
        elevation_gain_m: a.total_elevation_gain ?? null,
        // Desnivel POR KILÓMETRO, no el total: las distancias del grupo ya varían
        // entre sí, así que el total no dice si el terreno era comparable.
        elevation_per_km: a.distance > 0 && a.total_elevation_gain != null
          ? round(a.total_elevation_gain / (a.distance / 1000), 1)
          : null,
        // m/latido NORMALIZADA (a ritmo de referencia, en llano): sube solo si el mismo
        // ritmo cuesta menos pulso. Es la cifra que hay que mirar para juzgar la serie.
        // null = no comparable (series, carrera a tope, ritmo fuera de rango).
        efficiency_m_per_beat: norm ? round(norm.ef, 3) : null,
        efficiency_raw_m_per_beat: raw != null ? round(raw, 3) : null,
        wbgt_c: weather?.wbgt_c ?? null,
        heat_penalty_session_pct: weather?.heat_penalty_session_pct ?? null,
      };
    })
    .sort((x, y) => new Date(y.date) - new Date(x.date));

  const effs = sessions.map((s) => s.efficiency_m_per_beat).filter((v) => typeof v === 'number');
  const speeds = sessions
    .filter((s) => s.distance_m && s.moving_time_s)
    .map((s) => s.distance_m / s.moving_time_s);

  // Reparto de orígenes de FC en el grupo. La eficiencia es m/latido: si la mitad
  // antigua se midió en la muñeca y la reciente con banda, el cambio que sale es el
  // del SENSOR, no el del atleta. Antes se mezclaban sin decirlo.
  const hrMix = sessions.reduce((m, s) => { m[s.hr_source] = (m[s.hr_source] || 0) + 1; return m; }, {});
  const dominant = (rows) => {
    const c = rows.reduce((m, s) => { m[s.hr_source] = (m[s.hr_source] || 0) + 1; return m; }, {});
    const top = Object.entries(c).sort((a, b) => b[1] - a[1])[0];
    return top && top[1] / rows.length >= 0.6 ? top[0] : 'mixed';
  };

  // Desnivel medio de un grupo de filas, en m/km.
  const elevOf = (rows) => median(
    rows.map((s) => s.elevation_per_km).filter((v) => typeof v === 'number'),
  );

  // Cuánto se parecen dos perfiles de terreno, en % sobre el más llano de los dos.
  // El terreno mueve la eficiencia tanto como la forma: comparar rodajes de 4 m/km
  // contra otros de 18 m/km mide la cuesta, no al atleta.
  const ELEV_MIX_PCT = 50;
  const elevGap = (a, b) => {
    if (a == null || b == null) return null;
    const lo = Math.min(a, b), hi = Math.max(a, b);
    // Dos perfiles llanos: la diferencia entre 1 y 3 m/km no mueve la eficiencia.
    if (hi < 5) return 0;
    // Uno llano de verdad y el otro no: la relación se dispara y el % no dice nada.
    if (lo < 0.5) return Infinity;
    return round((hi / lo - 1) * 100, 0);
  };

  // Tendencia: mitad reciente vs mitad antigua. Con menos de 4 sesiones no se informa;
  // dos puntos no son una tendencia y darla invitaría a leer ruido como progreso.
  let trend = null;
  if (effs.length >= 4) {
    const chrono = [...sessions].reverse().filter((s) => s.efficiency_m_per_beat != null);
    const half = Math.floor(chrono.length / 2);
    const olderRows = chrono.slice(0, half);
    const recentRows = chrono.slice(chrono.length - half);
    const older = median(olderRows.map((s) => s.efficiency_m_per_beat));
    const recent = median(recentRows.map((s) => s.efficiency_m_per_beat));
    if (older && recent) {
      // El cambio solo es atribuible al atleta si las dos mitades se midieron igual
      // Y sobre el mismo tipo de terreno. Cualquiera de las dos cosas que cambie
      // basta para que el número no signifique lo que parece.
      const olderSrc = dominant(olderRows);
      const recentSrc = dominant(recentRows);
      const sameSensor = olderSrc === recentSrc && olderSrc !== 'mixed' && olderSrc !== 'unknown';

      const olderElev = elevOf(olderRows);
      const recentElev = elevOf(recentRows);
      const gap = elevGap(olderElev, recentElev);
      const sameTerrain = gap == null || gap <= ELEV_MIX_PCT;

      const caveats = [
        sameSensor ? null
          : `Las dos mitades no se midieron con el mismo sensor (${olderSrc} → ${recentSrc}): `
            + 'la eficiencia es m/latido, así que este cambio incluye el sesgo del sensor y '
            + 'no es atribuible a la forma. Filtra con hr_source para una comparación limpia.',
        sameTerrain ? null
          : `El terreno no es equiparable: ${olderElev} m/km de desnivel en la mitad antigua `
            + `contra ${recentElev} en la reciente. Subir por kilómetro hunde los metros por `
            + 'latido, así que buena parte de este cambio es la cuesta y no la forma. Compara '
            + 'sesiones de perfil parecido, o lee el gap_pace_per_km de cada fila.',
      ].filter(Boolean);

      trend = {
        older_median_m_per_beat: round(older, 3),
        recent_median_m_per_beat: round(recent, 3),
        change_pct: round((recent / older - 1) * 100, 1),
        window: `${half} sesiones más antiguas vs ${half} más recientes`,
        older_hr_source: olderSrc,
        recent_hr_source: recentSrc,
        older_elevation_per_km: olderElev,
        recent_elevation_per_km: recentElev,
        comparable: sameSensor && sameTerrain,
        caveat: caveats.join(' ') || null,
      };
    }
  }

  return {
    criteria: {
      distance_km: round(distance_km, 2),
      distance_range_km: [round(distance_km * (1 - tol), 2), round(distance_km * (1 + tol), 2)],
      avg_hr_min: avg_hr_min ?? null, avg_hr_max: avg_hr_max ?? null,
      flat_only: !!flat_only, from: from ?? null, to: to ?? null,
      reference_id: reference ? reference.id : null,
      include_races, hr_source: hr_source_filter ?? null,
    },
    count: sessions.length,
    // Cómo se normaliza la eficiencia: ritmo de referencia y pendiente FC~ritmo.
    efficiency_model: efModel ? {
      method: 'GAP llevado a ritmo de referencia con la pendiente FC~ritmo del histórico (la misma que la app)',
      ref_pace_per_km: calcPace(efModel.ref_effort),
      slope_bpm_per_ms: round(efModel.slope, 1),
      slope_source: efModel.slope_source,
      n_sessions: efModel.n,
      hr_ceiling_bpm: efModel.hr_ceiling != null ? Math.round(efModel.hr_ceiling) : null,
    } : null,
    // Qué tan homogéneo es el grupo que se está promediando. Sin esto, las medianas
    // y la tendencia se leían como si todas las sesiones fueran equiparables.
    homogeneity: {
      hr_source_mix: hrMix,
      mixed_hr_sources: Object.keys(hrMix).length > 1,
      excluded_races: excluded_races.length,
      races: excluded_races,
      note: [
        Object.keys(hrMix).length > 1
          ? 'El grupo mezcla orígenes de FC: la eficiencia (m/latido) no es comparable entre banda y muñeca. Usa hr_source para acotarlo.'
          : null,
        excluded_races.length
          ? `${excluded_races.length} competición(es) excluida(s) del grupo y de la tendencia (include_races: true para meterlas).`
          : null,
      ].filter(Boolean).join(' ') || null,
    },
    aggregates: {
      median_pace_per_km: speeds.length ? calcPace(median(speeds)) : null,
      fastest_pace_per_km: speeds.length ? calcPace(Math.max(...speeds)) : null,
      slowest_pace_per_km: speeds.length ? calcPace(Math.min(...speeds)) : null,
      median_efficiency_m_per_beat: effs.length ? round(median(effs), 3) : null,
      best_efficiency_m_per_beat: effs.length ? round(Math.max(...effs), 3) : null,
      median_elevation_per_km: elevOf(sessions),
    },
    trend,
    sessions: sessions.slice(0, Math.min(100, Math.max(1, limit))),
    note: sessions.length < 3
      ? 'Muy pocas sesiones equivalentes: sube distance_tolerance_pct o amplía la banda de FC.'
      : null,
  };
}

// ── Personal Bests (espejo exacto de src/components/PersonalBests.jsx) ────────
// `std` = distancia estándar de referencia (m) para normalizar tiempos: un candidato
// puede venir de un best_effort exacto (5000 m) o de la distancia total (5097 m), y
// compararlos por tiempo bruto mezcla peras y manzanas. Ordenamos por ritmo.
// `std` = distancia estándar, `max` = tope de sobre-distancia aceptado por el
// fallback (distancia total / ventana de parciales). El suelo es `std`, no un
// `min` por debajo: como el orden es por TIEMPO REAL sin reescalar, admitir un
// 4900 m o un parcial de 930 m fabricaba un PR que nadie ha corrido. Por arriba
// sí se admite: ahí el tiempo es una cota superior honesta (`distance_delta_m`).
/**
 * Durabilidad por duración: mediana de la deriva (1ª vs 2ª mitad) por tramo de
 * duración de la salida. Mismo cálculo que la pestaña Desacople.
 */
export async function getDurabilityProfile(userId, { from, to } = {}) {
  const all = await getActivities(userId);
  const fromMs = from ? Date.parse(from) : Date.now() - 365 * 86400000;
  const toMs = to ? Date.parse(to) + 86400000 : Infinity;
  const runs = all.filter((a) => {
    if (!isRunning(a)) return false;
    const t = Date.parse(a.start_date);
    return t >= fromMs && t < toMs;
  });
  const p = durabilityProfile(runs);
  const r1 = (v) => (v == null ? null : round(v, 1));
  return {
    range: { from: new Date(fromMs).toISOString().slice(0, 10), to: to ?? null },
    n_outings: p.n_outings,
    classes: p.classes.map((c) => ({
      ...c,
      median_pct: r1(c.median_pct),
      recent_median_pct: r1(c.recent_median_pct),
      before_median_pct: r1(c.before_median_pct),
      delta_pct: r1(c.delta_pct),
    })),
    breakpoint: p.breakpoint ? { ...p.breakpoint, median_pct: r1(p.breakpoint.median_pct) } : null,
    interpretation:
      `Mediana de la deriva cardíaca (FC/velocidad, 1ª mitad vs 2ª) por tramo de duración, sin competiciones `
      + `ni sesiones de calidad. Un tramo con menos de ${MIN_PER_CLASS} salidas sale con median_pct null. `
      + `\`breakpoint\` es el primer tramo cuya mediana llega al ${BREAKPOINT_PCT}%: a partir de ahí la salida deja `
      + `de ser aeróbicamente estable, y es el dato para dosificar tiradas largas y ritmo de maratón. `
      + `\`delta_pct\` compara los últimos ${RECENT_DAYS} días con lo anterior (negativo = mejora). `
      + 'No corrige calor ni desnivel: antes de atribuir un cambio a la forma, mira el tiempo de esas sesiones.',
  };
}

/**
 * FC a esfuerzo fijo por periodo: la comparación de FORMA entre meses.
 *
 * El trabajo de verdad lo hacen `hrEffortWindow.js` (perfil por bloques, cacheado
 * en cada actividad) y `aerobicForm.js` (regresión con efecto de periodo). Aquí
 * solo se resuelven las dos cosas que dependen del almacén: el origen de FC ya
 * resuelto con la política del atleta y el WBGT de cada sesión.
 */
export async function getAerobicForm(userId, {
  axis = 'gap', from, to, granularity = 'month', ref_effort,
  window_start_min, window_end_min, max_cv, min_sessions,
  hr_source = 'strap', include_races = false, use_wbgt = true,
  include_sessions = true,
} = {}) {
  if (axis !== 'gap' && axis !== 'power') return { error: `axis desconocido: ${axis}` };
  const all = await getActivities(userId);
  const hrMax = estimateHrMax(all);
  const window_min = [
    window_start_min ?? DEFAULT_WINDOW_MIN[0],
    window_end_min ?? DEFAULT_WINDOW_MIN[1],
  ];
  if (!(window_min[1] - window_min[0] >= 15)) {
    return { error: 'La ventana tiene que durar al menos 15 minutos.' };
  }

  const res = hrAtFixedEffort(all.filter(isRunning), {
    axis, from, to, granularity, ref_effort, window_min, max_cv, min_sessions,
    hr_source, include_races, use_wbgt,
    hrSourceOf: (a) => hrOf(a).hr_source,
    wbgtOf: (a) => shapeWeather(a._garmin?.weather, a.average_heartrate, hrMax)?.wbgt_c ?? null,
  });
  if (res.error) return res;

  // El resumen por sesión puede ser largo y casi nunca hace falta para responder:
  // lo que importa es la serie por periodo y POR QUÉ quedó fuera cada sesión.
  const sessions = include_sessions
    ? { included: res.included, excluded: res.excluded }
    : { included_count: res.included.length, excluded_count: res.excluded.length };
  const rest = { ...res };
  delete rest.included;
  delete rest.excluded;

  return {
    ...rest,
    ...sessions,
    interpretation:
      'FC predicha al esfuerzo de referencia, un punto por periodo: BAJAR es mejorar. '
      + 'Compara `hr_at_ref` entre periodos SOLO con su `se` delante (una diferencia menor '
      + 'que la suma de los dos SE no es una diferencia) y mira `n`. '
      + (res.wbgt_adjusted
        ? 'La serie está corregida por WBGT, así que el calor ya no explica el cambio. '
        : 'La serie NO está corregida por calor (falta WBGT o no varía dentro de los periodos): '
          + 'compara `wbgt_mean` entre periodos antes de atribuir el cambio a la forma. ')
      + (res.slope_ok
        ? 'Si `sensitivity` da la misma conclusión con la pendiente a la mitad y al doble, la conclusión es de los datos. '
        : 'AVISO: la pendiente estimada no es positiva (más esfuerzo debería costar mas FC): el modelo no se sostiene con estas sesiónes, no leas los periodos. ')
      + (axis === 'power'
        ? 'El eje es la potencia de Garmin, que es un MODELO de velocidad + pendiente: mide ritmo corregido por terreno, no economía de carrera.'
        : 'El eje es el GAP propio (velocidad equivalente en llano): mide ritmo corregido por terreno, no economía de carrera.'),
  };
}

const PB_RANGES = [
  { id: '5k', name: '5K', std: 5000, max: 5200, effortNames: ['5k'] },
  { id: '10k', name: '10K', std: 10000, max: 10500, effortNames: ['10k'] },
  { id: 'hm', name: 'Half Marathon', std: 21097, max: 21500, effortNames: ['half-marathon'] },
  { id: 'fm', name: 'Marathon', std: 42195, max: 43000, effortNames: ['marathon'] },
];
const PB_FLAT_RANGES = [
  { id: 'flat1k', name: 'Flat 1K', effortKey: '1k', std: 1000, splits: 1, max: 1050, maxElev: 5 },
  { id: 'flat2k', name: 'Flat 2K', effortKey: '2k', std: 2000, splits: 2, max: 2100, maxElev: 10 },
];

const fmtTime = (s) => {
  const t = Math.round(s);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
    : `${m}:${String(sec).padStart(2, '0')}`;
};

// Candidato a PB por distancia: preferimos el best_effort de Strava; si no, la
// distancia total dentro del rango.
function pbCandidate(a, range) {
  const effort = a.best_efforts?.find(
    (e) => range.effortNames.includes(canonEffortByMeters(e.distance) || e.name?.toLowerCase()) && (e.moving_time || e.elapsed_time) > 0,
  );
  if (effort) {
    return { id: a.id, name: a.name, start_date: a.start_date, time: effort.moving_time || effort.elapsed_time, distance: effort.distance, isEffort: a.distance > range.max, isFlat: false, source: 'best_effort' };
  }
  const time = a.moving_time || a.elapsed_time;
  if (a.distance >= range.std && a.distance <= range.max && time > 0) {
    return { id: a.id, name: a.name, start_date: a.start_date, time, distance: a.distance, isEffort: false, isFlat: false, source: 'total_distance' };
  }
  return null;
}

// PB llano por parciales (fallback si no hay flat_efforts): mejor ventana de N
// splits cuya distancia y desnivel neto cumplen el criterio.
function pbFlatFromSplits(a, range) {
  const splits = a.splits_metric;
  if (!Array.isArray(splits) || splits.length < range.splits) return null;
  let best = null;
  for (let i = 0; i + range.splits <= splits.length; i++) {
    const win = splits.slice(i, i + range.splits);
    if (win.some((sp) => typeof sp.elevation_difference !== 'number')) continue;
    const distance = win.reduce((s, sp) => s + sp.distance, 0);
    const elevation = win.reduce((s, sp) => s + sp.elevation_difference, 0);
    const time = win.reduce((s, sp) => s + (sp.moving_time || sp.elapsed_time || 0), 0);
    if (Math.abs(elevation) > range.maxElev || distance < range.std || distance > range.max || time <= 0) continue;
    if (!best || time / distance < best.time / best.distance) best = { time, distance, elevation };
  }
  return best;
}

// flat_efforts de la versión actual manda, también cuando NO trae tramo: caer
// entonces a los parciales (que solo miran el desnivel NETO por km) volvía a
// colar como "llano" un km de +20/−20 m que el cálculo bruto ya había descartado.
// Sin calcular o de una versión anterior: respaldo, con `source` que lo dice.
function pbFlatCandidate(a, range) {
  const fe = a.flat_efforts;
  const current = fe?._v === FLAT_EFFORTS_VERSION;
  const eff = fe?.[range.effortKey];
  const usedEff = !!(eff && eff.time > 0);
  if (current && !usedEff) return null;
  const best = usedEff ? eff : pbFlatFromSplits(a, range);
  if (!best) return null;
  const source = usedEff ? (current ? 'flat_effort' : 'flat_effort_stale') : 'splits_window';
  return { id: a.id, name: a.name, start_date: a.start_date, time: best.time, distance: best.distance, isEffort: true, isFlat: true, source };
}

/**
 * Personal Bests (5K/10K/HM/Maratón + Flat 1K/2K), top-5 por distancia.
 * NUNCA se reescala el tiempo: se usa el best_effort exacto de Strava cuando existe
 * (distance_delta_m = 0) y, si no, el tiempo REAL sobre la distancia total, marcando
 * `distance_delta_m` como aviso. Reescalar a la distancia estándar fabricaría marcas
 * que no se han corrido (un 5097 m no es un 5000 m más rápido, son 97 m de GPS).
 * Orden por tiempo real: para esfuerzos sobre-distancia, ese tiempo es una cota
 * superior honesta del tiempo a la distancia estándar (nunca inventa uno más rápido).
 */
export function computePersonalBests(activities) {
  const build = (ranges, candFn) => ranges.map((range) => {
    const top = activities
      .map((a) => candFn(a, range))
      .filter(Boolean)
      .sort((x, y) => x.time - y.time)   // tiempo REAL, sin reescalar
      .slice(0, 5)
      .map((c) => ({
        id: c.id, name: c.name, date: c.start_date,
        time: fmtTime(c.time), time_s: Math.round(c.time),
        pace_per_km: calcPace(c.distance / c.time),
        distance_m: Math.round(c.distance),
        distance_delta_m: Math.round(c.distance - range.std), // 0 = distancia exacta; >0 = sobre-distancia (tiempo es cota superior)
        exact: Math.abs(c.distance - range.std) <= 15,         // best_effort/parcial a la distancia justa
        source: c.source,                                      // best_effort | total_distance | flat_effort | flat_effort_stale | splits_window
        is_effort: !!c.isEffort, is_flat: !!c.isFlat,
      }));
    // PR = el tiempo real más rápido (top[0]). Un tiempo sobre-distancia es una COTA
    // SUPERIOR del tiempo a la distancia estándar (correr 21.47 km en 1:36:32 implica
    // ≤1:36:32 en los 21.097 km): si ya bate a una marca `exact` más lenta, el PR real
    // es aún mejor. La versión anterior degradaba el sobre-distancia a la `exact` cuando
    // el margen pasaba del 1%, y así ocultaba carreras reales medidas un poco largas
    // (una C21 de 21.47 km quedaba tapada por una media más lenta a distancia justa).
    const pr = top[0];
    return top.length ? { id: range.id, name: range.name, distance_m: range.std, pr, top } : null;
  }).filter(Boolean);
  return [...build(PB_FLAT_RANGES, pbFlatCandidate), ...build(PB_RANGES, pbCandidate)];
}

export async function getPersonalBests(userId, { sport, from, to } = {}) {
  const all = await getActivities(userId);
  // Por defecto solo carreras: si no, el fallback por distancia total mete bicis
  // (una salida de 42 km saldría como "maratón").
  const list = filterActivities(all, { sport, from, to, only_running: !sport });
  return { records: computePersonalBests(list) };
}

// ── Récords personales analíticos (best_efforts, moving_time, top-N, HR) ──────
// Distancias canónicas de best_effort, identificadas por sus METROS (no por el
// nombre): Strava localiza los nombres según el idioma de la cuenta ("10 km",
// "1 milla", "media maratón"), así que casar por texto fallaba en silencio.
const CANON_EFFORTS = [
  { id: '400m', m: 400 }, { id: '1/2 mile', m: 805 }, { id: '1k', m: 1000 },
  { id: '1 mile', m: 1609 }, { id: '2 mile', m: 3219 }, { id: '5k', m: 5000 },
  { id: '10k', m: 10000 }, { id: '15k', m: 15000 }, { id: '10 mile', m: 16093 },
  { id: '20k', m: 20000 }, { id: 'half-marathon', m: 21097 }, { id: '30k', m: 30000 },
  { id: 'marathon', m: 42195 }, { id: '50k', m: 50000 },
];
const BEST_EFFORT_ORDER = CANON_EFFORTS.map((e) => e.id);
const CANON_M = Object.fromEntries(CANON_EFFORTS.map((e) => [e.id, e.m])); // id → metros de referencia
const effortOrder = (k) => { const i = BEST_EFFORT_ORDER.indexOf(k); return i < 0 ? 999 : i; };

// metros → id canónico (tolerancia 1.5%, sobrada para las distancias estándar).
function canonEffortByMeters(m) {
  if (!m) return null;
  let best = null;
  for (const e of CANON_EFFORTS) {
    const rel = Math.abs(m - e.m) / e.m;
    if (rel <= 0.015 && (!best || rel < best.rel)) best = { id: e.id, rel };
  }
  return best?.id ?? null;
}
// id canónico de un best_effort de Strava: por metros primero, nombre como fallback.
const effortId = (e) => canonEffortByMeters(e?.distance) || (e?.name ? e.name.toLowerCase() : null);

// Distancia TOTAL de una actividad → id canónico si la actividad ES esa distancia (una
// carrera clavada). Todo el histórico previo al ingest de efforts trae `best_efforts: []`;
// para una carrera, el tiempo de actividad es prácticamente su best_effort, así que lo
// sintetizamos. Rango asimétrico [−0.2%, +3%]: las carreras miden justo o un poco largas
// por GPS/vueltas, nunca cortas. Las tolerancias no solapan entre distancias canónicas.
function raceDistanceId(m) {
  if (!m) return null;
  for (const e of CANON_EFFORTS) {
    if (m >= e.m * 0.998 && m <= e.m * 1.03) return e.id;
  }
  return null;
}

// Esfuerzo de una actividad para una distancia canónica: best_effort real de Strava si
// existe; si no, sintetizado desde la distancia total cuando la actividad ES esa carrera
// (histórico sin efforts poblados). `source`: 'best_effort' | 'total_distance'. El tiempo
// sobre-distancia es una cota superior honesta del tiempo a la distancia estándar.
function effortForKey(a, key) {
  const e = (a.best_efforts || []).find((x) => effortId(x) === key);
  const t = e ? effortTime(e) : 0;
  if (t) return { distance_m: e.distance, time: t, source: 'best_effort' };
  if (raceDistanceId(a.distance) === key) {
    const tt = a.moving_time || a.elapsed_time || 0;
    if (tt) return { distance_m: a.distance, time: tt, source: 'total_distance' };
  }
  return null;
}

// Interpreta la distancia que pide el usuario en cualquier formato/idioma
// ("10k", "10 km", "10000m", "1 milla", "media maratón") → id canónico.
function parseDistanceInput(input) {
  const s = String(input || '').toLowerCase().trim();
  if (!s) return null;
  if (BEST_EFFORT_ORDER.includes(s)) return s;
  if (/^(media|half)$/.test(s) || /(media|half)[\s-]*marat/.test(s) || s === 'hm') return 'half-marathon';
  if (/marat(h?[oó]n)?$/.test(s)) return 'marathon';
  const mile = s.match(/([\d.]+)\s*(mile|milla|millas)/);
  if (mile) return canonEffortByMeters(parseFloat(mile[1]) * 1609.344);
  if (/^(mile|milla)$/.test(s)) return '1 mile';
  const km = s.match(/([\d.]+)\s*k(m)?\b/);
  if (km) return canonEffortByMeters(parseFloat(km[1]) * 1000);
  const m = s.match(/([\d.]+)\s*m\b/);
  if (m) return canonEffortByMeters(parseFloat(m[1]));
  const num = s.match(/^([\d.]+)$/);
  if (num) { const v = parseFloat(num[1]); return canonEffortByMeters(v < 100 ? v * 1000 : v); }
  return null;
}

// Distancias realmente presentes en los datos (con su recuento), para orientar al
// usuario cuando pide una que no existe o escribe mal el nombre.
function availableEfforts(list) {
  const counts = new Map();
  for (const a of list) {
    for (const e of a.best_efforts || []) {
      const id = effortId(e);
      if (id && effortTime(e)) counts.set(id, (counts.get(id) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((x, y) => effortOrder(x[0]) - effortOrder(y[0]))
    .map(([distance, count]) => ({ distance, count }));
}

// Tiempo del esfuerzo: moving_time (no el de pared), como pidió el atleta.
const effortTime = (e) => e.moving_time || e.elapsed_time || 0;

/**
 * Récords por distancia desde best_efforts: top-N (5 por defecto, tope 10) por
 * moving_time, con actividad, fecha, FC media y origen de FC. `from/to` acota a
 * "récord de temporada".
 */
export async function getPersonalRecords(userId, { sport, from, to, top = 5 } = {}) {
  const all = await getActivities(userId);
  const list = filterActivities(all, { from, to, sport, only_running: !sport });
  const n = Math.min(Math.max(top, 1), 10);
  const byDist = new Map();
  const push = (key, cand) => {
    if (!byDist.has(key)) byDist.set(key, []);
    byDist.get(key).push(cand);
  };
  for (const a of list) {
    const base = { activity_id: a.id, activity_name: a.name, date: a.start_date,
      avg_hr: a.average_heartrate ?? null, hr_source: hrOf(a).hr_source };
    const seen = new Set();
    for (const e of a.best_efforts || []) {
      const t = effortTime(e);
      const key = effortId(e);
      if (!t || !key) continue;
      seen.add(key);
      push(key, { distance_m: e.distance, time: t, source: 'best_effort', ...base });
    }
    // Fallback histórico: carrera clavada cuyo best_efforts está vacío (todo lo previo
    // al ingest de efforts). Sin esto, `personal_records` arrancaba en otoño 2025 e
    // ignoraba años de carreras reales (medias, 10K…).
    const rk = raceDistanceId(a.distance);
    if (rk && !seen.has(rk)) {
      const t = a.moving_time || a.elapsed_time || 0;
      if (t) push(rk, { distance_m: a.distance, time: t, source: 'total_distance', ...base });
    }
  }
  const records = [...byDist.entries()]
    .sort((x, y) => effortOrder(x[0]) - effortOrder(y[0]))
    .map(([key, cands]) => {
      const std = CANON_M[key] ?? null;
      const topN = cands.sort((p, q) => p.time - q.time).slice(0, n).map((c, i) => ({
        rank: i + 1,
        time: fmtTime(c.time), time_s: c.time,
        pace_per_km: calcPace(c.distance_m / c.time),
        distance_m: Math.round(c.distance_m),
        distance_delta_m: std != null ? Math.round(c.distance_m - std) : null, // >0 = sobre-distancia (tiempo es cota superior)
        source: c.source,                                                      // best_effort | total_distance
        activity_id: c.activity_id, activity_name: c.activity_name, date: c.date,
        avg_hr: c.avg_hr, hr_source: c.hr_source,
      }));
      return { distance: key, distance_m: std ?? Math.round(cands[0].distance_m), top: topN };
    });
  return { count: records.length, records };
}

/**
 * Progresión temporal de una distancia: el best_effort de cada actividad en orden
 * cronológico, marcando el récord acumulado. Para una gráfica de progreso real.
 */
export async function getBestEffortsProgression(userId, { distance, sport, from, to } = {}) {
  if (!distance) return { error: 'Falta "distance" (p.ej. "5k", "10k", "half-marathon", "marathon").' };
  const all = await getActivities(userId);
  const list = filterActivities(all, { from, to, sport, only_running: !sport });
  const key = parseDistanceInput(distance);
  if (!key) {
    return { error: `No reconozco la distancia "${distance}".`, available: availableEfforts(list) };
  }
  // Contexto ALL-TIME (sin from/to): el récord real de la distancia. Sin esto, un
  // 10k lento marcado como "PR" dentro de una ventana engaña al agente ("récord de
  // forma") aunque tu marca real sea mucho mejor.
  const allTimeList = filterActivities(all, { sport, only_running: !sport });
  const allEfforts = [];
  for (const a of allTimeList) {
    const ef = effortForKey(a, key); // best_effort real o sintetizado desde distancia total
    if (ef) allEfforts.push({ activity_id: a.id, date: a.start_date, time_s: ef.time });
  }
  allEfforts.sort((x, y) => new Date(x.date) - new Date(y.date));
  let atBest = Infinity;
  const alltimePrIds = new Set();     // actividades que fijaron un récord all-time
  let alltimeBest = null;
  for (const p of allEfforts) {
    if (p.time_s < atBest) { atBest = p.time_s; alltimePrIds.add(p.activity_id); }
    if (!alltimeBest || p.time_s < alltimeBest.time_s) alltimeBest = p;
  }

  const series = [];
  for (const a of list) {
    const ef = effortForKey(a, key); // best_effort real o sintetizado desde distancia total
    if (!ef) continue;
    series.push({
      date: a.start_date,
      time: fmtTime(ef.time), time_s: ef.time,
      pace_per_km: calcPace(ef.distance_m / ef.time),
      source: ef.source,                                 // best_effort | total_distance
      activity_id: a.id, activity_name: a.name,
      avg_hr: a.average_heartrate ?? null, hr_source: hrOf(a).hr_source,
    });
  }
  series.sort((x, y) => new Date(x.date) - new Date(y.date));
  let winBest = Infinity;
  for (const p of series) {
    p.is_window_pr = p.time_s < winBest;               // mejor dentro del rango pedido
    if (p.is_window_pr) winBest = p.time_s;
    p.is_alltime_pr = alltimePrIds.has(p.activity_id); // récord real de la distancia
  }
  const alltime_best = alltimeBest
    ? { time: fmtTime(alltimeBest.time_s), time_s: alltimeBest.time_s, date: alltimeBest.date, activity_id: alltimeBest.activity_id }
    : null;
  // Distancia válida pero sin registros: guía al usuario con lo que sí hay.
  if (!series.length) return { distance: key, count: 0, series, alltime_best, available: availableEfforts(list) };
  return { distance: key, count: series.length, alltime_best, series };
}

// El baseline de Garmin puede venir como número o como objeto con el rango
// balanceado ({ balancedLow, balancedUpper, ... }). Lo normalizamos a {low, high}.
function normalizeBaseline(b) {
  if (!b || typeof b !== 'object') return null; // Garmin lo manda como objeto de rango
  return {
    low: b.balancedLow ?? b.lowUpper ?? null,   // límite bajo del rango balanceado (ms)
    high: b.balancedUpper ?? null,              // límite alto del rango balanceado (ms)
    marker: b.markerValue ?? null,              // posición del marcador de Garmin dentro del rango (ms)
  };
}
// Dirección de la desviación respecto al rango balanceado. Clave: `hrv_status`
// "UNBALANCED" no dice el sentido, y una VFC ALTA (buena) sale igual que una baja;
// automatizar el semáforo con ese campo da la señal invertida.
//
// SOLO se compara contra el rango balanceado [low, high]. NO usar `base.marker`:
// `markerValue` de Garmin no viene en ms comparables con la VFC (es una posición en
// otra escala), así que `hrv > marker` daba 'above' en casi todas las noches —incluso
// por debajo del rango— rompiendo el semáforo. `marker` se conserva solo informativo.
function hrvDeviation(hrv, base) {
  if (hrv == null || !base) return null;
  if (base.high != null && hrv > base.high) return 'above';
  if (base.low != null && hrv < base.low) return 'below';
  if (base.low != null || base.high != null) return 'within';
  return null;
}

/**
 * VFC nocturna + FC reposo por día (garmin_cardiac_data). Cada fila lleva
 * `hrv_deviation` (above/below/within respecto al rango balanceado de Garmin). El
 * baseline (rango) y la media móvil de 7 días van en `current`, no repetidos por fila.
 */
export async function getHrvResting(userId, { from, to } = {}) {
  const rows = ((await readKey(userId, 'garmin_cardiac_data')) || [])
    .filter((r) => (r.hrv != null || r.restingHR != null) && inRange(r.date + 'T12:00:00', from, to))
    .sort((a, b) => b.date.localeCompare(a.date)) // reciente primero
    .map((r) => ({
      date: r.date,
      hrv_ms: r.hrv ?? null,
      resting_hr: r.restingHR ?? null,
      hrv_status: r.hrvStatus ?? null,
      hrv_deviation: hrvDeviation(r.hrv, normalizeBaseline(r.baseline)),
      body_battery_low: r.bbLow ?? null,
      body_battery_high: r.bbHigh ?? null,
      body_battery_charged: r.bbCharged ?? null,
      body_battery_drained: r.bbDrained ?? null,
      avg_stress: r.avgStress ?? null,
      max_stress: r.maxStress ?? null,
      awake_avg_stress: r.awakeStress ?? null,
      sleep_avg_stress: r.sleepStress ?? null,
      stress_min: r.stressRestMin == null ? null : {
        rest: r.stressRestMin,
        low: r.stressLowMin,
        medium: r.stressMediumMin,
        high: r.stressHighMin,
      },
    }));
  const avg = (vals) => (vals.length ? Math.round(vals.reduce((s, v) => s + v, 0) / vals.length) : null);
  // hrv_7d_avg: media móvil de 7 días sobre el HISTÓRICO COMPLETO, NO sobre el rango filtrado.
  // Así el semáforo HRV siempre lee el mismo valor independiente de from/to.
  const allHrvData = ((await readKey(userId, 'garmin_cardiac_data')) || [])
    .filter((r) => r.hrv != null)
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((r) => r.hrv);
  const hrv7 = avg(allHrvData.slice(0, 7));
  // La noche de HRV más reciente (rows[0] podría ser un día solo con FC reposo): el
  // baseline y la desviación deben salir de la misma noche para no mezclar fechas.
  const curRaw = ((await readKey(userId, 'garmin_cardiac_data')) || [])
    .filter((r) => r.hrv != null && inRange(r.date + 'T12:00:00', from, to))
    .sort((a, b) => b.date.localeCompare(a.date))[0] || null;
  const base = curRaw ? normalizeBaseline(curRaw.baseline) : null;
  const current = curRaw ? {
    date: curRaw.date,
    hrv_ms: curRaw.hrv,
    hrv_7d_avg: hrv7,
    hrv_baseline: base,                                 // { low, high, marker }
    hrv_deviation: hrvDeviation(curRaw.hrv, base),      // above | below | within
    hrv_status: curRaw.hrvStatus ?? null,
    resting_hr: curRaw.restingHR ?? null,
  } : null;
  return { count: rows.length, current, rows };
}

// ── Modelo de Banister: CTL / ATL / TSB desde la carga por sesión ────────────
// La clave de día local es `dayKey` de src/lib/trainingLoad.js (importada arriba).

// Lunes (ISO) de la semana de una fecha YYYY-MM-DD.
function mondayOf(iso) {
  const d = new Date(iso + 'T00:00:00');
  const day = (d.getDay() + 6) % 7; // Lun=0
  d.setDate(d.getDate() - day);
  return dayKey(d);
}

// Colapsa la serie diaria a semanal: CTL/ATL y forma al CIERRE de la semana (último
// día) + carga total. En una fila semanal `tsb_today` no significa nada, así que la
// forma se expone como `tsb_week_end`. Reduce ~7× el payload para un LLM.
function toWeekly(series) {
  const byWeek = new Map();
  for (const s of series) {
    const wk = mondayOf(s.date);
    const acc = byWeek.get(wk) || { week_start: wk, week_end: s.date, load_week: 0, last: null };
    acc.load_week += s.load || 0;
    acc.week_end = s.date;
    acc.last = s; // series va cronológica → el último visto es el más reciente
    byWeek.set(wk, acc);
  }
  return [...byWeek.values()].map(({ week_start, week_end, load_week, last }) => ({
    week_start, week_end, load_week: Math.round(load_week),
    ctl: last.ctl, atl: last.atl, tsb_week_end: last.tsb_today,
  }));
}

/**
 * Serie de carga crónica (CTL, 42 d), aguda (ATL, 7 d) y forma (TSB) con el PMC de
 * Banister/Coggan de `src/lib/trainingLoad.js` — el MISMO módulo y la misma
 * calibración que pinta la pestaña *Estado* del front, así que la tool y la app ya
 * no devuelven dos CTL distintos para el mismo atleta.
 *
 * Antes esto mantenía aquí su propio EWMA sobre `_garmin.training.training_load`
 * (con `moving_time / 60` como proxy cuando faltaba) y agrupaba por día UTC. Tres
 * cambios respecto a aquello:
 *   · La carga es TSS (100 = 1 h a umbral, TRIMP de Banister sobre HRR), no los
 *     puntos de carga de Garmin: es la escala para la que están calibrados los
 *     umbrales que ya lee la UI (TSB > +15, rampa CTL ≤ +5/sem…).
 *   · El día es el LOCAL del atleta (`start_date_local`), no el UTC: un entreno de
 *     tarde-noche caía en el día siguiente y desplazaba la serie.
 *   · La serie llega hasta HOY, no hasta el último entreno. Sin ese relleno, CTL/ATL
 *     se leían congelados en la fecha de la última sesión en vez de decaer.
 *
 * - `tsb`: forma con la convención TrainingPeaks (CTL−ATL del día ANTERIOR).
 * - `tsb_today`: CTL−ATL del propio día (evita el desfase al leerlo junto a CTL/ATL).
 * - `granularity: 'weekly'` colapsa a semana; `summary_only` devuelve solo `current`.
 */
export async function getTrainingLoadModel(userId, { from, to, granularity = 'daily', summary_only = false, include_projection = true } = {}) {
  const [acts, garminData, overrides, plans, races] = await Promise.all([
    getActivities(userId),
    readKey(userId, 'garmin_cardiac_data'),
    readKey(userId, HR_OVERRIDES_KEY),
    include_projection ? readTrainingPlans(userId) : [],
    include_projection ? readTargetRaces(userId) : [],
  ]);
  // La calibración NO se implementa aquí: se delega en src/lib/loadCalibration,
  // el mismo módulo que usan las cuatro vistas de la app y el coach IA. Esa es la
  // única forma de que el CTL del agente y el de la app sean el mismo número.
  //
  // Llamar a `computePMC(acts)` a secas —que es lo que había— dejaba dos
  // parámetros inventados: FC de reposo 60 (sin `opts.garmin` nunca se llega a
  // `detectRestHR`) y LTHR = 87,5 % de FCmax por fórmula, ignorando `detectLTHR`.
  // Los dos entran en el TRIMP por reserva de FC, así que sesgaban CTL, ATL y TSB
  // enteros. Y ninguno miraba los overrides manuales de la pestaña de Zonas, que
  // viven en la misma tabla `user_storage` que se lee justo aquí arriba.
  const { pmc, calibration } = computeCalibratedPMC(acts, {
    garminData,
    overrides: overrides && typeof overrides === 'object' ? overrides : {},
  });
  if (!pmc) return { current: null, series: [], note: 'Sin datos de carga' };

  // Cada fila de trainingLoad trae el TSB de su propio día, así que la forma "de la
  // víspera" que espera el consumidor es sencillamente la fila anterior.
  const series = pmc.series.map((s, i) => ({
    date: s.date,
    load: round(s.load, 0),
    ctl: s.ctl,
    atl: s.atl,
    tsb: i > 0 ? pmc.series[i - 1].tsb : 0,
    tsb_today: s.tsb,
  }));

  const ranged = series.filter((s) => inRange(s.date, from, to));
  const daily = ranged.length ? ranged : series;
  const lastRow = daily[daily.length - 1] || null;
  const weekly_ramp = daily.length > 7 ? round(daily[daily.length - 1].ctl - daily[daily.length - 8].ctl, 1) : null;
  const current = lastRow ? { ...lastRow, weekly_ramp } : null;
  // La escala hay que decirla: un CTL de 45 en TSS no es un CTL de 45 en puntos
  // Garmin, y el consumidor es un LLM que si no la ve la da por supuesta.
  //
  // Y no basta con la escala: la calibración se RE-DETECTA en cada llamada sobre el
  // historial vivo, así que una FCmax nueva o un LTHR recién medido mueven todo el
  // CTL sin que cambie nada en la petición. Ha pasado: 61,7 → 27,3 el mismo día.
  // `version` resume de qué depende la serie; si cambia entre dos consultas, esas
  // dos series NO son comparables aunque el rango de fechas sea el mismo.
  // Los tres parámetros se derivan SIEMPRE del historial, gane o no un override
  // manual. Lo que faltaba era enseñar el valor derivado AL LADO del vigente: un
  // `source: "manual"` tapaba por completo lo que decían los datos, así que un
  // override se quedaba viejo en silencio y nadie se enteraba de la divergencia.
  // El manual sigue mandando —es su función—, pero ya no es opaco.
  const detected = {
    // 'default' no es una medición: es el respaldo de cuando no hay datos de Garmin.
    hrmax: calibration.autoMax?.value ?? null,
    hrrest: calibration.autoRest?.source === 'default' ? null : (calibration.autoRest?.value ?? null),
    // Igual con la fórmula: si el método no midió nada, no hay valor derivado que comparar.
    lthr: calibration.lthrResult?.method && calibration.lthrResult.method !== 'formula'
      ? (calibration.lthrResult.lthr ?? null)
      : null,
  };

  // Umbral de obsolescencia. Por debajo de 3 ppm es ruido de medición; por encima,
  // el atleta ha cambiado y el override es de otra época.
  const STALE_BPM = 3;
  const stale_overrides = ['hrmax', 'hrrest', 'lthr']
    .filter((k) => calibration.sources[k] === 'manual'
      && detected[k] != null
      && Math.abs(detected[k] - calibration[k]) > STALE_BPM)
    .map((k) => ({
      param: k,
      manual: calibration[k],
      detected: detected[k],
      delta_bpm: round(detected[k] - calibration[k], 0),
    }));

  const model = {
    scale: 'TSS (100 = 1 h a umbral)',
    version: calibration.version,
    hrmax: calibration.hrmax,
    hrmax_source: calibration.sources.hrmax,    // manual | detected
    hrmax_detected: detected.hrmax,
    hrrest: calibration.hrrest,
    hrrest_source: calibration.sources.hrrest,  // manual | garmin | default
    hrrest_detected: detected.hrrest,
    lthr: calibration.lthr,
    lthr_source: calibration.sources.lthr,      // manual | cs | segment | field | race | formula | none
    lthr_detected: detected.lthr,
    lthr_confidence: calibration.lthrResult?.confidence ?? null,
    // Qué overrides manuales se han quedado atrás respecto a los datos. Vacío es
    // la respuesta normal; con contenido, el CTL sale de un parámetro caducado.
    stale_overrides,
    note: 'Misma calibración que la app (lib/loadCalibration): el CTL de aquí y el de la '
      + 'pestaña Estado son el mismo número. CTL/ATL/TSB dependen de ella, así que compara '
      + 'series solo entre llamadas con el mismo `version`. Un `hrrest_source` de "default" '
      + 'o un `lthr_source` de "formula" significan parámetro estimado, no medido. '
      + 'Los campos `*_detected` son lo que dicen los datos del atleta hoy: si un '
      + '`*_source` es "manual" y difiere del detectado, sale en `stale_overrides`.'
      + (stale_overrides.length
        ? ' AVISO: ' + stale_overrides
          .map((o) => `${o.param} manual ${o.manual} contra ${o.detected} detectado `
            + `(${o.delta_bpm > 0 ? '+' : ''}${o.delta_bpm} ppm)`)
          .join('; ')
          + '. El CTL de esta respuesta usa el valor manual; revisa el override en la pestaña de Zonas.'
        : ''),
  };
  const projection = include_projection ? shapeProjection(pmc, plans, races, acts) : undefined;
  if (summary_only) return { current, model, granularity: 'summary', ...(projection !== undefined && { projection }) };
  const out = granularity === 'weekly' ? toWeekly(daily) : daily;
  return { current, model, granularity, count: out.length, series: out, ...(projection !== undefined && { projection }) };
}

// Proyección de CTL/ATL/TSB sobre las sesiones planificadas (src/lib/loadProjection,
// la misma que pinta la pestaña de forma) hasta la carrera principal. La serie va
// por semanas para no saturar el contexto; el día de carrera, entero.
function shapeProjection(pmc, plans, races, acts) {
  const primaryId = primaryRaceId(races);
  const race = races.find((r) => r.id === primaryId) || null;
  const p = projectPMC(pmc, plans, { raceDate: race?.date, activities: acts });
  if (!p) return null;
  const weekly = [];
  for (let i = 6; i < p.series.length; i += 7) weekly.push(p.series[i]);
  const lastP = p.series[p.series.length - 1];
  if (weekly[weekly.length - 1] !== lastP) weekly.push(lastP);
  return {
    race: race ? { id: race.id, name: race.name || null, date: race.date } : null,
    race_day: p.race_day && {
      date: p.race_day.date, ctl: round(p.race_day.ctl, 1), atl: round(p.race_day.atl, 1), tsb: round(p.race_day.tsb, 1),
    },
    peak: p.peak && { date: p.peak.date, ctl: round(p.peak.ctl, 1) },
    n_planned: p.n_planned,
    methods: p.methods,
    weekly: weekly.map((d) => ({ date: d.date, ctl: round(d.ctl, 1), atl: round(d.atl, 1), tsb: round(d.tsb, 1) })),
    note: 'Supone que se cumplen TODAS las sesiones con estado planned. La carga de cada una se estima con '
      + 'el mismo TRIMP y la misma calibración que las corridas: por la FC de cada paso (steps_hr), por su '
      + 'intensidad 1-5 (steps_intensity) o, sin pasos, por la categoría y la duración (category, lo menos fiable). '
      + '`race_day.tsb` es la forma de la MAÑANA de la carrera (la víspera), como `tsb` en la serie. Orientativo: '
      + 'fresco sin perder forma física suele ser TSB +5 a +25.',
  };
}

// ── Alertas de patrón (firma de infección / sobrecarga) ──────────────────────
export async function getHealthAlerts(userId, { from, to } = {}) {
  const rows = ((await readKey(userId, 'garmin_cardiac_data')) || [])
    .filter((r) => r.date)
    .sort((a, b) => a.date.localeCompare(b.date));
  const median = (arr) => {
    if (!arr.length) return null;
    const s = [...arr].sort((x, y) => x - y);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const alerts = [];
  const hrvHist = [], rhrHist = [];
  let prevLowBB = false;
  for (const r of rows) {
    const hrvBase = median(hrvHist.slice(-30));
    const rhrBase = median(rhrHist.slice(-30));
    const lowBB = r.bbHigh != null && r.bbHigh < 55;
    if (lowBB && prevLowBB) {
      alerts.push({ date: r.date, type: 'body_battery_low_streak',
        detail: `Body Battery máx <55 dos noches seguidas (${r.bbHigh})` });
    }
    if (hrvBase && rhrBase && r.hrv != null && r.restingHR != null &&
        r.hrv < hrvBase * 0.9 && r.restingHR > rhrBase + 3) {
      alerts.push({ date: r.date, type: 'hrv_down_rhr_up',
        detail: `VFC ${r.hrv} < baseline ${round(hrvBase, 0)} y FC reposo ${r.restingHR} > normal ${round(rhrBase, 0)}` });
    }
    prevLowBB = lowBB;
    if (r.hrv != null) hrvHist.push(r.hrv);
    if (r.restingHR != null) rhrHist.push(r.restingHR);
  }
  const filtered = alerts.filter((al) => inRange(al.date + 'T12:00:00', from, to)).reverse();
  // Los baselines rodantes se calculan sobre TODO el histórico (necesitan las 30 noches
  // previas a cada día), pero los contadores de `evaluated` deben reflejar SOLO la
  // ventana pedida: si no, `days` sale igual (histórico completo) llames como llames y
  // parece que from/to se ignora.
  const windowRows = (from || to) ? rows.filter((r) => inRange(r.date + 'T12:00:00', from, to)) : rows;
  const withHrv = windowRows.filter((r) => r.hrv != null).length;
  const withBB = windowRows.filter((r) => r.bbHigh != null).length;
  // `evaluated` distingue "todo bien" (reglas corridas sobre datos) de "no evalúa"
  // (sin datos): un count 0 a secas no lo dejaba claro.
  return {
    count: filtered.length,
    alerts: filtered,
    evaluated: {
      days: windowRows.length,
      days_with_hrv: withHrv,
      days_with_body_battery: withBB,
      baseline_history_days: rows.length, // ventana usada para los baselines (histórico completo)
      rules: ['body_battery_low_streak (BB máx <55 dos noches)', 'hrv_down_rhr_up (VFC <90% baseline y FC reposo >+3)'],
      status: windowRows.length ? (filtered.length ? 'alertas' : 'sin alertas') : 'sin datos',
    },
  };
}

// ── Detección automática de esfuerzos de test (umbral) ───────────────────────
// Bloque continuo de 20–45 min por encima del 88% de FCmax → estimación de LTHR
// y ritmo umbral, con bandera de si la FC se estabilizó (deriva <3%).
function detectThresholdEffort(a, hrMax) {
  const splits = a.splits_metric;
  if (!Array.isArray(splits) || !hrMax) return null;
  const thr = hrMax * 0.88;
  let best = null, run = [];
  const flush = () => {
    if (run.length) {
      const time = run.reduce((s, x) => s + (x.moving_time || 0), 0);
      if (time >= 20 * 60 && time <= 45 * 60 && (!best || time > best.time)) best = { splits: [...run], time };
    }
    run = [];
  };
  for (const s of splits) {
    if (s.average_heartrate && s.average_heartrate >= thr) run.push(s);
    else flush();
  }
  flush();
  if (!best) return null;
  const seg = best.splits;
  const dist = seg.reduce((s, x) => s + (x.distance || 0), 0);
  const lthr = round(seg.reduce((s, x) => s + x.average_heartrate * (x.moving_time || 0), 0) / best.time, 0);
  const pace = calcPace(dist / best.time);
  const third = Math.max(1, Math.floor(seg.length / 3));
  const hrAvg = (arr) => arr.reduce((s, x) => s + x.average_heartrate, 0) / arr.length;
  const drift = (hrAvg(seg.slice(-third)) / hrAvg(seg.slice(0, third)) - 1) * 100;
  // Ventana detectada, para poder auditar el recorte (desde qué minuto/km).
  const startIdx = splits.indexOf(seg[0]);
  const beforeTime = splits.slice(0, Math.max(0, startIdx)).reduce((s, x) => s + (x.moving_time || 0), 0);
  // Con deriva alta fue un esfuerzo progresivo, no un TT constante: el LTHR/ritmo
  // estimados son poco fiables → los devolvemos en null (con el estimado aparte para
  // auditar) para que nadie los copie como referencia.
  const absDrift = Math.abs(drift);
  const confidence = absDrift < 3 ? 'high' : absDrift <= 5 ? 'medium' : 'low';
  const reliable = confidence !== 'low';
  return {
    duration_min: round(best.time / 60, 1),
    from_km: seg[0].split ?? null,
    to_km: seg[seg.length - 1].split ?? null,
    window_start_min: round(beforeTime / 60, 1),
    window_end_min: round((beforeTime + best.time) / 60, 1),
    lthr: reliable ? lthr : null,
    threshold_pace: reliable ? pace : null,
    hr_stabilized: absDrift < 3,
    hr_drift_pct: round(drift, 1),
    confidence,
    lthr_reliable: reliable,
    ...(reliable ? {} : {
      estimated_lthr: lthr,
      estimated_threshold_pace: pace,
      warning: 'FC derivó >5% (esfuerzo progresivo): LTHR/ritmo poco fiables, en null a propósito',
    }),
  };
}

// FCmax robusta: el máximo absoluto lo dispara cualquier spike de la banda/muñeca
// (p.ej. 214 con una máxima real de 194), y eso sube el umbral del 88% hasta hacer
// que no se detecte ningún test.
//
// Delega en `detectMaxHR` (src/lib/hrZones.js), la MISMA función que usan las zonas
// del front y el prompt del coach: antes esto calculaba su propio percentil 98 sobre
// otro rango (120–225), así que el servidor MCP y la app respondían con dos FCmax
// distintas —y por tanto dos juegos de zonas— para el mismo atleta.
//
// Se conserva la semántica de null: `detectMaxHR` devuelve 185 por defecto cuando no
// hay picos utilizables, y aquí eso debe seguir siendo "no se sabe" (n === 0), no un
// número inventado que los callers tomarían por medido.
export function estimateHrMax(activities) {
  const { value, n } = detectMaxHR(activities ?? []);
  return n > 0 ? value : null;
}

/**
 * Escanea el historial buscando tests de umbral. FCmax: `hr_max` si se pasa; si no,
 * estimación robusta (percentil 98 del último año) en vez del máximo absoluto.
 */
export async function detectThresholdTests(userId, { hr_max, from, to } = {}) {
  const all = await getActivities(userId);
  const hrMax = hr_max || estimateHrMax(all);
  const tests = filterActivities(all, { from, to, only_running: true })
    .map((a) => {
      const t = detectThresholdEffort(a, hrMax);
      return t ? { id: a.id, date: a.start_date, name: a.name, ...t } : null;
    })
    .filter(Boolean);
  return {
    hr_max_used: hrMax,
    hr_max_source: hr_max ? 'parámetro' : 'estimado (p98 últimos 12 meses)',
    count: tests.length,
    tests,
  };
}

// ── Tiempo en zonas de FC (distribución polarizada) ──────────────────────────
// Zonas como % de FCmax (modelo de 5 zonas). Clasifica cada split por su FC MEDIA
// desde los datos cacheados (sin stream punto a punto): aproximado pero suficiente
// para ver el reparto easy/moderado/hard y verificar la polarización.
const HR_ZONES = [
  { zone: 1, name: 'Z1 recuperación', lo: 0.50, hi: 0.60 },
  { zone: 2, name: 'Z2 aeróbico', lo: 0.60, hi: 0.70 },
  { zone: 3, name: 'Z3 tempo', lo: 0.70, hi: 0.80 },
  { zone: 4, name: 'Z4 umbral', lo: 0.80, hi: 0.90 },
  { zone: 5, name: 'Z5 VO2max', lo: 0.90, hi: 2 },
];
function zoneOf(hr, hrMax) {
  if (!hr || !hrMax) return null;
  const pct = hr / hrMax;
  if (pct < 0.50) return 1;                          // por debajo de Z1 → recuperación
  return (HR_ZONES.find((z) => pct >= z.lo && pct < z.hi) || HR_ZONES[4]).zone;
}
// Reparte el tiempo de una actividad en zonas: por split si hay FC por split; si no,
// toda la sesión a la zona de su FC media. Devuelve segundos por zona + no clasificado.
function activityZoneSeconds(a, hrMax) {
  const secs = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let unclassified = 0;
  const splits = Array.isArray(a.splits_metric) ? a.splits_metric : [];
  if (splits.some((s) => s.average_heartrate)) {
    for (const s of splits) {
      const t = s.moving_time || 0;
      const z = zoneOf(s.average_heartrate, hrMax);
      if (z && t) secs[z] += t; else unclassified += t;
    }
  } else if (a.average_heartrate && a.moving_time) {
    const z = zoneOf(a.average_heartrate, hrMax);
    if (z) secs[z] += a.moving_time; else unclassified += a.moving_time;
  } else {
    unclassified += a.moving_time || 0;
  }
  return { secs, unclassified };
}
const zonesReport = (secs) => {
  const total = Object.values(secs).reduce((s, v) => s + v, 0);
  const pct = (v) => (total ? round((v / total) * 100, 1) : 0);
  return {
    total_min: Math.round(total / 60),
    zones: HR_ZONES.map((z) => ({ zone: z.zone, name: z.name, minutes: Math.round(secs[z.zone] / 60), pct: pct(secs[z.zone]) })),
    // 3 zonas para polarización: fácil (Z1-2) / moderado (Z3) / duro (Z4-5).
    polarized: { easy_pct: pct(secs[1] + secs[2]), moderate_pct: pct(secs[3]), hard_pct: pct(secs[4] + secs[5]) },
  };
};

/**
 * Tiempo en zonas de FC en un rango. `granularity=weekly` da el reparto por semana
 * (para seguir la polarización). FCmax: `hr_max` o estimación robusta.
 */
export async function getTimeInZones(userId, { from, to, sport, hr_max, granularity = 'total' } = {}) {
  const all = await getActivities(userId);
  const hrMax = hr_max || estimateHrMax(all);
  const list = filterActivities(all, { from, to, sport, only_running: !sport });
  const totals = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  const byWeek = new Map();
  const per_activity = [];
  let unclassifiedSec = 0;
  for (const a of list) {
    const { secs, unclassified } = activityZoneSeconds(a, hrMax);
    unclassifiedSec += unclassified;
    const actTotal = Object.values(secs).reduce((s, v) => s + v, 0);
    if (!actTotal) continue;
    for (const z of [1, 2, 3, 4, 5]) totals[z] += secs[z];
    per_activity.push({ id: a.id, date: a.start_date, name: a.name, ...zonesReport(secs) });
    if (granularity === 'weekly') {
      const wk = mondayOf((a.start_date || '').slice(0, 10));
      const acc = byWeek.get(wk) || { week_start: wk, secs: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } };
      for (const z of [1, 2, 3, 4, 5]) acc.secs[z] += secs[z];
      byWeek.set(wk, acc);
    }
  }
  const out = {
    hr_max_used: hrMax,
    hr_max_source: hr_max ? 'parámetro' : 'estimado (p98 últimos 12 meses)',
    model: '5 zonas por % de FCmax (aprox. desde FC media por split)',
    activities: per_activity.length,
    unclassified_min: Math.round(unclassifiedSec / 60),
    ...zonesReport(totals),
  };
  if (granularity === 'weekly') {
    out.weeks = [...byWeek.values()]
      .sort((x, y) => x.week_start.localeCompare(y.week_start))
      .map((w) => ({ week_start: w.week_start, ...zonesReport(w.secs) }));
  } else {
    out.per_activity = per_activity;
  }
  return out;
}

const addDays = (iso, n) => {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return dayKey(d);
};

// Etiqueta de calidad de Garmin derivada del score (sleepScoreQuality): la semana en
// vivo no la trae, así que la reproducimos con el mismo mapeo que las cerradas
// (EXCELLENT ≥90, GOOD ≥80, FAIR ≥60, POOR <60) para no devolver null donde el resto
// da string.
const sleepQualityFromScore = (s) =>
  (s == null ? null : s >= 90 ? 'EXCELLENT' : s >= 80 ? 'GOOD' : s >= 60 ? 'FAIR' : 'POOR');

// Reconstruye una fila semanal desde noches sueltas (list_sleep_daily). Los campos
// semanales de Garmin son MEDIAS por noche, no sumas: verificado contra el cache
// (semana 27/7 → media de duration_min de sus 7 noches = 435 = avg_duration_min).
function weekFromNights(weekStart, nights) {
  const avg = (k) => {
    const vals = nights.map((n) => n[k]).filter((v) => v != null);
    return vals.length ? round(vals.reduce((a, b) => a + b, 0) / vals.length, 0) : null;
  };
  const score = avg('score');
  return {
    weekStart,
    weekEnd: nights.map((n) => n.date).sort().pop(),
    score,
    quality: sleepQualityFromScore(score),
    durationMin: avg('duration_min'),
    remMin: avg('rem_min'),
    deepMin: avg('deep_min'),
    lightMin: avg('light_min'),
    awakeMin: avg('awake_min'),
    daysCount: nights.length,
    fromDaily: true,
  };
}

/**
 * Sueño semanal. El cache (`garmin_sleep_data`) guarda ventanas RODANTES: cada ingest
 * ancló en el día en que se ejecutó, así que conviven 21/7–27/7 (mar–lun) y 27/7–2/8
 * (lun–dom) y el 27/7 salía en dos filas. Clavamos cada ventana a la semana ISO que
 * realmente cubre (el lunes de su punto medio) y devolvemos lunes–domingo canónico,
 * exponiendo `source_window` cuando la ventana de origen no coincide.
 *
 * La semana en curso nunca está en el cache (el ingest solo cierra semanas completas),
 * así que se reconstruye desde el sueño diario EN VIVO. La versión anterior leía una
 * clave `garmin_sleep_daily` que ningún ingest escribe: era código muerto.
 */
export async function getSleep(userId, { from, to } = {}) {
  const weeklyRows = (await readKey(userId, 'garmin_sleep_data')) || [];
  const today = dayKey(new Date());
  const thisMonday = mondayOf(today);
  // Una semana entra si SOLAPA el rango pedido, no solo si empieza dentro: pedir
  // desde el 1/8 debe devolver la semana que contiene el 1/8.
  const overlaps = (wk) => (!from || addDays(wk, 6) >= from) && (!to || wk <= to);

  const byWeek = new Map(); // lunes ISO -> fila elegida
  for (const r of weeklyRows) {
    if (!r.weekStart || !r.weekEnd) continue;
    const span = Math.round((Date.parse(r.weekEnd) - Date.parse(r.weekStart)) / 86400000);
    if (span < 5 || span > 8) continue; // descarta ventanas que no son semanales
    const wk = mondayOf(addDays(r.weekStart, Math.round(span / 2))); // semana ISO dominante
    if (!overlaps(wk)) continue;
    // Ante ventanas rivales gana la que ya arranca en lunes; a igualdad, la que
    // tiene más noches con datos.
    const rank = (x) => (x.weekStart === wk ? 100 : 0) + (x.daysCount ?? 0);
    const prev = byWeek.get(wk);
    if (!prev || rank(r) > rank(prev)) byWeek.set(wk, r);
  }

  // Semana en curso (y la anterior, si tampoco está) desde Garmin en vivo. Solo si el
  // rango pedido llega hasta hoy, para no pagar 14 requests en consultas históricas.
  if (overlaps(thisMonday) && !byWeek.has(thisMonday)) {
    try {
      const { getSleepDaily } = await import('./garmin-live.js');
      const { nights = [] } = await getSleepDaily(userId, {}); // por defecto, 14 días
      const groups = new Map();
      for (const n of nights) {
        const wk = mondayOf(n.date);
        if (byWeek.has(wk) || !overlaps(wk)) continue;
        if (!groups.has(wk)) groups.set(wk, []);
        groups.get(wk).push(n);
      }
      for (const [wk, ns] of groups) byWeek.set(wk, weekFromNights(wk, ns));
    } catch { /* sin credenciales o Garmin caído: seguimos solo con el cache */ }
  }

  let shiftedAny = false;
  const weeks = [...byWeek.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([wk, r]) => {
      const weekEnd = addDays(wk, 6);
      const shifted = !r.fromDaily && (r.weekStart !== wk || r.weekEnd !== weekEnd);
      if (shifted) shiftedAny = true;
      return {
        week_start: wk,
        week_end: weekEnd,
        partial: wk === thisMonday,
        source: r.fromDaily ? 'daily_live' : 'weekly_cache',
        days_with_data: r.daysCount ?? null,
        score: r.score ?? null,
        quality: r.quality ?? null,
        // Todos los campos de fases son MEDIA POR NOCHE, no total semanal.
        avg_duration_min: r.durationMin ?? null,
        avg_rem_min: r.remMin ?? null,
        avg_deep_min: r.deepMin ?? null,
        avg_light_min: r.lightMin ?? null,
        avg_awake_min: r.awakeMin ?? null,
        ...(shifted ? { source_window: { start: r.weekStart, end: r.weekEnd } } : {}),
      };
    });

  const note = shiftedAny
    ? 'Algunas semanas vienen de ventanas rodantes del ingest (ver source_window): ' +
      'la media corresponde a esos 7 días, desplazados respecto al lunes–domingo mostrado.'
    : null;
  return { count: weeks.length, weeks, ...(note ? { note } : {}) };
}

// ── Carreras objetivo + plan de entrenamiento ───────────────────────────────
// Misma clave que usa el front (`target_races` en cloudStorage): una lista JSON
// de { id, name, date, distance, goalTimeMin, plan }. `plan` es texto libre en
// CUALQUIER formato (tabla semanal, markdown, notas sueltas): no se parsea, se
// guarda tal cual para que el modelo lo lea y lo reescriba.
const TARGET_RACES_KEY = 'target_races';

// parseTimeToMinutes / formatMinutes / daysUntil vienen de src/lib/timeFormat:
// eran una copia del front y ya habían divergido (formatMinutes devolvía '' allí
// y null aquí). Se re-exporta parseTimeToMinutes porque forma parte de la API
// pública de este módulo.
export { parseTimeToMinutes };

async function readTargetRaces(userId) {
  const list = await readKeyFresh(userId, TARGET_RACES_KEY);
  return Array.isArray(list) ? list : [];
}

/**
 * Id de la carrera OBJETIVO PRINCIPAL (espejo de getPrimaryTargetRace del front):
 * la marcada con `primary` y, si no hay ninguna, la próxima futura. Es la carrera
 * sobre la que se basan planes, predicciones y análisis; las demás son informativas.
 */
// ── Resultado real de una carrera objetivo ──────────────────────────────────
// Espejo de src/lib/raceResults.js: se empareja por FECHA (el nombre de la
// actividad casi nunca coincide con el del evento) y, si ese día hay varias, se
// elige la más cercana a la distancia oficial. Cierra el ciclo: el modelo puede
// contrastar lo que se planeó con lo que de verdad pasó.
// Las distancias oficiales salen de la tabla única (src/lib/raceDistances). Aquí
// la media estaba en 21098 m, medio metro por encima de la que usa el front, así
// que `distance_delta_m` no cuadraba con lo que enseña la UI.

function findRaceActivity(race, activities) {
  if (!race?.date) return null;
  const target = DISTANCE_M[race.distance] || null;
  const sameDay = activities.filter((a) => isRunning(a)
    && String(a.start_date_local || a.start_date || '').slice(0, 10) === race.date
    && a.distance > 0);
  if (!sameDay.length) return null;
  const candidates = target ? sameDay.filter((a) => a.distance >= target * 0.8) : sameDay;
  const pool = candidates.length ? candidates : sameDay;
  if (!target) return pool.reduce((best, a) => (a.distance > best.distance ? a : best), pool[0]);
  return pool.reduce((best, a) => (
    Math.abs(a.distance - target) < Math.abs(best.distance - target) ? a : best
  ), pool[0]);
}

function shapeRaceResult(race, activity) {
  if (!activity) return null;
  const timeMin = (activity.moving_time || 0) / 60;
  if (!timeMin) return null;
  const distanceM = Math.round(activity.distance);
  const officialM = DISTANCE_M[race.distance] || null;
  const goal = race.goalTimeMin ?? null;
  // Espejo de buildRaceResult: con menos del 95 % de la distancia la prueba no se
  // terminó, y su tiempo no se compara con el objetivo.
  const incomplete = officialM != null && distanceM < officialM * 0.95;
  const judged = goal != null && !incomplete;
  return {
    activity_id: activity.id,
    activity_name: activity.name || null,
    time_min: round(timeMin),
    pace_min_km: distanceM > 0 ? round(timeMin / (distanceM / 1000)) : null,
    distance_m: distanceM,
    // > 0 significa que se corrió MÁS que la distancia oficial: el tiempo es una
    // cota superior del tiempo a esa distancia. Nunca se reescala.
    distance_delta_m: officialM != null ? Math.round(distanceM - officialM) : null,
    avg_hr: activity.average_heartrate || null,
    elevation_gain: activity.total_elevation_gain ?? null,
    goal_time_min: goal,
    incomplete,
    delta_min: judged ? round(timeMin - goal) : null,   // negativo = cumplido
    achieved: judged ? timeMin <= goal : null,
  };
}

function primaryRaceId(list) {
  const marked = list.find((r) => r.primary);
  if (marked) return marked.id;
  const next = list
    .filter((r) => (daysUntil(r.date) ?? -1) >= 0)
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')))[0];
  return next ? next.id : null;
}

/**
 * Espejo de ensurePrimary del front: crear una carrera NO le quita el puesto a la
 * que ya mandaba. Sin marca explícita la principal es la próxima futura, así que
 * se fija esa antes de que una carrera más cercana se la robe en silencio; si no
 * había ninguna candidata, la principal pasa a ser la recién creada.
 */
function ensurePrimary(list, prevList, fallbackId) {
  if (list.some((r) => r.primary)) return;
  const keepId = primaryRaceId(prevList) ?? fallbackId;
  if (!keepId) return;
  for (const r of list) if (r.id === keepId) r.primary = true;
}

// La heurística de formato del plan (detectPlanFormat) es la de
// src/lib/planFormat: el modelo necesita saber en qué está escrito para editarlo
// sin cambiarle el formato. Los 9 regex de markdown estaban duplicados aquí.
export { detectPlanFormat };

function shapeRace(r, { include_plan = true, primary_id = undefined, activities = null } = {}) {
  const days = daysUntil(r.date);
  const plan = typeof r.plan === 'string' ? r.plan : null;
  return {
    id: r.id,
    name: r.name ?? null,
    date: r.date || null,
    // Hora del disparo (HH:MM local del evento): el plan cuelga de ella el
    // desayuno, la salida de casa y el calentamiento.
    start_time: r.startTime || null,
    distance: r.distance ?? null,
    goal_time: formatMinutes(r.goalTimeMin) || null,
    goal_time_min: r.goalTimeMin ?? null,
    days_until: days,
    is_past: days == null ? null : days < 0,
    // Principal EFECTIVA: la marcada o, en su defecto, la próxima futura.
    is_primary: primary_id === undefined ? !!r.primary : r.id === primary_id,
    // Resultado real, solo si la carrera ya se corrió y se encuentra la actividad.
    ...(activities && (days ?? 0) < 0
      ? { result: shapeRaceResult(r, findRaceActivity(r, activities)) }
      : {}),
    has_plan: !!(plan && plan.trim()),
    plan_format: detectPlanFormat(plan),
    plan_updated_at: r.planUpdatedAt ?? null,
    ...(include_plan ? { plan } : { plan_chars: plan ? plan.length : 0 }),
  };
}

/**
 * Lista las carreras objetivo del usuario. `include_plan: false` devuelve solo
 * los metadatos (los planes pueden ser largos y saturar el contexto).
 */
export async function listTargetRaces(userId, { include_past = false, include_plan = true } = {}) {
  const list = await readTargetRaces(userId);
  const primary_id = primaryRaceId(list);
  const kept = list
    .filter((r) => include_past || (daysUntil(r.date) ?? 0) >= 0)
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
  // El histórico solo se carga si hay alguna carrera ya corrida que emparejar.
  const activities = kept.some((r) => (daysUntil(r.date) ?? 0) < 0)
    ? await getActivities(userId)
    : null;
  const races = kept.map((r) => shapeRace(r, { include_plan, primary_id, activities }));
  return {
    count: races.length,
    primary_race_id: primary_id,
    note: 'La carrera con is_primary=true es el OBJETIVO PRINCIPAL: úsala como referencia '
      + 'para planes, predicciones y análisis. Las demás son informativas.',
    races,
  };
}

/** Una carrera concreta por id (con su plan completo). */
export async function getTargetRace(userId, raceId) {
  const list = await readTargetRaces(userId);
  const race = list.find((r) => String(r.id) === String(raceId));
  if (!race) return { error: `No existe la carrera objetivo "${raceId}"` };
  const activities = (daysUntil(race.date) ?? 0) < 0 ? await getActivities(userId) : null;
  return shapeRace(race, { primary_id: primaryRaceId(list), activities });
}

/**
 * Marca una carrera como objetivo principal y desmarca el resto. Con `raceId`
 * null se quita la marca (vuelve a mandar la próxima futura por defecto).
 */
export async function setPrimaryTargetRace(userId, raceId) {
  const list = await readTargetRaces(userId);
  if (raceId != null && !list.some((r) => String(r.id) === String(raceId))) {
    return { error: `No existe la carrera objetivo "${raceId}"` };
  }
  const next = list.map((r) => (
    String(r.id) === String(raceId) ? { ...r, primary: true } : { ...r, primary: false }
  ));
  await writeKey(userId, TARGET_RACES_KEY, next);
  const primary_id = primaryRaceId(next);
  const race = next.find((r) => r.id === primary_id);
  return { ok: true, primary_race_id: primary_id, race: race ? shapeRace(race, { primary_id }) : null };
}

/**
 * Crea o actualiza una carrera objetivo. Sin `race_id` crea una nueva; con él
 * hace MERGE parcial (solo se tocan los campos enviados), de modo que se puede
 * escribir el plan sin reenviar nombre/fecha/objetivo.
 */
export async function upsertTargetRace(userId, {
  race_id, name, date, start_time, distance, goal_time, plan, append_plan, set_primary,
} = {}) {
  const list = await readTargetRaces(userId);
  const prevList = list.map((r) => ({ ...r }));
  const idx = race_id ? list.findIndex((r) => String(r.id) === String(race_id)) : -1;
  if (race_id && idx < 0) return { error: `No existe la carrera objetivo "${race_id}"` };
  if (!race_id && !name) return { error: 'Falta `name` para crear una carrera objetivo' };
  if (distance && !RACE_KEYS.includes(distance)) {
    return { error: `distance debe ser una de: ${RACE_KEYS.join(', ')}` };
  }
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { error: 'date debe tener formato YYYY-MM-DD' };
  }
  let startTime;
  if (start_time !== undefined) {
    startTime = String(start_time ?? '').trim();
    if (startTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime)) {
      return { error: 'start_time debe tener formato HH:MM (24h)' };
    }
  }
  let goalTimeMin;
  if (goal_time != null) {
    goalTimeMin = parseTimeToMinutes(goal_time);
    if (goal_time !== '' && goalTimeMin == null) {
      return { error: 'goal_time no válido. Usa h:mm:ss, mm:ss o minutos' };
    }
  }

  const prev = idx >= 0 ? list[idx] : {};
  const prevPlan = typeof prev.plan === 'string' ? prev.plan : '';
  const nextPlan = append_plan
    ? (prevPlan ? `${prevPlan}\n${append_plan}` : append_plan)
    : (plan !== undefined ? plan : prev.plan);

  const race = {
    ...prev,
    id: prev.id || (globalThis.crypto?.randomUUID?.() ?? String(Date.now())),
    ...(name !== undefined ? { name } : {}),
    ...(date !== undefined ? { date } : {}),
    ...(startTime !== undefined ? { startTime } : {}),
    ...(distance !== undefined ? { distance } : {}),
    ...(goalTimeMin !== undefined ? { goalTimeMin } : {}),
    ...(nextPlan !== undefined ? { plan: nextPlan } : {}),
    // Sello sólo si cambia el texto del plan: tocar nombre o fecha no lo "actualiza".
    ...(nextPlan !== undefined && nextPlan !== prevPlan
      ? { planUpdatedAt: String(nextPlan || '').trim() ? new Date().toISOString() : undefined }
      : {}),
  };
  if (!race.distance) race.distance = '21k';

  if (idx >= 0) list[idx] = race;
  else list.push(race);
  list.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

  // Objetivo principal: excluyente, así que marcar una desmarca las demás.
  if (set_primary != null) {
    for (const r of list) r.primary = set_primary ? r.id === race.id : false;
  } else {
    ensurePrimary(list, prevList, race.id);
  }

  await writeKey(userId, TARGET_RACES_KEY, list);
  const primary_id = primaryRaceId(list);
  const savedPlan = typeof race.plan === 'string' ? race.plan : '';
  const warnings = truncatedHtmlWarning(savedPlan);
  return {
    ok: true,
    created: idx < 0,
    primary_race_id: primary_id,
    // Lo que de verdad quedó guardado: si no cuadra con lo que se quiso enviar,
    // el argumento llegó cortado.
    plan_chars: savedPlan.length,
    ...(warnings.length ? { warnings } : {}),
    race: shapeRace(race, { primary_id, include_plan: false }),
  };
}

/**
 * Un documento HTML sin cierre casi siempre es un argumento de tool truncado por
 * el camino (un plan de ~10k caracteres que acabó a mitad del <style>). No se
 * rechaza —el plan se puede escribir a trozos con append_plan, y los trozos
 * intermedios están incompletos por definición— pero se avisa en la respuesta.
 */
function truncatedHtmlWarning(plan) {
  const isDoc = /<!doctype html|<html[\s>]/i.test(plan);
  if (!isDoc || /<\/html>\s*$/i.test(plan)) return [];
  return [
    `El plan es un documento HTML sin </html> (${plan.length} caracteres guardados): parece CORTADO. `
    + 'Si no lo estás escribiendo a trozos con append_plan, el argumento se truncó por tamaño: '
    + 'reenvíalo en trozos con append_plan, quita el CSS, o vuelca las sesiones con upsert_planned_workouts.',
  ];
}

/** Borra una carrera objetivo (y su plan) por id. */
export async function deleteTargetRace(userId, raceId) {
  const list = await readTargetRaces(userId);
  const next = list.filter((r) => String(r.id) !== String(raceId));
  if (next.length === list.length) return { error: `No existe la carrera objetivo "${raceId}"` };
  await writeKey(userId, TARGET_RACES_KEY, next);
  return { ok: true, deleted: String(raceId), remaining: next.length };
}

// ── Planes de entrenamiento (Supabase, mismo dato que la app) ──────────────
// A diferencia de target_races (plan = texto libre) o del plan semanal del
// Entrenador IA (plantilla por día de la semana que caduca a los 7 días), aquí
// cada entreno lleva su fecha exacta YYYY-MM-DD y no caduca. Puede haber varios
// planes a la vez. Mismo almacén y mismo dato que lee/escribe src/lib/trainingPlans.
const TRAINING_PLANS_KEY = 'training_plans';
const WORKOUT_STATUSES = ['planned', 'done', 'skipped'];

async function readTrainingPlans(userId) {
  const list = await readKeyFresh(userId, TRAINING_PLANS_KEY);
  return Array.isArray(list) ? list : [];
}

// `ctx.byDay` (carreras por día, lib/planActuals) añade lo corrido de verdad. El
// estado efectivo sigue el MISMO criterio que el marcado automático de la app
// (autoDoneCandidates): un entreno pendiente con carrera ese día cuenta como
// hecho, salvo que su estado se haya fijado a mano.
function shapeWorkout(w, { byDay = null, todayISO = null } = {}) {
  const stored = WORKOUT_STATUSES.includes(w.status) ? w.status : 'planned';
  const actual = byDay && w.date && todayISO && w.date <= todayISO ? workoutActual(w, byDay) : null;
  const auto = stored === 'planned' && !w.status_manual && !!actual && !isRestWorkout(w);
  return {
    id: w.id,
    date: w.date || null,
    // Deducida del tipo si el entreno es anterior al protocolo (`category_inferred`).
    category: workoutCategory(w),
    ...(WORKOUT_CATEGORIES.includes(w.category) ? {} : { category_inferred: true }),
    type: w.type || null,
    summary: w.summary || null,
    key_rule: w.key_rule || null,
    status: auto ? 'done' : stored,
    ...(auto ? { status_auto: true } : {}),
    distance_km: Number.isFinite(w.distance_km) ? w.distance_km : null,
    duration_min: Number.isFinite(w.duration_min) ? w.duration_min : null,
    coach_note: w.coach_note || null,
    on_watch: w.garmin_workout_id ? { garmin_workout_id: w.garmin_workout_id, date: w.garmin_date || null } : null,
    structured_workout: Array.isArray(w.structured_workout) ? w.structured_workout : null,
    ...(byDay ? {
      actual: actual ? {
        ...actual,
        pace: actual.pace_min_km != null ? formatMinutes(actual.pace_min_km) : null,
        pace_min_km: actual.pace_min_km != null ? round(actual.pace_min_km) : null,
      } : null,
    } : {}),
  };
}

// `races` resuelve el raceId a nombre/fecha para que el modelo no tenga que
// cruzarlo a mano con list_target_races. Un raceId huérfano (carrera borrada)
// sale con race: null, no como error.
function shapePlan(p, { include_workouts = true, races = [], byDay = null, todayISO = null } = {}) {
  const workouts = Array.isArray(p.workouts)
    ? [...p.workouts].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')))
    : [];
  const race = p.raceId ? races.find((r) => String(r.id) === String(p.raceId)) : null;
  const shaped = workouts.map((w) => shapeWorkout(w, { byDay, todayISO }));
  return {
    id: p.id,
    name: p.name ?? null,
    race_id: race ? race.id : null,
    race: race ? { name: race.name ?? null, date: race.date || null, distance: race.distance ?? null, days_until: daysUntil(race.date) } : null,
    workout_count: workouts.length,
    done_count: shaped.filter((w) => w.status === 'done').length,
    first_date: workouts[0]?.date || null,
    last_date: workouts[workouts.length - 1]?.date || null,
    ...(byDay ? { weeks: weeklyVolume(p, byDay, todayISO) } : {}),
    ...(include_workouts ? { workouts: shaped } : {}),
  };
}

/** Contexto de lo corrido (carreras por día + hoy), solo cuando hace falta: pesa. */
async function actualsContext(userId) {
  return { byDay: runsByDay(await getActivities(userId)), todayISO: dayKey(new Date()) };
}

/**
 * Lista los planes de entrenamiento del usuario. Sin entrenos por defecto (pueden
 * ser muchos); con `include_workouts` trae además lo corrido y el volumen semanal.
 */
export async function listTrainingPlans(userId, { include_workouts = false } = {}) {
  const [list, races] = await Promise.all([readTrainingPlans(userId), readTargetRaces(userId)]);
  const ctx = include_workouts ? await actualsContext(userId) : {};
  return { count: list.length, plans: list.map((p) => shapePlan(p, { include_workouts, races, ...ctx })) };
}

/** Un plan concreto con todos sus entrenos, lo corrido de cada uno y el volumen por semana. */
export async function getTrainingPlan(userId, planId) {
  const [list, races] = await Promise.all([readTrainingPlans(userId), readTargetRaces(userId)]);
  const plan = list.find((p) => String(p.id) === String(planId));
  if (!plan) return { error: `No existe el plan "${planId}"` };
  return shapePlan(plan, { include_workouts: true, races, ...(await actualsContext(userId)) });
}

/**
 * Crea (sin plan_id) o edita (con plan_id) un plan de entrenamiento. `race_id`
 * lo vincula a una carrera objetivo; null lo desvincula; omitido no lo toca.
 */
export async function upsertTrainingPlan(userId, { plan_id, name, race_id } = {}) {
  const [list, races] = await Promise.all([readTrainingPlans(userId), readTargetRaces(userId)]);
  const idx = plan_id ? list.findIndex((p) => String(p.id) === String(plan_id)) : -1;
  if (plan_id && idx < 0) return { error: `No existe el plan "${plan_id}"` };
  if (!plan_id && !name) return { error: 'Falta `name` para crear un plan' };
  if (race_id != null && !races.some((r) => String(r.id) === String(race_id))) {
    return { error: `No existe la carrera objetivo "${race_id}" (usa list_target_races)` };
  }
  const plan = {
    ...(idx >= 0 ? list[idx] : { id: globalThis.crypto?.randomUUID?.() ?? String(Date.now()), workouts: [] }),
    ...(name !== undefined ? { name } : {}),
    ...(race_id !== undefined ? { raceId: race_id } : {}),
  };
  if (idx >= 0) list[idx] = plan; else list.push(plan);
  await writeKey(userId, TRAINING_PLANS_KEY, list);
  return { ok: true, created: idx < 0, plan: shapePlan(plan, { include_workouts: false, races }) };
}

/** Borra un plan de entrenamiento entero (y todos sus entrenos) por id. */
export async function deleteTrainingPlan(userId, planId) {
  const list = await readTrainingPlans(userId);
  const next = list.filter((p) => String(p.id) !== String(planId));
  if (next.length === list.length) return { error: `No existe el plan "${planId}"` };
  await writeKey(userId, TRAINING_PLANS_KEY, next);
  return { ok: true, deleted: String(planId), remaining: next.length };
}

/**
 * Crea o edita un entreno planificado dentro de un plan, por fecha. Sin
 * `workout_id` crea uno nuevo (`date` y `type` obligatorios); con él hace MERGE
 * parcial, igual que upsert_target_race. `structured_workout` sigue el mismo
 * formato que el planificador IA de la app (fases con duration_min/pace/hr/
 * reps/recovery/description), opcional.
 */
export async function upsertPlannedWorkout(userId, { plan_id, ...args } = {}) {
  const list = await readTrainingPlans(userId);
  const plan = list.find((p) => String(p.id) === String(plan_id));
  if (!plan) return { error: `No existe el plan "${plan_id}"` };
  const res = applyWorkout(plan, args);
  if (res.error) return res;
  await writeKey(userId, TRAINING_PLANS_KEY, list);
  const protocol_warnings = lintWorkout(res.workout);
  return {
    ok: true,
    created: res.created,
    plan_id: plan.id,
    workout: shapeWorkout(res.workout),
    ...(protocol_warnings.length ? { protocol_warnings } : {}),
  };
}

// Tope de entrenos por llamada en lote: un bloque de 16 semanas con 6-7 sesiones
// cabe de sobra, y acota el tamaño del blob que se reescribe.
const MAX_BULK_WORKOUTS = 150;

/**
 * Varios entrenos de un plan en UNA llamada y UNA escritura (volcar un bloque
 * entero). Todo o nada: si alguno no es válido no se guarda ninguno y se devuelve
 * el índice y el motivo de cada fallo, para corregirlo y reenviar la lista.
 */
export async function upsertPlannedWorkouts(userId, { plan_id, workouts } = {}) {
  if (!Array.isArray(workouts) || !workouts.length) return { error: 'Falta `workouts`: lista de entrenos' };
  if (workouts.length > MAX_BULK_WORKOUTS) return { error: `Máximo ${MAX_BULK_WORKOUTS} entrenos por llamada` };
  const list = await readTrainingPlans(userId);
  const plan = list.find((p) => String(p.id) === String(plan_id));
  if (!plan) return { error: `No existe el plan "${plan_id}"` };
  const results = workouts.map((w) => applyWorkout(plan, w || {}));
  const errors = results.map((r, index) => (r.error ? { index, error: r.error } : null)).filter(Boolean);
  if (errors.length) return { error: 'No se ha guardado nada: corrige los entrenos con error', errors };
  await writeKey(userId, TRAINING_PLANS_KEY, list);
  // Avisos del protocolo solo de los entrenos que los tienen, con su índice.
  const protocol_warnings = results
    .map((r, index) => ({ index, date: r.workout.date, warnings: lintWorkout(r.workout) }))
    .filter((x) => x.warnings.length);
  return {
    ok: true,
    plan_id: plan.id,
    created: results.filter((r) => r.created).length,
    updated: results.filter((r) => !r.created).length,
    workouts: results.map((r) => ({ id: r.workout.id, date: r.workout.date, type: r.workout.type, created: r.created })),
    ...(protocol_warnings.length ? { protocol_warnings } : {}),
  };
}

/**
 * Aplica un entreno sobre `plan` en memoria (crea o hace merge parcial) y
 * devuelve `{ workout, created }` o `{ error }`. No escribe: lo hace quien llama,
 * una sola vez.
 */
function applyWorkout(plan, {
  workout_id, date, type, summary, status, structured_workout,
  distance_km, duration_min, coach_note, category, key_rule,
} = {}) {
  if (category != null && !WORKOUT_CATEGORIES.includes(category)) {
    return { error: `category debe ser una de: ${WORKOUT_CATEGORIES.join(', ')}` };
  }
  if (!Array.isArray(plan.workouts)) plan.workouts = [];
  const idx = workout_id ? plan.workouts.findIndex((w) => String(w.id) === String(workout_id)) : -1;
  if (workout_id && idx < 0) return { error: `No existe el entreno "${workout_id}" en el plan "${plan.id}"` };
  if (!workout_id && (!date || !type)) return { error: 'Faltan `date` y `type` para crear un entreno' };
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: 'date debe tener formato YYYY-MM-DD' };
  if (status && !WORKOUT_STATUSES.includes(status)) return { error: `status debe ser una de: ${WORKOUT_STATUSES.join(', ')}` };
  for (const [k, v] of [['distance_km', distance_km], ['duration_min', duration_min]]) {
    if (v != null && !(Number.isFinite(v) && v >= 0)) return { error: `${k} debe ser un número >= 0 (null para borrarlo)` };
  }
  if (structured_workout != null && !Array.isArray(structured_workout)) {
    return { error: 'structured_workout debe ser una lista de fases (null para borrarla)' };
  }

  // null borra el campo opcional; undefined (omitido) no lo toca.
  const setOpt = (obj, key, v) => {
    if (v === undefined) return;
    if (v === null || v === '') delete obj[key]; else obj[key] = v;
  };
  const workout = {
    ...(idx >= 0 ? plan.workouts[idx] : { id: globalThis.crypto?.randomUUID?.() ?? String(Date.now()), status: 'planned' }),
    ...(date !== undefined ? { date } : {}),
    ...(type !== undefined ? { type } : {}),
    // Un estado fijado explícitamente no lo pisa el marcado automático de la app.
    ...(status !== undefined ? { status, status_manual: true } : {}),
  };
  setOpt(workout, 'summary', summary);
  setOpt(workout, 'category', category);
  setOpt(workout, 'key_rule', key_rule);
  setOpt(workout, 'distance_km', distance_km);
  setOpt(workout, 'duration_min', duration_min);
  setOpt(workout, 'coach_note', coach_note);
  setOpt(workout, 'structured_workout', structured_workout);
  if (idx >= 0) plan.workouts[idx] = workout; else plan.workouts.push(workout);
  plan.workouts.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
  return { workout, created: idx < 0 };
}

/** Borra un entreno planificado de un plan por id. */
export async function deletePlannedWorkout(userId, planId, workoutId) {
  const list = await readTrainingPlans(userId);
  const plan = list.find((p) => String(p.id) === String(planId));
  if (!plan) return { error: `No existe el plan "${planId}"` };
  const before = (plan.workouts || []).length;
  plan.workouts = (plan.workouts || []).filter((w) => String(w.id) !== String(workoutId));
  if (plan.workouts.length === before) return { error: `No existe el entreno "${workoutId}" en el plan "${planId}"` };
  await writeKey(userId, TRAINING_PLANS_KEY, list);
  return { ok: true, deleted: String(workoutId), remaining: plan.workouts.length };
}

// ── Velocidad crítica ───────────────────────────────────────────────────────
// El modelo vive ENTERO en src/lib/criticalSpeed.js (curva mean-max + ajuste de
// dos parámetros d = CS·t + D′), compartido con la UI para que la tool y la
// pestaña no den dos velocidades críticas distintas. Aquí solo se presenta:
// redondeos y tiempos formateados para la respuesta MCP.
//   CS  velocidad crítica (m/s): mayor intensidad sostenible en estado estable;
//       es el umbral MEDIDO del atleta, no una estimación de tablas.
//   D′  reserva anaeróbica (m): metros disponibles por encima de CS.
// Solo es válido de ~2 a ~30 min: por debajo manda la potencia anaeróbica y por
// encima aparece una fatiga que el modelo ignora, así que en media y maratón
// predice tiempos DEMASIADO BUENOS. Las predicciones fuera de rango se marcan.

/** Punto de la curva compartida → forma de la respuesta MCP. */
const csPoint = (p) => ({
  id: p.id,
  distance_m: p.distance_m,
  time_s: p.time_s,
  time: fmtTime(p.time_s),
  pace_min_km: round(p.pace_min_km),
  date: p.date,
  activity_id: p.activity_id,
  activity_name: p.activity_name,
  source: p.source,
});

/** Ajuste compartido → forma de la respuesta MCP (null si no hay ajuste). */
/**
 * `points` = la curva cruda, para saber de cuántas ACTIVIDADES distintas salen los
 * esfuerzos usados. Un r² de 0,9987 con cinco de los seis puntos sacados de la misma
 * sesión no es un buen ajuste: es la curva de potencia de UN día, donde los tramos
 * cortos y largos están correlacionados por construcción (el de 3 min contiene al de
 * 2 min). El modelo se lee entonces como muy fiable cuando en realidad no ha visto
 * al atleta rendir en más de un estado de forma.
 */
const CS_MIN_ACTIVITIES = 3;

const csFitOut = (fit, points = []) => {
  if (!fit) return null;
  const used = new Set(fit.used_ids);
  const acts = new Set(points.filter((p) => used.has(p.id)).map((p) => p.activity_id).filter(Boolean));
  const nAct = acts.size;
  const dates = [...new Set(points.filter((p) => used.has(p.id)).map((p) => p.date).filter(Boolean))].sort();
  // Sin `points` no se sabe de cuántas actividades salen los esfuerzos. Eso NO es
  // "vienen de muchas": n_activities 0 con concentrated false se leía como ajuste
  // limpio y tapaba justo la advertencia que este bloque existe para dar.
  const known = points.length > 0;
  const concentrated = known && nAct > 0 && nAct < CS_MIN_ACTIVITIES;
  return {
    cs_m_s: round(fit.cs_m_s, 3),
    cs_pace_min_km: round(fit.cs_pace_min_km),
    cs_pace: fmtTime(1000 / fit.cs_m_s),
    d_prime_m: Math.round(fit.d_prime_m),
    r2: round(fit.r2, 4),
    n: fit.n,
    // Independencia de los puntos: `n` esfuerzos de una sola actividad NO son n
    // observaciones independientes, y r² no lo distingue.
    n_activities: known ? nAct : null,
    span_days: !known ? null : (dates.length > 1
      ? Math.round((Date.parse(dates[dates.length - 1]) - Date.parse(dates[0])) / 86400000)
      : 0),
    concentrated,
    r2_caveat: !known
      ? `No se puede comprobar la independencia de los ${fit.n} esfuerzos (sin la curva de `
        + 'origen): trata el r² con reservas hasta verlo en critical_speed.'
      : concentrated
      ? `r² ${round(fit.r2, 4)} es engañoso: los ${fit.n} esfuerzos salen de solo `
        + `${nAct} actividad(es). Los tramos de una misma sesión se solapan entre sí, así `
        + `que el ajuste es casi perfecto por construcción. Hacen falta esfuerzos de `
        + `${CS_MIN_ACTIVITIES}+ días distintos para creerse CS y D′.`
      : null,
    used_efforts: fit.used_ids,
    valid_window: '2-30 min',
  };
};

/**
 * Curva de mejores esfuerzos + ajuste de velocidad crítica + predicciones.
 * `compare_previous` añade la curva del periodo anterior de igual duración para
 * ver hacia dónde se ha movido (si mejoran los cortos o la resistencia).
 */
export async function getCriticalSpeed(userId, { from = null, to = null, compare_previous = false } = {}) {
  const activities = await getActivities(userId);
  const rawCurve = buildMeanMaxCurve(activities, { from, to });
  const fit = fitCriticalSpeed(rawCurve);
  const fitOut = csFitOut(fit, rawCurve);
  const curve = rawCurve.map(csPoint);

  if (!fit) {
    return {
      error: 'No hay suficientes esfuerzos a tope de entre 2 y 30 min para ajustar el modelo (hacen falta 3).',
      efforts_found: curve.length,
      curve,
    };
  }

  const predictions = RACE_DISTANCES.map(({ id, m }) => {
    const p = predictTime(fit, m);
    const real = curve.find((c) => c.id === id);
    return {
      distance: id,
      distance_m: m,
      model_time: fmtTime(p.time_s),
      model_time_s: Math.round(p.time_s),
      model_pace_min_km: round(p.pace_min_km),
      // Fuera de la ventana el modelo ignora la fatiga: es COTA INFERIOR de tiempo.
      optimistic: p.optimistic,
      best_time: real ? real.time : null,
      best_time_s: real ? real.time_s : null,
      delta_s: real ? Math.round(real.time_s - p.time_s) : null,
    };
  });

  let previous = null;
  if (compare_previous && from) {
    const span = Date.parse(to || new Date().toISOString().slice(0, 10)) - Date.parse(from);
    if (span > 0) {
      const prevFrom = new Date(Date.parse(from) - span).toISOString().slice(0, 10);
      const prevCurve = buildMeanMaxCurve(activities, { from: prevFrom, to: from });
      const prev = csFitOut(fitCriticalSpeed(prevCurve), prevCurve);
      previous = prev
        ? {
          from: prevFrom, to: from,
          cs_pace: prev.cs_pace, cs_m_s: prev.cs_m_s, d_prime_m: prev.d_prime_m, r2: prev.r2, n: prev.n,
          n_activities: prev.n_activities, concentrated: prev.concentrated,
          cs_change_m_s: round(fitOut.cs_m_s - prev.cs_m_s, 3),
          d_prime_change_m: fitOut.d_prime_m - prev.d_prime_m,
        }
        : { from: prevFrom, to: from, error: 'Sin ajuste en el periodo anterior' };
    }
  }

  return {
    range: { from, to },
    fit: fitOut,
    predictions,
    curve,
    previous,
    note: 'CS es el umbral medido del atleta y D′ su reserva anaeróbica. El ajuste solo usa '
      + 'esfuerzos de 2-30 min; las predicciones con optimistic=true ignoran la fatiga de las '
      + 'pruebas largas y son una cota inferior del tiempo, no un pronóstico: para media y '
      + 'maratón usa predict_races, que es lo que enseña la app y descarta este modelo fuera '
      + 'de su ventana.',
  };
}

// ── Predicción de marcas ────────────────────────────────────────────────────
// Mismo predictor que la app (`src/lib/racePrediction.js`): media de VDOT, CS
// dentro de su ventana de validez y Riegel con exponente individualizado, con
// monotonía impuesta. Existe como tool para que el coach por MCP y la pestaña
// de predicción no den dos números distintos a la misma pregunta: `critical_speed`
// publica el modelo de CS a secas, que en media y maratón es el más optimista de
// los tres y el que este ensemble descarta precisamente ahí.

/** Un ítem de `predictRaces` → forma de la respuesta MCP. */
const predictionOut = (it) => ({
  distance: it.key,
  label: it.label,
  distance_m: it.distanceM,
  time: fmtTime(it.timeSeconds),
  time_s: it.timeSeconds,
  pace_min_km: round(it.paceSec / 60),
  pace: fmtTime(it.paceSec),
  confidence: it.confidence,
  // Cada modelo por separado, en segundos: sirve para ver de dónde sale la media
  // y si alguno se descolgó. `cs` ausente = fuera de la ventana 2-30 min.
  models: Object.fromEntries(Object.entries(it.models).map(([k, v]) => [k, Math.round(v)])),
  // Desacuerdo relativo entre modelos (0,05 = 5 % del tiempo mediano).
  spread: round(it.spread, 3),
  adjusted_for_monotonicity: it.adjustedForMonotonicity || false,
});

/**
 * Predicción determinista de 5K/10K/21K/42K con los tres modelos ajustados sobre
 * el histórico del atleta. Es la respuesta canónica a "¿qué tiempo puedo hacer?".
 */
export async function getRacePrediction(userId, { months = DEFAULT_WINDOW_MONTHS } = {}) {
  const activities = await getActivities(userId);
  const p = predictRaces(activities, { months });

  if (!p.items.length) {
    return { error: `No se pudo predecir: ${p.reason}`, window_months: months };
  }

  return {
    window_months: months,
    predictions: p.items.map(predictionOut),
    // El ancla es el esfuerzo máximo del que cuelga Riegel: si es viejo, la
    // predicción describe la forma de entonces (y la confianza ya lo recoge).
    anchor: { ...csPoint(p.anchor), age_days: p.anchorAgeDays },
    models: {
      vdot: p.vdot,
      cs: csFitOut(p.cs, p.curve),
      riegel: { exponent: round(p.riegel.exponent, 3), fitted: p.riegel.fitted, n: p.riegel.n },
    },
    note: 'Media de los tres modelos ajustados sobre los MISMOS datos del atleta (VDOT, '
      + 'velocidad crítica solo dentro de su ventana 2-30 min, y Riegel con exponente '
      + 'individualizado). Es el mismo número que enseña la app. Ajusta por contexto '
      + '(CTL/TSB, volumen, especificidad, calor) y explícalo, pero no reescribas el tiempo: '
      + 'un ajuste razonable no pasa del 8 %.',
  };
}
