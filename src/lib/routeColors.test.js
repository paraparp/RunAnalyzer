import { describe, it, expect } from 'vitest';
import { coloredSegments, RAMP } from './routeColors';

const pt = (i, pace) => ({ lat: 43 + i * 1e-4, lng: -8 + i * 1e-4, pace });

describe('coloredSegments', () => {
  it('un tramo por par de puntos, coloreado de rápido a lento', () => {
    const pts = [...Array(30)].map((_, i) => pt(i, i < 15 ? 300 : 400));
    const { data, scale } = coloredSegments(pts, 'pace');
    expect(data.features).toHaveLength(29);
    expect(scale.lo).toBeLessThan(scale.hi);
    expect(data.features[0].properties.color).toBe(RAMP[0]);
    expect(data.features.at(-1).properties.color).toBe(RAMP.at(-1));
  });
  it('sin puntos con posición no hay tramos', () => {
    expect(coloredSegments([{ pace: 300 }], 'pace').data.features).toEqual([]);
  });
});
