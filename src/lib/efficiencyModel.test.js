import { describe, it, expect } from 'vitest';
import { athleteEfficiencyModel, normalizedEfficiency, efOf } from './efficiencyModel';

// 10 km con parciales por km; FC = base + 35·v (la recta del atleta) salvo override.
const run = (id, date, { paceMin = 5.5, hr = null, elevPerKm = 0, cvKick = 0, race = false } = {}) => {
  const v = 1000 / (paceMin * 60);
  const h = hr ?? Math.round(40 + 35 * v);
  const splits = Array.from({ length: 10 }, (_, i) => {
    const sp = v * (1 + (i % 2 ? cvKick : -cvKick));
    return {
      split: i + 1, distance: 1000, moving_time: 1000 / sp, average_speed: sp,
      average_heartrate: h, elevation_difference: i % 2 ? elevPerKm : -elevPerKm,
    };
  });
  return {
    id, type: 'Run', start_date: `${date}T08:00:00Z`, start_date_local: `${date}T08:00:00Z`,
    distance: 10000, moving_time: 10000 / v, average_speed: v, average_heartrate: h,
    total_elevation_gain: elevPerKm * 5, splits_metric: splits, workout_type: race ? 1 : 0,
  };
};

// Histórico: rodajes de 5:00 a 6:00 sobre la misma recta, sin cambio de forma.
const history = Array.from({ length: 12 }, (_, i) =>
  run(i, `2026-0${1 + Math.floor(i / 3)}-1${i % 3}`, { paceMin: 5 + (i % 4) * 0.33 }));

describe('efficiencyModel', () => {
  it('estima la pendiente FC~ritmo del histórico', () => {
    const m = athleteEfficiencyModel(history);
    expect(m.n).toBe(12);
    expect(m.slope).toBeGreaterThan(25);
    expect(m.slope).toBeLessThan(45);
    expect(m.ref_pace_s % 5).toBe(0);
  });

  it('dos sesiones sobre la misma recta dan la misma eficiencia aunque cambie el ritmo', () => {
    const slow = normalizedEfficiency(run(100, '2026-05-01', { paceMin: 6 }), history);
    const fast = normalizedEfficiency(run(101, '2026-05-02', { paceMin: 5 }), history);
    // El cociente crudo premia la rápida un ~5 %; el normalizado, ~0.
    expect(fast.raw_ef / slow.raw_ef - 1).toBeGreaterThan(0.03);
    expect(Math.abs(fast.ef / slow.ef - 1)).toBeLessThan(0.01);
  });

  it('menos pulso al mismo ritmo = más eficiente', () => {
    const base = efOf(run(100, '2026-05-01', { paceMin: 5.5 }), history);
    const fitter = efOf(run(101, '2026-05-02', { paceMin: 5.5, hr: Math.round(40 + 35 * (1000 / 330)) - 5 }), history);
    expect(fitter).toBeGreaterThan(base * 1.02);
  });

  it('series, competiciones, cortas y ritmos fuera de rango no dan número', () => {
    expect(efOf(run(100, '2026-05-01', { cvKick: 0.2 }), history)).toBeNull();
    expect(efOf(run(101, '2026-05-01', { race: true }), history)).toBeNull();
    expect(efOf(run(102, '2026-05-01', { paceMin: 3.5 }), history)).toBeNull();
    expect(efOf({ ...run(103, '2026-05-01'), distance: 2000 }, history)).toBeNull();
  });

  it('con historial corto usa la pendiente por defecto en vez de callar', () => {
    const one = [run(1, '2026-05-01')];
    expect(athleteEfficiencyModel(one).slope_source).toBe('prior');
    expect(efOf(one[0], one)).toBeGreaterThan(0);
  });
});

describe('efficiencyModel — techo de FC', () => {
  it('un esfuerzo casi a tope sin marcar como carrera no da número', () => {
    const hist = history.map((a) => ({ ...a, max_heartrate: 190 }));
    const allOut = run(200, '2026-05-03', { paceMin: 4.4, hr: 184 });
    expect(efOf(allOut, hist)).toBeNull();
    expect(efOf(run(201, '2026-05-03', { paceMin: 5.2 }), hist)).toBeGreaterThan(0);
  });
});
