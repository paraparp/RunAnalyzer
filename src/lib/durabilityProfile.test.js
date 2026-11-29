import { describe, it, expect } from 'vitest';
import {
  durabilityProfile, durabilityOutings, classOf, median, MIN_PER_CLASS,
} from './durabilityProfile';

const NOW = Date.parse('2026-11-29T12:00:00Z');
const daysAgo = (d) => new Date(NOW - d * 86400000).toISOString();

/**
 * Salida a velocidad constante de 3 m/s con la FC de la 2ª mitad un `driftPct`
 * por encima de la 1ª: la deriva 'halves' sale exactamente `driftPct`.
 */
function run({ minutes, driftPct, date = daysAgo(10), workout_type = 0, id = Math.random() }) {
  const n = Math.max(4, Math.round((minutes * 60 * 3) / 1000));
  const t = minutes * 60 / n;
  const h1 = 140;
  const h2 = h1 * (1 + driftPct / 100);
  const splits_metric = Array.from({ length: n }, (_, i) => ({
    split: i + 1,
    distance: t * 3,
    moving_time: t,
    average_speed: 3,
    average_heartrate: i < Math.floor(n / 2) ? h1 : h2,
  }));
  return { id, start_date: date, moving_time: minutes * 60, average_heartrate: 145, workout_type, splits_metric };
}

const many = (count, opts) => Array.from({ length: count }, () => run(opts));

describe('helpers', () => {
  it('median de pares e impares', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });

  it('classOf reparte por minutos y deja fuera < 30 min', () => {
    expect(classOf(25 * 60)).toBeNull();
    expect(classOf(45 * 60).key).toBe('lt60');
    expect(classOf(60 * 60).key).toBe('60_90');
    expect(classOf(200 * 60).key).toBe('gte150');
  });
});

describe('durabilityOutings', () => {
  it('excluye competiciones y sesiones de calidad', () => {
    const out = durabilityOutings([
      run({ minutes: 70, driftPct: 2, workout_type: 1 }),
      run({ minutes: 70, driftPct: 2, workout_type: 3 }),
      run({ minutes: 70, driftPct: 2, workout_type: 2 }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].pct).toBeCloseTo(2, 6);
  });

  it('ignora salidas sin FC o sin parciales', () => {
    const noHr = { ...run({ minutes: 70, driftPct: 2 }), average_heartrate: 0 };
    const noSplits = { ...run({ minutes: 70, driftPct: 2 }), splits_metric: [] };
    expect(durabilityOutings([noHr, noSplits])).toHaveLength(0);
  });
});

describe('durabilityProfile', () => {
  it('mediana por tramo y tramos con pocas salidas sin publicar', () => {
    const acts = [
      ...[1, 2, 3].map((d) => run({ minutes: 50, driftPct: d })),
      ...[2, 3, 4, 10].map((d) => run({ minutes: 100, driftPct: d })),
      run({ minutes: 160, driftPct: 9 }),
    ];
    const p = durabilityProfile(acts, { now: NOW });
    const by = Object.fromEntries(p.classes.map((c) => [c.key, c]));
    expect(by.lt60.median_pct).toBeCloseTo(2, 6);
    expect(by['90_120'].median_pct).toBeCloseTo(3.5, 6);
    expect(by.gte150.n).toBe(1);
    expect(by.gte150.median_pct).toBeNull();
    expect(by.gte150.level).toBeNull();
    expect(p.n_outings).toBe(8);
  });

  it('breakpoint: primer tramo publicado que llega al 5%', () => {
    const acts = [
      ...many(MIN_PER_CLASS, { minutes: 50, driftPct: 2 }),
      ...many(MIN_PER_CLASS, { minutes: 80, driftPct: 4 }),
      ...many(MIN_PER_CLASS, { minutes: 130, driftPct: 7 }),
      ...many(MIN_PER_CLASS, { minutes: 170, driftPct: 9 }),
    ];
    const p = durabilityProfile(acts, { now: NOW });
    expect(p.breakpoint.key).toBe('120_150');
    expect(p.breakpoint.min_minutes).toBe(120);
  });

  it('sin breakpoint si nadie llega al 5%', () => {
    const p = durabilityProfile(many(MIN_PER_CLASS, { minutes: 80, driftPct: 3 }), { now: NOW });
    expect(p.breakpoint).toBeNull();
  });

  it('compara reciente con anterior solo con datos a ambos lados', () => {
    const acts = [
      ...many(3, { minutes: 130, driftPct: 8, date: daysAgo(200) }),
      ...many(3, { minutes: 130, driftPct: 5, date: daysAgo(20) }),
      ...many(4, { minutes: 70, driftPct: 3, date: daysAgo(20) }),
    ];
    const by = Object.fromEntries(durabilityProfile(acts, { now: NOW }).classes.map((c) => [c.key, c]));
    expect(by['120_150'].before_median_pct).toBeCloseTo(8, 6);
    expect(by['120_150'].recent_median_pct).toBeCloseTo(5, 6);
    expect(by['120_150'].delta_pct).toBeCloseTo(-3, 6);
    expect(by['60_90'].delta_pct).toBeNull();
  });

  it('vacío no rompe', () => {
    const p = durabilityProfile([], { now: NOW });
    expect(p.n_outings).toBe(0);
    expect(p.breakpoint).toBeNull();
    expect(p.classes.every((c) => c.median_pct == null)).toBe(true);
  });
});
