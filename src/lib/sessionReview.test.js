import { describe, it, expect } from 'vitest';
import {
  parseKm, parseMin, parseHrRange, plannedFromSession, expectedHrRange,
  reviewSession, weekEffect, weekAdvice,
} from './sessionReview';
import { runsByDay } from './planActuals';

const bounds = [
  { lo: 100, hi: 130 }, { lo: 130, hi: 145 }, { lo: 145, hi: 160 }, { lo: 160, hi: 172 }, { lo: 172, hi: 190 },
];

const run = ({ km = 10, min = 55, hr = 140, splits = null, date = '2026-11-25T08:00:00' } = {}) => ({
  id: `r-${km}-${hr}`,
  type: 'Run',
  start_date_local: date,
  start_date: date,
  distance: km * 1000,
  moving_time: min * 60,
  average_heartrate: hr,
  splits_metric: splits ?? Array.from({ length: Math.floor(km) }, () => ({ distance: 1000, average_heartrate: hr })),
});

const easySession = (extra = {}) => ({
  source: 'training_plan',
  rest: false,
  workout: { id: 'w1', planId: 'p1', date: '2026-11-25', type: 'Rodaje Z2', category: 'easy', distance_km: 10, ...extra },
});

describe('parsers', () => {
  it('leen distancias, duraciones y rangos de FC', () => {
    expect(parseKm('10,5 km')).toBe(10.5);
    expect(parseKm(8)).toBe(8);
    expect(parseKm('—')).toBeNull();
    expect(parseMin('45 min')).toBe(45);
    expect(parseMin('1 h 10 min')).toBe(70);
    expect(parseMin('1:10 h')).toBe(70);
    expect(parseHrRange('140–150')).toEqual({ lo: 140, hi: 150 });
    expect(parseHrRange('<152')).toEqual({ lo: null, hi: 152 });
    expect(parseHrRange('>160')).toEqual({ lo: 160, hi: null });
  });
});

describe('plannedFromSession', () => {
  it('normaliza un entreno del plan', () => {
    const p = plannedFromSession(easySession());
    expect(p).toMatchObject({ category: 'easy', distanceKm: 10 });
  });
  it('con la adaptada activa, compara contra la adaptada', () => {
    const adapted = { type: 'Trote regenerativo', daily_stats: { dist: '6 km', time: '40 min' }, structured_workout: [] };
    const p = plannedFromSession(easySession({ category: 'quality', type: 'Series 6×1000' }), adapted);
    expect(p).toMatchObject({ category: 'easy', recovery: true, distanceKm: 6 });
  });
  it('sin plan o en descanso no hay nada que revisar', () => {
    expect(plannedFromSession({ source: 'auto' })).toBeNull();
    expect(plannedFromSession({ source: 'training_plan', rest: true })).toBeNull();
  });
});

describe('expectedHrRange', () => {
  it('usa el pulso del bloque principal si lo trae', () => {
    const p = plannedFromSession(easySession({
      structured_workout: [
        { phase: 'Calentamiento', duration_min: 10, hr: '<130', intensity: 1 },
        { phase: 'Rodaje', duration_min: 40, hr: '135–148', intensity: 2 },
      ],
    }));
    expect(expectedHrRange(p, bounds)).toMatchObject({ lo: 135, hi: 148, source: 'plan' });
  });
  it('sin pulso en el plan, cae a la Z2 calibrada', () => {
    expect(expectedHrRange(plannedFromSession(easySession()), bounds)).toMatchObject({ lo: 130, hi: 145, source: 'zones' });
  });
  it('en series no compara la FC media', () => {
    const p = plannedFromSession(easySession({ category: 'quality', type: 'Series' }));
    expect(expectedHrRange(p, bounds)).toBeNull();
  });
});

describe('reviewSession', () => {
  const planned = plannedFromSession(easySession());

  it('cumplida: volumen dentro del ±15 % y pulso en rango', () => {
    const r = reviewSession({ planned, runs: [run({ km: 10.4, hr: 140 })], bounds });
    expect(r.verdict).toBe('done');
    expect(r.hrDelta).toBe(0);
    expect(r.actual.distanceKm).toBe(10.4);
  });

  it('pasada: el pulso medio supera el techo', () => {
    const r = reviewSession({ planned, runs: [run({ km: 10.4, hr: 151 })], bounds });
    expect(r.verdict).toBe('over');
    expect(r.hrDelta).toBe(6);
    expect(r.kmAbove).toBe(10);
  });

  it('pasada: demasiados km por encima del techo aunque la media cuadre', () => {
    const splits = [...Array(6)].map(() => ({ distance: 1000, average_heartrate: 138 }))
      .concat([...Array(4)].map(() => ({ distance: 1000, average_heartrate: 150 })));
    const r = reviewSession({ planned, runs: [run({ km: 10, hr: 143, splits })], bounds });
    expect(r.kmAbove).toBe(4);
    expect(r.verdict).toBe('over');
  });

  it('corta: menos del 85 % de lo previsto', () => {
    const r = reviewSession({ planned, runs: [run({ km: 7, hr: 140 })], bounds });
    expect(r.verdict).toBe('short');
  });

  it('suma las carreras del día (calentamiento suelto + sesión)', () => {
    const r = reviewSession({ planned, runs: [run({ km: 2, min: 12, hr: 130 }), run({ km: 8, min: 44, hr: 142 })], bounds });
    expect(r.actual.distanceKm).toBe(10);
    expect(r.verdict).toBe('done');
  });

  it('sin distancia planificada compara el tiempo', () => {
    const p = { ...planned, distanceKm: null, durationMin: 60 };
    const r = reviewSession({ planned: p, runs: [run({ km: 8, min: 45 })], bounds });
    expect(r.basis).toBe('time');
    expect(r.verdict).toBe('short');
  });

  it('sin carrera hoy, no hay revisión', () => {
    expect(reviewSession({ planned, runs: [], bounds })).toBeNull();
  });
});

describe('weekEffect y weekAdvice', () => {
  const plan = {
    id: 'p1',
    workouts: [
      { id: 'a', date: '2026-11-23', type: 'Rodaje', distance_km: 8 },
      { id: 'b', date: '2026-11-25', type: 'Rodaje', distance_km: 10 },
      { id: 'c', date: '2026-11-27', type: 'Series', category: 'quality', distance_km: 12 },
      { id: 'd', date: '2026-11-29', type: 'Tirada larga', distance_km: 18 },
    ],
  };

  it('balance de la semana en curso', () => {
    const byDay = runsByDay([run({ km: 8, date: '2026-11-23T08:00:00' }), run({ km: 10.4, date: '2026-11-25T08:00:00' })]);
    const e = weekEffect(plan, byDay, '2026-11-25');
    expect(e).toMatchObject({ plannedKm: 48, actualKm: 18.4, plannedToDateKm: 18, deltaKm: 0.4, remainingKm: 30, remainingSessions: 2 });
  });

  it('no aconseja compensar km perdidos', () => {
    const review = { verdict: 'done', hrDelta: 0 };
    expect(weekAdvice(review, { plannedToDateKm: 30, deltaKm: -8 })).toMatch(/no lo compenses/);
    expect(weekAdvice(review, { plannedToDateKm: 30, deltaKm: 0 })).toBeNull();
    expect(weekAdvice({ verdict: 'over', hrDelta: 8 }, null)).toMatch(/suave lo sea de verdad/);
  });
});
