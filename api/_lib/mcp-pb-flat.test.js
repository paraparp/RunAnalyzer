import { describe, it, expect } from 'vitest';
import { computePersonalBests } from './mcp-store.js';
import { FLAT_EFFORTS_VERSION } from '../../src/lib/flatEfforts.js';

// Un km "neto 0" (sube 20 y baja 20): los parciales lo dan por llano, el perfil no.
const hillySplits = [{ distance: 1000, moving_time: 200, elevation_difference: 0 }];
const run = (id, extra) => ({ id, name: `R${id}`, type: 'Run', start_date: '2026-11-01T08:00:00Z', distance: 1000, moving_time: 200, ...extra });
const flat1k = (acts) => computePersonalBests(acts).find((r) => r.id === 'flat1k');

describe('PB llano 1K', () => {
  it('calculado con la versión actual y sin tramo llano: NO cae a los parciales', () => {
    const a = run(1, { splits_metric: hillySplits, flat_efforts: { _v: FLAT_EFFORTS_VERSION } });
    expect(flat1k([a])).toBeUndefined();
  });
  it('calculado con la versión actual y con tramo: manda el tramo', () => {
    const a = run(1, { splits_metric: hillySplits, flat_efforts: { _v: FLAT_EFFORTS_VERSION, '1k': { time: 230, distance: 1000 } } });
    expect(flat1k([a]).pr).toMatchObject({ time_s: 230, source: 'flat_effort' });
  });
  it('sin calcular: respaldo por parciales, marcado como tal', () => {
    expect(flat1k([run(1, { splits_metric: hillySplits })]).pr.source).toBe('splits_window');
  });
  it('versión anterior: se usa pero marcado stale', () => {
    const a = run(1, { flat_efforts: { _v: 1, '1k': { time: 210, distance: 1000 } } });
    expect(flat1k([a]).pr.source).toBe('flat_effort_stale');
  });
});
