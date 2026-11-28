import { describe, expect, it } from 'vitest';
import { pickPlace } from './placeName';

describe('pickPlace', () => {
  it('prefiere ciudad, luego localidad, luego provincia', () => {
    expect(pickPlace({ city: 'Santiago de Compostela', locality: 'X' })).toBe('Santiago de Compostela');
    expect(pickPlace({ city: '', locality: 'Ames' })).toBe('Ames');
    expect(pickPlace({ principalSubdivision: 'Galicia' })).toBe('Galicia');
    expect(pickPlace({})).toBeNull();
  });
});
