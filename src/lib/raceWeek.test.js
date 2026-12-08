import { describe, it, expect } from 'vitest';
import { daysTo, raceWeekPhase, taperAdvice, raceChecklist, pacingSummary } from './raceWeek';
import { yearOverYear, yoyVerdict } from './yearOverYear';

const NOW = new Date(2026, 1, 21, 10, 0); // 21-feb-2026

describe('raceWeekPhase', () => {
  it('solo en los 7 días previos, con su fase', () => {
    expect(daysTo('2026-02-28', NOW)).toBe(7);
    expect(raceWeekPhase({ date: '2026-02-28' }, NOW)).toEqual({ daysLeft: 7, phase: 'week' });
    expect(raceWeekPhase({ date: '2026-02-22' }, NOW).phase).toBe('eve');
    expect(raceWeekPhase({ date: '2026-02-21' }, NOW).phase).toBe('day');
    expect(raceWeekPhase({ date: '2026-03-01' }, NOW)).toBeNull();
    expect(raceWeekPhase({ date: '2026-02-20' }, NOW)).toBeNull();
    expect(raceWeekPhase(null, NOW)).toBeNull();
  });
});

describe('pautas y lista', () => {
  it('la víspera de una media pide carga de hidratos; un 10k no', () => {
    expect(taperAdvice(1, '21k').join(' ')).toMatch(/Carga de hidratos/);
    expect(taperAdvice(1, '10k').join(' ')).not.toMatch(/Carga de hidratos/);
    expect(taperAdvice(5, '21k')[0]).toMatch(/Baja el volumen/);
  });
  it('la lista lleva geles en distancias largas y avisa del calor', () => {
    const ids = raceChecklist({ distance: '21k', hot: true, gels: 3 }).map((i) => i.id);
    expect(ids).toContain('gels');
    expect(ids).toContain('heat');
    expect(raceChecklist({ distance: '5k' }).map((i) => i.id)).not.toContain('gels');
  });
});

describe('pacingSummary', () => {
  it('mitades y km más duro', () => {
    const kms = [270, 280, 300, 260].map((p, i) => ({ km: i + 1, length_m: 1000, split_s: p, pace_s: p, grade_pct: i === 2 ? 3 : 0 }));
    expect(pacingSummary({ kms })).toEqual({ firstHalfPace: 275, secondHalfPace: 280, hardest: { km: 3, pace_s: 300, grade_pct: 3 } });
  });
});

describe('yearOverYear', () => {
  const at = (y, m, d, km, hr, speed = 3) => ({
    id: `${y}${m}${d}`, type: 'Run', start_date_local: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}T08:00:00`,
    start_date: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}T07:00:00Z`,
    distance: km * 1000, moving_time: (km * 1000) / speed, average_heartrate: hr, average_speed: speed,
  });
  const acts = [
    at(2026, 2, 10, 10, 140, 3.1), at(2026, 2, 15, 18, 145, 3.0),   // ahora
    at(2025, 2, 10, 8, 140, 2.9), at(2025, 2, 14, 14, 146, 2.85),   // hace un año
  ];
  const pmc = [{ date: '2026-02-21', ctl: 48 }, { date: '2025-02-21', ctl: 40 }];

  it('compara la misma ventana con la de hace un año', () => {
    const r = yearOverYear(acts, pmc, { now: NOW.getTime(), weeks: 8 });
    expect(r.now).toMatchObject({ runs: 2, km: 28, longestKm: 18, ctl: 48 });
    expect(r.before).toMatchObject({ runs: 2, km: 22, longestKm: 14, ctl: 40 });
    expect(r.deltas.ctl).toBe(8);
    expect(r.deltas.easyEfPct).toBeGreaterThan(2);
    expect(r.deltas.easyPacePct).toBeGreaterThan(0);
    expect(yoyVerdict(r)).toMatch(/base aeróbica ha mejorado/);
  });

  it('sin carreras hace un año no hay comparación', () => {
    expect(yearOverYear(acts.slice(0, 2), pmc, { now: NOW.getTime() })).toBeNull();
  });
});
