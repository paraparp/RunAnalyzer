import { describe, it, expect } from 'vitest';
import { Encoder, Profile } from '@garmin/fitsdk';
import { parseFitActivity, mergeFitImports, kmSplits } from './fitImport';

const START = new Date('2026-11-25T07:00:00Z');
const toSemi = (deg) => Math.round(deg / (180 / 2 ** 31));

// Carrera sintética: 3,2 km a 3 m/s, un registro por segundo, FC 140→150.
function fakeRunFit() {
  const enc = new Encoder();
  enc.onMesg(Profile.MesgNum.FILE_ID, { type: 'activity', manufacturer: 'garmin', product: 1, timeCreated: START, serialNumber: 7 });
  const n = Math.round(3200 / 3);
  for (let i = 0; i <= n; i++) {
    enc.onMesg(Profile.MesgNum.RECORD, {
      timestamp: new Date(START.getTime() + i * 1000),
      distance: i * 3,
      heartRate: 140 + Math.round((10 * i) / n),
      enhancedSpeed: 3,
      enhancedAltitude: 20 + i * 0.01,
      positionLat: toSemi(43.36 + i * 0.00002),
      positionLong: toSemi(-8.41 + i * 0.00001),
    });
  }
  const end = new Date(START.getTime() + n * 1000);
  enc.onMesg(Profile.MesgNum.SESSION, {
    timestamp: end, startTime: START, sport: 'running', subSport: 'generic',
    totalElapsedTime: n, totalTimerTime: n, totalDistance: 3200, avgHeartRate: 145, maxHeartRate: 150,
    enhancedAvgSpeed: 3, totalAscent: 11, totalCalories: 210, avgRunningCadence: 85,
  });
  enc.onMesg(Profile.MesgNum.ACTIVITY, { timestamp: end, localTimestamp: Math.round(end.getTime() / 1000) + 3600 - 631065600, numSessions: 1, type: 'manual' });
  return enc.close();
}

describe('parseFitActivity', () => {
  const a = parseFitActivity(fakeRunFit());
  it('resumen con forma de Strava', () => {
    expect(a).toMatchObject({
      id: `fit-${START.getTime()}`, source: 'fit', type: 'Run', distance: 3200,
      average_heartrate: 145, max_heartrate: 150, total_elevation_gain: 11, calories: 210, average_speed: 3,
    });
    expect(a.start_date).toBe(START.toISOString());
  });
  it('hora local desde el propio archivo (UTC+1)', () => {
    expect(a.start_date_local).toBe('2026-11-25T08:00:00Z');
  });
  it('parciales por km y recorrido', () => {
    expect(a.splits_metric).toHaveLength(4);
    expect(a.splits_metric[0].distance).toBeGreaterThanOrEqual(1000);
    expect(a.splits_metric[0].average_speed).toBeCloseTo(3, 1);
    expect(a.map.summary_polyline).toBeTruthy();
  });
  it('rechaza lo que no es una actividad', () => {
    expect(() => parseFitActivity(new Uint8Array([1, 2, 3]))).toThrow();
  });
});

describe('mergeFitImports', () => {
  const strava = [{ id: 1, start_date: '2026-11-25T07:00:30Z' }, { id: 2, start_date: '2026-11-20T07:00:00Z' }];
  it('la misma salida por Strava manda; las demás se añaden en orden', () => {
    const imports = [{ id: 'fit-a', start_date: '2026-11-25T07:00:00Z' }, { id: 'fit-b', start_date: '2026-11-22T07:00:00Z' }];
    expect(mergeFitImports(strava, imports).map((x) => x.id)).toEqual([1, 'fit-b', 2]);
  });
  it('sin importadas devuelve la misma lista', () => {
    expect(mergeFitImports(strava, [])).toBe(strava);
  });
});

describe('kmSplits', () => {
  it('cierra el último parcial si pasa de 100 m', () => {
    const recs = Array.from({ length: 1151 }, (_, i) => ({ timestamp: i * 1000, distance: i, heartRate: 140 }));
    expect(kmSplits(recs).map((s) => Math.round(s.distance))).toEqual([1000, 150]);
  });
});
