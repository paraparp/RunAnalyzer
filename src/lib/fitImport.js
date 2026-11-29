// ============================================================================
// fitImport — una actividad .fit (de cualquier reloj) con la forma de una
// actividad de Strava, para que la app la trate igual: bitácora, carga, zonas,
// portada y vista de sesión.
//
// Se guarda en su propia clave (`fit_imports`), aparte de `stravaData`, para que
// el sync de Strava no la pise. De cada archivo se queda lo que la app usa:
// resumen, parciales por km (`splits_metric`) y el recorrido simplificado
// (`map.summary_polyline`); no los datos segundo a segundo, que pesarían MB.
// Si la misma salida llega también por Strava (inicio a menos de 2 min), manda
// la de Strava: ver mergeFitImports.
// ============================================================================
import { Decoder, Stream } from '@garmin/fitsdk';
import polyline from '@mapbox/polyline';


const SEMI = 180 / 2 ** 31;
const FIT_EPOCH_S = 631065600; // 1989-12-31T00:00:00Z en segundos Unix

const TYPE = (sport, subSport) => {
  if (sport === 'running') return subSport === 'trail' ? 'TrailRun' : subSport === 'treadmill' || subSport === 'indoorRunning' ? 'VirtualRun' : 'Run';
  if (sport === 'cycling') return 'Ride';
  if (sport === 'walking') return 'Walk';
  if (sport === 'hiking') return 'Hike';
  if (sport === 'swimming') return 'Swim';
  return 'Workout';
};
const NAME = { Run: 'Carrera', TrailRun: 'Carrera por montaña', VirtualRun: 'Carrera en cinta', Ride: 'Bici', Walk: 'Caminata', Hike: 'Senderismo', Swim: 'Natación', Workout: 'Entreno' };

const localIso = (d) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}Z`;
};

/** Parciales de 1 km a partir de los registros (`distance` acumulada en m). */
export function kmSplits(records) {
  const out = [];
  let start = records[0];
  let hrSum = 0, hrN = 0;
  for (const r of records) {
    if (r.heartRate) { hrSum += r.heartRate; hrN++; }
    const d = (r.distance ?? 0) - (start.distance ?? 0);
    const last = r === records[records.length - 1];
    if (d >= 1000 || (last && d > 100)) {
      const t = (r.timestamp - start.timestamp) / 1000;
      out.push({
        split: out.length + 1,
        distance: Math.round(d * 10) / 10,
        elapsed_time: Math.round(t),
        moving_time: Math.round(t),
        average_speed: t > 0 ? d / t : 0,
        average_heartrate: hrN ? Math.round((hrSum / hrN) * 10) / 10 : null,
        elevation_difference: r.altitude != null && start.altitude != null ? Math.round((r.altitude - start.altitude) * 10) / 10 : null,
      });
      start = r; hrSum = 0; hrN = 0;
    }
  }
  return out;
}

/** Bytes de un .fit de actividad → actividad con forma de Strava. Lanza si no lo es. */
export function parseFitActivity(bytes) {
  const decoder = new Decoder(Stream.fromByteArray(bytes));
  if (!decoder.isFIT()) throw new Error('No es un archivo .fit.');
  const { messages, errors } = decoder.read();
  const s = messages.sessionMesgs?.[0];
  if (!s?.startTime) throw new Error(errors?.[0]?.message || 'El .fit no trae una sesión de actividad (¿es un entreno o un curso?).');

  const records = (messages.recordMesgs ?? [])
    .filter((r) => r.timestamp)
    .map((r) => ({
      timestamp: new Date(r.timestamp).getTime(),
      distance: r.distance ?? null,
      heartRate: r.heartRate ?? null,
      altitude: r.enhancedAltitude ?? r.altitude ?? null,
      lat: r.positionLat != null ? r.positionLat * SEMI : null,
      lng: r.positionLong != null ? r.positionLong * SEMI : null,
    }));

  const start = new Date(s.startTime);
  // Hora local de la actividad: la del propio archivo si la trae; si no, la del navegador.
  // `localTimestamp` llega en segundos desde la época FIT (31-dic-1989) y en hora local.
  const act = messages.activityMesgs?.[0];
  const localS = act?.localTimestamp instanceof Date ? act.localTimestamp.getTime() / 1000
    : Number.isFinite(act?.localTimestamp) ? act.localTimestamp + FIT_EPOCH_S : null;
  const tzOffsetS = localS != null && act?.timestamp ? Math.round(localS - new Date(act.timestamp).getTime() / 1000) : null;
  const local = tzOffsetS != null ? new Date(start.getTime() + tzOffsetS * 1000) : null;
  const type = TYPE(s.sport, s.subSport);
  const track = records.filter((r) => r.lat != null && r.lng != null);
  const stepPts = Math.max(1, Math.ceil(track.length / 400));
  const pts = track.filter((_, i) => i % stepPts === 0).map((r) => [r.lat, r.lng]);
  const speed = s.enhancedAvgSpeed ?? s.avgSpeed ?? (s.totalDistance && s.totalTimerTime ? s.totalDistance / s.totalTimerTime : null);

  return {
    id: `fit-${start.getTime()}`,
    source: 'fit',
    name: `${NAME[type]} (importada)`,
    type,
    sport_type: type,
    start_date: start.toISOString(),
    start_date_local: local ? local.toISOString().replace('.000', '') : localIso(start),
    distance: s.totalDistance ?? 0,
    moving_time: Math.round(s.totalTimerTime ?? s.totalElapsedTime ?? 0),
    elapsed_time: Math.round(s.totalElapsedTime ?? s.totalTimerTime ?? 0),
    average_speed: speed ?? 0,
    max_speed: s.enhancedMaxSpeed ?? s.maxSpeed ?? null,
    average_heartrate: s.avgHeartRate ?? null,
    max_heartrate: s.maxHeartRate ?? null,
    has_heartrate: s.avgHeartRate != null,
    average_cadence: s.avgRunningCadence ?? s.avgCadence ?? null,
    total_elevation_gain: s.totalAscent ?? 0,
    calories: s.totalCalories ?? null,
    device_name: messages.deviceInfoMesgs?.find((d) => d.productName)?.productName ?? null,
    splits_metric: records.length > 1 && records.some((r) => r.distance != null) ? kmSplits(records.filter((r) => r.distance != null)) : [],
    map: { summary_polyline: pts.length > 1 ? polyline.encode(pts) : null },
  };
}

export { mergeFitImports } from './fitImportStore.js';
