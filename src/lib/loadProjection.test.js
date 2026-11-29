import { describe, it, expect } from 'vitest';
import { buildLoadParams, tssAtHr } from './trainingLoad';
import { parseHrTarget, plannedSessionLoad, projectPMC, typicalPace, raceFormKey } from './loadProjection';

const PARAMS = buildLoadParams([], { hrmax: 190, hrrest: 50, lthr: 170, thresholdSpeed: 4.0 });

describe('parseHrTarget', () => {
  it('lee rangos, cotas y números', () => {
    expect(parseHrTarget('145-155')).toBe(150);
    expect(parseHrTarget('145–155 ppm')).toBe(150);
    expect(parseHrTarget('<150')).toBe(147);
    expect(parseHrTarget('>165')).toBe(168);
    expect(parseHrTarget('~150')).toBe(150);
    expect(parseHrTarget(160)).toBe(160);
  });
  it('no confunde zonas, ritmos ni texto con FC', () => {
    expect(parseHrTarget('Z2')).toBeNull();
    expect(parseHrTarget('4:30')).toBeNull();
    expect(parseHrTarget('suave')).toBeNull();
    expect(parseHrTarget('20-30')).toBeNull();
  });
});

describe('tssAtHr', () => {
  it('1 h al umbral son 100', () => {
    expect(tssAtHr(60, 170, PARAMS)).toBeCloseTo(100, 6);
  });
});

describe('plannedSessionLoad', () => {
  it('descanso pesa 0', () => {
    expect(plannedSessionLoad({ category: 'rest', type: 'Descanso' }, PARAMS).load).toBe(0);
  });

  it('pasos con FC: suma cada paso a su FC', () => {
    const w = {
      category: 'quality',
      structured_workout: [
        { phase: 'Calentamiento', kind: 'warmup', duration_min: 15, hr: '130-140' },
        { phase: 'Serie', kind: 'work', duration_min: 5, reps: 3, recovery: '2 min trote', hr: '165-175' },
      ],
    };
    const est = plannedSessionLoad(w, PARAMS);
    expect(est.method).toBe('steps_hr');
    // 15' a 135 + 3×5' a 170 + 2 recuperaciones de 2' a intensidad 1.
    const rec = tssAtHr(4, 50 + 0.55 * 140, PARAMS);
    expect(est.load).toBeCloseTo(tssAtHr(15, 135, PARAMS) + tssAtHr(15, 170, PARAMS) + rec, 6);
  });

  it('pasos sin FC: usa la intensidad', () => {
    const w = { structured_workout: [{ kind: 'steady', duration_min: 60, intensity: 2 }] };
    const est = plannedSessionLoad(w, PARAMS);
    expect(est.method).toBe('steps_intensity');
    expect(est.load).toBeCloseTo(tssAtHr(60, 50 + 0.65 * 140, PARAMS), 6);
  });

  it('sin pasos: categoría y distancia al ritmo habitual', () => {
    const est = plannedSessionLoad({ category: 'long', distance_km: 20 }, PARAMS, { paceMinKm: 5.5 });
    expect(est.method).toBe('category');
    expect(est.minutes).toBe(110);
    expect(est.load).toBeGreaterThan(0);
  });

  it('una larga pesa más que un rodaje de la misma duración', () => {
    const easy = plannedSessionLoad({ category: 'easy', duration_min: 60 }, PARAMS).load;
    const quality = plannedSessionLoad({ category: 'quality', duration_min: 60 }, PARAMS).load;
    expect(quality).toBeGreaterThan(easy);
  });
});

describe('typicalPace', () => {
  it('mediana de las salidas de 30-120 min', () => {
    const acts = [3, 3.33, 2.78].map((v, i) => ({ average_speed: v, moving_time: 3000, start_date: `2026-11-0${i + 1}` }));
    expect(typicalPace(acts)).toBeCloseTo(1000 / 3 / 60, 6);
    expect(typicalPace([])).toBe(6);
  });
});

describe('projectPMC', () => {
  const pmc = {
    params: PARAMS,
    series: [
      { date: '2026-11-28', load: 50, ctl: 50, atl: 60, tsb: -10 },
      { date: '2026-11-29', load: 0, ctl: 48.8, atl: 52.5, tsb: -3.7 },
    ],
  };
  const plan = (workouts) => [{ id: 'p', workouts }];

  it('sin sesiones futuras no proyecta', () => {
    expect(projectPMC(pmc, plan([]))).toBeNull();
    expect(projectPMC(pmc, plan([{ date: '2026-11-20', category: 'easy', duration_min: 60 }]))).toBeNull();
  });

  it('descansar hasta la carrera sube la forma y baja la forma física', () => {
    const p = projectPMC(pmc, plan([{ date: '2026-12-06', category: 'race', distance_km: 10, status: 'planned' }]), {
      raceDate: '2026-12-06',
    });
    expect(p.series[0].date).toBe('2026-11-30');
    expect(p.series.at(-1).date).toBe('2026-12-06');
    expect(p.race_day.tsb).toBeGreaterThan(-3.7);
    expect(p.race_day.ctl).toBeLessThan(48.8);
    expect(p.n_planned).toBe(1);
  });

  it('hoy cuenta si aún no se ha corrido nada', () => {
    const p = projectPMC(pmc, plan([{ date: '2026-11-29', category: 'easy', duration_min: 60 }]));
    expect(p.series[0].date).toBe('2026-11-29');
    expect(p.series[0].load).toBeGreaterThan(0);
  });

  it('hoy no cuenta si ya hay carga', () => {
    const done = { ...pmc, series: [pmc.series[0], { ...pmc.series[1], load: 40 }] };
    const p = projectPMC(done, plan([
      { date: '2026-11-29', category: 'easy', duration_min: 60 },
      { date: '2026-12-01', category: 'easy', duration_min: 60 },
    ]));
    expect(p.series[0].date).toBe('2026-11-30');
    expect(p.n_planned).toBe(1);
  });

  it('ignora sesiones hechas o saltadas', () => {
    const p = projectPMC(pmc, plan([
      { date: '2026-12-01', category: 'easy', duration_min: 60, status: 'skipped' },
      { date: '2026-12-02', category: 'easy', duration_min: 60 },
    ]));
    expect(p.n_planned).toBe(1);
    expect(p.series.find((d) => d.date === '2026-12-01').load).toBe(0);
  });

  it('el pico de CTL cae tras el bloque de carga', () => {
    const block = Array.from({ length: 10 }, (_, i) => ({
      date: `2026-12-${String(i + 1).padStart(2, '0')}`, category: 'quality', duration_min: 90,
    }));
    const p = projectPMC(pmc, plan(block));
    expect(p.peak.date).toBe('2026-12-10');
    expect(p.methods.category).toBe(10);
  });
});

describe('raceFormKey', () => {
  it('corta en −10, +5 y +25', () => {
    expect(raceFormKey(-15)).toBe('loaded');
    expect(raceFormKey(0)).toBe('tight');
    expect(raceFormKey(12)).toBe('fresh');
    expect(raceFormKey(30)).toBe('detrained');
    expect(raceFormKey(null)).toBeNull();
  });
});
