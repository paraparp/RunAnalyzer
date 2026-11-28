import { describe, expect, it } from 'vitest';
import { alternatives, bestWindow, homeLocation, shapeForecast } from './forecast';

describe('homeLocation', () => {
  it('elige la celda más repetida e ignora indoor', () => {
    const acts = [
      { start_date: '2026-11-01', start_latlng: [42.881, -8.541] },
      { start_date: '2026-11-02', start_latlng: [42.882, -8.543] },
      { start_date: '2026-11-03', start_latlng: [40.4, -3.7] },
      { start_date: '2026-11-04', start_latlng: [] },
    ];
    expect(homeLocation(acts)).toEqual({ lat: 42.88, lon: -8.54 });
    expect(homeLocation([{ start_latlng: [] }])).toBeNull();
  });
});

describe('bestWindow', () => {
  const hours = Array.from({ length: 24 }, (_, h) => ({ h, p: h >= 18 ? 80 : 0, wbgt: 10 + Math.abs(h - 4) }));
  it('busca la franja más fresca sin lluvia desde ahora', () => {
    expect(bestWindow(hours, { nowH: 0 })).toMatchObject({ start: 6, end: 8 });
    expect(bestWindow(hours, { nowH: 17 })).toMatchObject({ start: 17, rain: 80 });
  });
});

describe('shapeForecast', () => {
  it('resume días y hoy', () => {
    const time = Array.from({ length: 24 }, (_, h) => `2026-11-28T${String(h).padStart(2, '0')}:00`);
    const json = {
      hourly: { time, temperature_2m: time.map(() => 14), relative_humidity_2m: time.map(() => 60),
        precipitation_probability: time.map((_, h) => (h >= 18 ? 70 : 0)), weather_code: time.map(() => 0), is_day: time.map((_, h) => +(h > 7 && h < 18)) },
      daily: { time: ['2026-11-28'], weather_code: [61], temperature_2m_max: [16.4], temperature_2m_min: [7.6], precipitation_probability_max: [70] },
    };
    const f = shapeForecast(json, new Date(2026, 10, 28, 9));
    expect(f.days['2026-11-28']).toMatchObject({ cond: 'rain', hi: 16, lo: 8, p: 70 });
    expect(f.today).toMatchObject({ t: 14, cond: 'sun', rainFrom: 18 });
    expect(f.today.window.start).toBe(9);
    expect(f.tomorrow).toBeNull();
  });
});

describe('alternatives', () => {
  const day = (rain, wbgt) => ({ window: { rain, wbgt, penaltyPct: 0 } });
  it('propone el día vecino sin lluvia', () => {
    const days = { '2026-11-28': day(80, 10), '2026-11-29': day(0, 11), '2026-11-27': day(0, 9) };
    expect(alternatives(days, '2026-11-28', '2026-11-28').better.date).toBe('2026-11-29');
  });
  it('no propone nada si la diferencia es pequeña', () => {
    const days = { '2026-11-28': day(0, 10), '2026-11-29': day(0, 12) };
    expect(alternatives(days, '2026-11-28', '2026-11-28').better).toBeNull();
  });
});
