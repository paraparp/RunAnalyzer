import { describe, it, expect, vi } from 'vitest';
import {
  adjustmentReasons, findMoveTarget, proposeAdjustment, sessionKind, workoutKind, applyMove, applySkip,
} from './sessionAdjust';

const TODAY = '2026-11-25';
const w = (id, date, extra = {}) => ({ id, planId: 'p1', date, type: 'Rodaje', category: 'easy', distance_km: 8, status: 'planned', ...extra });
const series = (date) => w('s', date, { type: 'Series 6×1000', category: 'quality' });

const sessionOf = (workout) => ({ source: 'training_plan', rest: false, workout, hard: workoutKind(workout) === 'hard' });

describe('workoutKind / sessionKind', () => {
  it('clasifica entrenos', () => {
    expect(workoutKind(series(TODAY))).toBe('hard');
    expect(workoutKind(w('l', TODAY, { type: 'Tirada larga', category: 'long' }))).toBe('long');
    expect(workoutKind(w('e', TODAY))).toBe('easy');
    expect(workoutKind(w('x', TODAY, { status: 'skipped' }))).toBe('rest');
    expect(sessionKind({ source: 'auto' })).toBe('rest');
    expect(sessionKind({ source: 'garmin', conflict: true })).toBe('hard');
  });
});

describe('adjustmentReasons', () => {
  it('junta molestia, estado y calor', () => {
    const diary = [
      { date: '2026-11-24', pains: [{ zone: 'knee', side: 'L', level: 7 }] },
      { date: TODAY, pains: [{ zone: 'knee', side: 'L', level: 6 }] },
    ];
    const forecast = { today: { window: { start: 7, end: 9, wbgt: 29, penaltyPct: 8 } } };
    const r = adjustmentReasons({ advisesRest: true, readiness: { score: 38 }, forecast, diaryEntries: diary, todayISO: TODAY });
    expect(r.map((x) => x.key)).toEqual(['pain', 'readiness', 'heat']);
    expect(r[0].level).toBe(6);
    expect(r[1].detail).toBe('readiness 38/100');
  });
  it('sin señales, nada', () => {
    expect(adjustmentReasons({ forecast: { today: { window: { penaltyPct: 1 } } }, todayISO: TODAY })).toEqual([]);
  });
});

describe('findMoveTarget', () => {
  it('mañana, intercambiando con el rodaje suave de ese día', () => {
    const t = findMoveTarget({ workouts: [series(TODAY), w('e', '2026-11-26')], todayISO: TODAY });
    expect(t.date).toBe('2026-11-26');
    expect(t.swapWith.id).toBe('e');
  });
  it('no deja dos días clave seguidos', () => {
    const workouts = [series(TODAY), w('t', '2026-11-27', { type: 'Tirada larga', category: 'long' })];
    // Mañana tiene la tirada pasado: no vale. Pasado mañana es la tirada: no vale.
    expect(findMoveTarget({ workouts, todayISO: TODAY })).toBeNull();
  });
  it('si el motivo es el calor, el día de destino tiene que ser más fresco', () => {
    const workouts = [series(TODAY)];
    const forecastDays = { '2026-11-26': { window: { penaltyPct: 7 } }, '2026-11-27': { window: { penaltyPct: 2 } } };
    const t = findMoveTarget({ workouts, todayISO: TODAY, forecastDays, needCooler: true, todayPenalty: 8 });
    expect(t.date).toBe('2026-11-27');
  });
});

describe('proposeAdjustment', () => {
  const readiness = [{ key: 'readiness', label: 'x' }];

  it('sesión dura + estado bajo: mover y, si no, recortar', () => {
    const s = sessionOf(series(TODAY));
    const p = proposeAdjustment({ session: s, reasons: readiness, workouts: [series(TODAY)], todayISO: TODAY });
    expect(p.options.map((o) => o.action)).toEqual(['move', 'shorten']);
  });
  it('rodaje suave + estado bajo: ya es lo que toca', () => {
    const s = sessionOf(w('e', TODAY));
    expect(proposeAdjustment({ session: s, reasons: readiness, workouts: [], todayISO: TODAY })).toBeNull();
  });
  it('molestia fuerte: descanso primero', () => {
    const s = sessionOf(w('e', TODAY));
    const p = proposeAdjustment({ session: s, reasons: [{ key: 'pain', level: 7 }], workouts: [], todayISO: TODAY });
    expect(p.options.map((o) => o.action)).toEqual(['rest', 'shorten']);
  });
  it('calor con rodaje suave: no se toca', () => {
    const s = sessionOf(w('e', TODAY));
    expect(proposeAdjustment({ session: s, reasons: [{ key: 'heat', penaltyPct: 8 }], todayISO: TODAY })).toBeNull();
  });
  it('ya corrida, carrera o Garmin sin plan editable', () => {
    const s = sessionOf(series(TODAY));
    expect(proposeAdjustment({ session: s, reasons: readiness, todayISO: TODAY, ranToday: true })).toBeNull();
    expect(proposeAdjustment({ session: { ...s, isRace: true }, reasons: readiness, todayISO: TODAY })).toBeNull();
    const g = proposeAdjustment({ session: { source: 'garmin', title: 'Series', conflict: true }, reasons: readiness, todayISO: TODAY });
    expect(g.options.map((o) => o.action)).toEqual(['shorten']);
  });
});

describe('applyMove / applySkip', () => {
  it('mueve e intercambia, y avisa si estaba en el reloj', () => {
    const save = vi.fn();
    const res = applyMove(save, series(TODAY), { date: '2026-11-26', swapWith: w('e', '2026-11-26', { garmin_workout_id: 9 }) }, TODAY);
    expect(save).toHaveBeenCalledWith('p1', { id: 's', date: '2026-11-26', moved_from: TODAY });
    expect(save).toHaveBeenCalledWith('p1', { id: 'e', date: TODAY, moved_from: '2026-11-26' });
    expect(res.onWatch).toBe(true);
  });
  it('salta a mano', () => {
    const save = vi.fn();
    applySkip(save, series(TODAY));
    expect(save).toHaveBeenCalledWith('p1', { id: 's', status: 'skipped', status_manual: true });
  });
});
