import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

// Humo de la portada tras partirla en bloques (components/today/): que el árbol
// entero se monta con un plan de verdad, y que la revisión de la sesión y la
// propuesta de reajuste aparecen cuando toca. Los cálculos tienen sus propios
// tests (todayDerive, sessionReview, sessionAdjust); aquí solo se mira el cableado.

const store = new Map();
vi.mock('../lib/cloudStorage', () => ({
  default: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  },
}));

const pmcSeries = Array.from({ length: 60 }, (_, i) => {
  const d = new Date(Date.now() - (59 - i) * 86400000);
  const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { date: key, ctl: 40 + i * 0.2, atl: 38 + i * 0.25, tsb: 2, load: 55, activities: [] };
});
vi.mock('../hooks/useCalibratedPMC', () => ({
  default: (activities) => ({
    pmc: activities?.length ? { series: pmcSeries, current: { ctl: 52, atl: 48, tsb: 4, acwr: 1.05, ramp: 1 } } : null,
  }),
}));
vi.mock('../hooks/useGarminWearableData', () => ({ default: () => ({ garmin: [], sleep: [] }) }));

let forecast = null;
vi.mock('../hooks/useForecast', () => ({ default: () => ({ forecast, source: null }) }));
vi.mock('../hooks/useAIInsights', () => ({
  default: () => ({ run: () => {}, loading: false, cur: null, trend: null, nextWork: null, lastWork: null, meta: null, cacheTs: null }),
}));
vi.mock('./CoachAI', () => ({
  CoachSettings: () => null,
  CoachBanners: () => null,
  CoachBadge: () => null,
  CoachDisclosure: ({ children }) => children,
  CoachMD: () => null,
  CoachText: ({ fallback }) => fallback ?? null,
}));

const { default: TodayView } = await import('./TodayView');
const { toISODate } = await import('../lib/planSchedule');

const today = toISODate(new Date());
const tomorrow = toISODate(new Date(Date.now() + 86400000));
const hrParams = { hrmax: 190, hrrest: 50 };

const run = (daysAgo, { km = 10, hr = 140 } = {}) => {
  const d = new Date(Date.now() - daysAgo * 86400000);
  d.setHours(Math.min(new Date().getHours(), 8), 0, 0, 0);
  return {
    id: `r${daysAgo}`, name: `Rodaje ${daysAgo}`, type: 'Run',
    start_date: d.toISOString(), start_date_local: d.toISOString(),
    distance: km * 1000, moving_time: km * 330, average_speed: 1000 / 330, average_heartrate: hr,
    splits_metric: Array.from({ length: km }, () => ({ distance: 1000, average_speed: 1000 / 330, average_heartrate: hr })),
  };
};

const setPlan = (workouts) => store.set('training_plans', JSON.stringify([{ id: 'p1', name: 'Bloque', workouts }]));

const render = (activities) => renderToStaticMarkup(
  <TodayView activities={activities} hrParams={hrParams} onNavigate={() => {}} />,
);

beforeEach(() => { store.clear(); forecast = null; });

describe('TodayView', () => {
  it('monta la portada sin plan (propuesta automática)', () => {
    const html = render([run(1), run(3)]);
    expect(html).toContain('Readiness');
    expect(html).toContain('Carga');
    expect(html).toContain('Hoy toca');
    expect(html).toContain('Última carrera');
  });

  it('revisa la sesión del plan en cuanto se ha corrido hoy', () => {
    setPlan([{ id: 'w1', date: today, type: 'Rodaje Z2', category: 'easy', distance_km: 10, status: 'planned' }]);
    const html = render([run(0, { km: 10, hr: 150 }), run(2)]);
    expect(html).toContain('Revisión de hoy');
    expect(html).toContain('Planificado');
  });

  it('propone mover la calidad si hoy hace mucho calor y mañana no', () => {
    setPlan([{ id: 'w1', date: today, type: 'Series 6×1000', category: 'quality', distance_km: 10, status: 'planned' }]);
    forecast = {
      today: { window: { start: 7, end: 9, wbgt: 30, penaltyPct: 9 } },
      tomorrow: null,
      days: { [tomorrow]: { window: { penaltyPct: 2 } } },
    };
    const html = render([run(1), run(3)]);
    expect(html).toContain('Propuesta para hoy');
    expect(html).toContain('Calor fuerte hoy');
    expect(html).toContain('Mover al');
  });

  it('a 3 días de la carrera principal enseña el modo carrera', async () => {
    // En la portada va bajo demanda (lazy): aquí se pinta la tarjeta directamente.
    const { default: RaceWeekCard } = await import('./today/RaceWeekCard');
    const in3 = toISODate(new Date(Date.now() + 3 * 86400000));
    const race = { id: 'r1', name: 'Media de prueba', date: in3, distance: '21k', goalTimeMin: 95, primary: true };
    const html = renderToStaticMarkup(
      <RaceWeekCard race={race} phase={{ daysLeft: 3, phase: 'week' }} activities={[run(1), run(3)]} onNavigate={() => {}} />,
    );
    expect(html).toContain('Semana de carrera');
    expect(html).toContain('Media de prueba');
    expect(html).toContain('Los días que quedan');
    expect(html).toContain('Dorsal');
  });

  it('con salidas de hace un año compara con entonces', () => {
    const html = render([run(1), run(3), run(366), run(370)]);
    expect(html).toContain('Frente a hace un año');
    expect(html).toContain('Km por semana');
  });
});
