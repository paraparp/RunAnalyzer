import { describe, it, expect } from 'vitest';
import {
  buildYearReview, availableYears, dayLevels, longestStreak, persona, yearDays, localHour,
} from './yearReview';

let id = 0;
const run = (date, { km = 10, min = 50, hour = 8, elev = 50, workout_type = 0, name = 'Rodaje', ...rest } = {}) => ({
  id: ++id,
  type: 'Run',
  name,
  start_date: `${date}T${String(hour).padStart(2, '0')}:00:00Z`,
  start_date_local: `${date}T${String(hour).padStart(2, '0')}:00:00Z`,
  distance: km * 1000,
  moving_time: min * 60,
  total_elevation_gain: elev,
  workout_type,
  ...rest,
});

const NOW = new Date(2026, 10, 29, 12); // 29 nov 2026

describe('helpers', () => {
  it('yearDays cuenta los bisiestos', () => {
    expect(yearDays(2026)).toHaveLength(365);
    expect(yearDays(2028)).toHaveLength(366);
    expect(yearDays(2026)[0]).toBe('2026-01-01');
  });

  it('localHour lee la hora local', () => {
    expect(localHour({ start_date_local: '2026-03-01T07:15:00Z' })).toBe(7);
    expect(localHour({})).toBeNull();
  });

  it('dayLevels reparte por tercios de los días activos', () => {
    const days = ['a', 'b', 'c', 'd'];
    const km = new Map([['a', 5], ['b', 10], ['c', 20]]);
    expect(dayLevels(km, days)).toEqual([1, 2, 3, 0]);
    expect(dayLevels(new Map(), days)).toEqual([0, 0, 0, 0]);
  });

  it('longestStreak encuentra la racha más larga', () => {
    const days = ['d1', 'd2', 'd3', 'd4', 'd5', 'd6'];
    const km = new Map([['d1', 1], ['d3', 1], ['d4', 1], ['d5', 1]]);
    expect(longestStreak(days, km)).toEqual({ days: 3, from: 'd3', to: 'd5' });
    expect(longestStreak(days, new Map())).toBeNull();
  });

  it('persona: el desnivel manda sobre todo lo demás', () => {
    const base = { totals: { distKm: 100, elevM: 3000, count: 10 }, hours: { early: 10 }, longShare: 0, activeWeeksShare: 1 };
    expect(persona(base)).toBe('mountain');
    expect(persona({ ...base, totals: { ...base.totals, elevM: 0 } })).toBe('early_bird');
    expect(persona({ ...base, totals: { distKm: 100, elevM: 0, count: 10 }, hours: {}, longShare: 0.3 })).toBe('long_hauler');
    expect(persona({ ...base, totals: { distKm: 100, elevM: 0, count: 10 }, hours: {}, activeWeeksShare: 0.5 })).toBe('all_rounder');
  });
});

describe('buildYearReview', () => {
  it('null si ese año no hay carreras', () => {
    expect(buildYearReview([run('2025-05-01')], { year: 2026, now: NOW })).toBeNull();
  });

  it('ignora lo que no es correr', () => {
    const acts = [run('2026-02-01'), { ...run('2026-02-02'), type: 'Ride' }];
    expect(buildYearReview(acts, { now: NOW }).totals.count).toBe(1);
  });

  it('año en curso: compara con el mismo tramo del anterior', () => {
    const acts = [
      run('2026-01-10', { km: 10 }), run('2026-11-20', { km: 12 }),
      run('2025-03-01', { km: 8 }), run('2025-12-15', { km: 30 }), // este cae fuera del tramo
    ];
    const r = buildYearReview(acts, { now: NOW });
    expect(r.in_progress).toBe(true);
    expect(r.totals.distKm).toBeCloseTo(22, 6);
    expect(r.prev.distKm).toBeCloseTo(8, 6);
    expect(r.prev_to).toBe('2025-11-29');
  });

  it('año cerrado: año entero contra año entero hasta la misma fecha', () => {
    const r = buildYearReview([run('2025-12-31'), run('2024-12-30')], { year: 2025, now: NOW });
    expect(r.in_progress).toBe(false);
    expect(r.to).toBe('2025-12-31');
    expect(r.prev.count).toBe(1);
  });

  it('meses, día de la semana y franja favoritos', () => {
    const acts = [
      run('2026-03-02', { km: 10, hour: 7 }), // lunes
      run('2026-03-09', { km: 15, hour: 7 }), // lunes
      run('2026-04-04', { km: 5, hour: 19 }), // sábado
    ];
    const r = buildYearReview(acts, { now: NOW });
    expect(r.months[2].km).toBeCloseTo(25, 6);
    expect(r.biggest_month.month).toBe(3);
    expect(r.favorite_weekday).toBe(0);
    expect(r.favorite_daypart).toBe('early');
    expect(r.active_days).toBe(3);
    expect(r.active_weeks).toBe(3);
  });

  it('carrera del año: la objetivo con resultado; si no, la carrera más larga', () => {
    const acts = [run('2026-04-12', { km: 21.2, workout_type: 1, name: 'Media' }), run('2026-05-01', { km: 30, name: 'Larga' })];
    expect(buildYearReview(acts, { now: NOW }).highlight).toMatchObject({ kind: 'race', name: 'Media' });
    // La principal es futura (no cuenta); la de abril se corrió y gana.
    const races = [{ id: 'r', name: 'Maratón de Valencia', date: '2026-12-06', distance: '42k', primary: true },
      { id: 's', name: 'Media de Vigo', date: '2026-04-12', distance: '21k', goalTimeMin: 90 }];
    expect(buildYearReview(acts, { now: NOW, races }).highlight).toMatchObject({ kind: 'goal', name: 'Media de Vigo', achieved: true });
    expect(buildYearReview([run('2026-05-01', { km: 30 })], { now: NOW }).highlight.kind).toBe('longest');
  });

  it('marcas: mejor del año y si bate lo anterior', () => {
    const acts = [
      run('2025-06-01', { km: 8, best_efforts: [{ distance: 5000, elapsed_time: 1250, moving_time: 1250 }] }),
      run('2026-06-01', { km: 12, best_efforts: [{ distance: 5000, elapsed_time: 1200, moving_time: 1200 }, { distance: 10000, elapsed_time: 2600, moving_time: 2600 }] }),
    ];
    const recs = Object.fromEntries(buildYearReview(acts, { now: NOW }).records.map((r) => [r.id, r]));
    expect(recs['5k']).toMatchObject({ time_s: 1200, is_pr: true, prev_best_s: 1250 });
    expect(recs['10k']).toMatchObject({ is_pr: true, prev_best_s: null });
  });

  it('pico de CTL y plan cumplido', () => {
    const pmcSeries = [{ date: '2025-12-31', ctl: 90 }, { date: '2026-03-01', ctl: 40 }, { date: '2026-10-01', ctl: 55 }];
    const plans = [{ workouts: [
      { date: '2026-02-01', status: 'done', category: 'easy' },
      { date: '2026-02-02', status: 'skipped', category: 'easy' },
      { date: '2026-02-03', status: 'done', category: 'rest' },
      { date: '2026-12-20', status: 'planned', category: 'easy' }, // futuro: no cuenta
    ] }];
    const r = buildYearReview([run('2026-02-01')], { now: NOW, pmcSeries, plans });
    expect(r.peak_ctl).toEqual({ date: '2026-10-01', ctl: 55 });
    expect(r.plan).toEqual({ done: 1, total: 2, pct: 50 });
  });

  it('availableYears, del más reciente al más antiguo', () => {
    expect(availableYears([run('2024-01-01'), run('2026-01-01'), run('2026-02-01')])).toEqual([2026, 2024]);
  });
});
