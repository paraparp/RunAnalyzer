import { describe, it, expect } from 'vitest';
import { localClock, morningMessage, reviewMessage, pendingPushes } from './pushDigest';

const TZ = 'Europe/Madrid';
const DAY = '2026-11-25';
// 25-nov a las 08:30 en Madrid (UTC+1).
const at = (h, m = 0) => new Date(Date.UTC(2026, 10, 25, h - 1, m));

const plan = (workouts) => [{ id: 'p1', name: 'Bloque', workouts }];
const easy = { id: 'w1', date: DAY, type: 'Rodaje Z2', category: 'easy', distance_km: 10, summary: 'Suave de verdad', status: 'planned' };
const run = (km, hr = 140) => ({
  id: 99, type: 'Run', start_date: `${DAY}T07:00:00Z`, start_date_local: `${DAY}T08:00:00`,
  distance: km * 1000, moving_time: km * 330, average_heartrate: hr, splits_metric: [],
});

describe('localClock', () => {
  it('da fecha y hora locales en la zona del atleta', () => {
    expect(localClock(at(8, 30), TZ)).toEqual({ todayISO: DAY, hour: 8 });
    expect(localClock(new Date(Date.UTC(2026, 10, 24, 23, 30)), TZ)).toEqual({ todayISO: DAY, hour: 0 });
  });
});

describe('mensajes', () => {
  it('mañana: la sesión del plan', () => {
    expect(morningMessage(plan([easy]), DAY)).toMatchObject({ title: 'Hoy: Rodaje Z2', body: '10 km — Suave de verdad' });
  });
  it('mañana: descanso si el plan cubre el día y no hay sesión', () => {
    const other = { ...easy, id: 'w2', date: '2026-11-27' };
    expect(morningMessage(plan([other]), DAY).title).toBe('Hoy toca descanso');
  });
  it('mañana: sin plan, nada', () => {
    expect(morningMessage([], DAY)).toBeNull();
  });
  it('revisión: veredicto y enlace a la actividad', () => {
    const m = reviewMessage(plan([easy]), [run(10.4)], DAY);
    expect(m).toMatchObject({ title: 'Sesión cumplida', url: '/activity/99', activityId: 99 });
    expect(m.body).toContain('10,4 km (104 %)');
  });
});

describe('pendingPushes', () => {
  it('antes de la hora no avisa; después, una sola vez', () => {
    const early = pendingPushes({ plans: plan([easy]), activities: [], sent: null, now: at(6), tz: TZ });
    expect(early.messages).toEqual([]);
    const first = pendingPushes({ plans: plan([easy]), activities: [], sent: early.sent, now: at(7, 10), tz: TZ });
    expect(first.messages.map((m) => m.tag)).toEqual([`morning-${DAY}`]);
    const again = pendingPushes({ plans: plan([easy]), activities: [], sent: first.sent, now: at(7, 40), tz: TZ });
    expect(again.messages).toEqual([]);
  });
  it('la revisión sale una vez por actividad y sustituye al aviso de la mañana', () => {
    const r = pendingPushes({ plans: plan([easy]), activities: [run(10)], sent: null, now: at(9), tz: TZ });
    expect(r.messages.map((m) => m.tag)).toEqual([`review-${DAY}`]);
    const again = pendingPushes({ plans: plan([easy]), activities: [run(10)], sent: r.sent, now: at(9, 30), tz: TZ });
    expect(again.messages).toEqual([]);
  });
  it('un día nuevo reinicia el registro', () => {
    const sent = { date: '2026-11-24', morning: true, reviewed: [1] };
    const r = pendingPushes({ plans: plan([easy]), activities: [], sent, now: at(8), tz: TZ });
    expect(r.sent).toMatchObject({ date: DAY, morning: true, reviewed: [] });
    expect(r.messages).toHaveLength(1);
  });
});
