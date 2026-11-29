import { describe, it, expect } from 'vitest';
import { Decoder, Stream } from '@garmin/fitsdk';
import { parsePaceRange, workoutSteps, workoutToFit, fitFileName } from './fitWorkout';

const series = {
  date: '2026-11-27', type: 'Series 6×1000',
  structured_workout: [
    { phase: 'Calentamiento', kind: 'warmup', duration_min: 15, hr: '<140', intensity: 1 },
    { phase: 'Serie', kind: 'work', distance_km: 1, reps: 6, pace: '4:05–4:10', recovery: '90″ de trote', intensity: 4 },
    { phase: 'Gel', kind: 'fuel', intensity: 1 },
    { phase: 'Vuelta a la calma', kind: 'cooldown', duration_min: 10, intensity: 1 },
  ],
};

describe('parsePaceRange', () => {
  it('lee ritmos sueltos y rangos', () => {
    expect(parsePaceRange('4:30/km')).toEqual({ lo: 265, hi: 275 });
    expect(parsePaceRange('4:10–4:05')).toEqual({ lo: 245, hi: 250 });
    expect(parsePaceRange('suave')).toBeNull();
  });
});

describe('workoutSteps', () => {
  it('series = trabajo + recuperación + repetición; sin bloques que no son correr', () => {
    const s = workoutSteps(series.structured_workout);
    expect(s.map((x) => x.durationType)).toEqual(['time', 'distance', 'time', 'repeatUntilStepsCmplt', 'time']);
    expect(s[0]).toMatchObject({ intensity: 'warmup', targetType: 'heartRate', customTargetValueHigh: 240, durationValue: 900000 });
    expect(s[1]).toMatchObject({ durationValue: 100000, targetType: 'speed' });
    expect(s[1].customTargetValueLow).toBe(Math.round((1000 / 250) * 1000));
    expect(s[2]).toMatchObject({ intensity: 'recovery', durationValue: 90000 });
    expect(s[3]).toMatchObject({ durationValue: 1, targetValue: 6 });
  });
});

describe('workoutToFit', () => {
  it('genera un .fit válido que el SDK vuelve a leer', () => {
    const bytes = workoutToFit(series, { now: new Date('2026-11-26T10:00:00Z') });
    const decoder = new Decoder(Stream.fromByteArray(bytes));
    expect(decoder.isFIT()).toBe(true);
    expect(decoder.checkIntegrity()).toBe(true);
    const { messages, errors } = decoder.read();
    expect(errors).toEqual([]);
    expect(messages.workoutMesgs[0]).toMatchObject({ wktName: 'Series 6×1000', sport: 'running', numValidSteps: 5 });
    expect(messages.workoutStepMesgs).toHaveLength(5);
    expect(messages.workoutStepMesgs[1].customTargetSpeedHigh).toBeCloseTo(1000 / 245, 2);
    expect(messages.workoutStepMesgs[0].customTargetHeartRateHigh).toBe(240);
  });
  it('sin bloques no hay archivo', () => {
    expect(() => workoutToFit({ type: 'Descanso' })).toThrow();
  });
  it('nombre de archivo seguro', () => {
    expect(fitFileName(series)).toBe('2026-11-27_Series_6_1000.fit');
  });
});
