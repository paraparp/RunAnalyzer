import { describe, it, expect } from 'vitest';
import { computeHrHist, trimpFromHist, needsHrHist, hasHrHist, HR_HIST_VERSION } from './hrHistogram';
import { buildLoadParams, sessionLoad } from './trainingLoad';

const PARAMS = buildLoadParams([], { hrmax: 190, hrrest: 50, lthr: 170, thresholdSpeed: 4.0 });

/** Stream de 1 Hz con la FC dada por segundo. */
const streams = (hrs) => ({
  time: { data: hrs.map((_, i) => i) },
  heartrate: { data: hrs },
});
const repeat = (bpm, s) => Array(s).fill(bpm);

describe('computeHrHist', () => {
  it('cuenta los segundos por pulsación', () => {
    const h = computeHrHist(streams([...repeat(140, 61), ...repeat(160, 60)]));
    expect(h._v).toBe(HR_HIST_VERSION);
    expect(h.base).toBe(140);
    expect(h.total_s).toBe(120);
    expect(h.s[0]).toBe(60);           // 140
    expect(h.s[150 - 140]).toBe(1);    // la transición, a la media
    expect(h.s[160 - 140]).toBe(59);
  });

  it('descarta huecos largos y muestras imposibles', () => {
    const h = computeHrHist({
      time: { data: [0, 1, 2, 100, 101, 102] },
      heartrate: { data: [150, 150, 150, 150, 0, 150] },
    });
    expect(h.total_s).toBe(2);
  });

  it('sin FC devuelve el sello con motivo, para no volver a pedirla', () => {
    const h = computeHrHist({ time: { data: [0, 1] } });
    expect(h).toEqual({ _v: HR_HIST_VERSION, reason: 'sin-fc' });
    expect(needsHrHist({ hr_hist: h })).toBe(false);
    expect(hasHrHist(h)).toBe(false);
    expect(needsHrHist({})).toBe(true);
  });

  it('trimpFromHist integra por minuto', () => {
    const h = computeHrHist(streams(repeat(150, 121)));
    expect(trimpFromHist(h, () => 1)).toBeCloseTo(2, 9);
  });
});

describe('sessionLoad con hr_hist', () => {
  const base = { type: 'Run', moving_time: 1800, distance: 6000, average_heartrate: 155 };

  it('usa el stream cuando cubre la sesión', () => {
    const hr_hist = computeHrHist(streams(repeat(155, 1801)));
    expect(sessionLoad({ ...base, hr_hist }, PARAMS).method).toBe('hrtss_stream');
  });

  it('con FC constante coincide con el TRIMP por FC media', () => {
    const hr_hist = computeHrHist(streams(repeat(155, 1801)));
    const stream = sessionLoad({ ...base, hr_hist }, PARAMS).load;
    const avg = sessionLoad(base, PARAMS).load;
    expect(stream).toBeCloseTo(avg, 6);
  });

  it('las series pesan más que su FC media', () => {
    // 30 min alternando 1 min a 130 y 1 min a 180: media 155.
    const hrs = [];
    for (let i = 0; i < 15; i++) hrs.push(...repeat(130, 60), ...repeat(180, 60));
    hrs.push(130);
    const stream = sessionLoad({ ...base, hr_hist: computeHrHist(streams(hrs)) }, PARAMS).load;
    const avg = sessionLoad(base, PARAMS).load;
    expect(stream).toBeGreaterThan(avg * 1.05);
  });

  it('si el stream cubre poco, cae a la FC media', () => {
    const hr_hist = computeHrHist(streams(repeat(155, 600)));
    expect(sessionLoad({ ...base, hr_hist }, PARAMS).method).toBe('hrtss');
  });
});
