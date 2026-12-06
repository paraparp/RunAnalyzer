import { describe, it, expect } from 'vitest';
import { yearOverYear } from './yearOverYear.js';

const run = (date, km = 10) => ({
  type: 'Run', start_date_local: `${date}T08:00:00`, distance: km * 1000,
  average_speed: 3, average_heartrate: 140,
});

describe('yearOverYear: ventanas por calendario', () => {
  it('compara las mismas fechas de hace un año', () => {
    const r = yearOverYear([run('2026-11-20'), run('2025-11-20')], [], { now: new Date(2026, 10, 29, 12).getTime(), weeks: 8 });
    expect(r.now).toMatchObject({ from: '2026-10-05', to: '2026-11-29', runs: 1 });
    expect(r.before).toMatchObject({ from: '2025-10-05', to: '2025-11-29', runs: 1 });
  });

  it('el 29 de febrero se compara con el 28, no con el 1 de marzo', () => {
    const r = yearOverYear([run('2027-02-28')], [], { now: new Date(2028, 1, 29, 12).getTime(), weeks: 1 });
    expect(r.before.to).toBe('2027-02-28');
  });

  it('una ventana que cruza el cambio de hora no pierde ni gana días', () => {
    // 1 semana acabando el lunes 30-mar-2026 a las 00:30 (el domingo 29 se adelantó la hora).
    const r = yearOverYear([run('2025-03-25')], [], { now: new Date(2026, 2, 30, 0, 30).getTime(), weeks: 1 });
    expect(r.now).toMatchObject({ from: '2026-03-24', to: '2026-03-30' });
  });

  it('null si hace un año no hubo carreras en la ventana', () => {
    expect(yearOverYear([run('2026-11-20')], [], { now: new Date(2026, 10, 29, 12).getTime() })).toBeNull();
  });
});
