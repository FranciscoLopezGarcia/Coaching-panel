import { describe, expect, it } from 'vitest';
import { referenceAt, type StrengthReference } from '../src/references.js';

const ref = (id: string, kg: number, asOf: string): StrengthReference => ({
  id,
  exerciseName: 'Squat comp',
  kg,
  source: 'decision_del_coach',
  asOf,
  version: 'v1',
  note: '',
});

describe('referenceAt', () => {
  it('con la misma fecha gana la cargada después, aunque su id sea menor', () => {
    const refs = [ref('zzz', 235, '2026-12-01'), ref('aaa', 220, '2026-12-01')];
    expect(referenceAt(refs, 'Squat comp', '2026-12-04')?.kg).toBe(220);
  });
  it('una fecha posterior sigue ganando y nunca mira al futuro', () => {
    const refs = [ref('a', 200, '2026-11-01'), ref('b', 210, '2026-12-10')];
    expect(referenceAt(refs, 'Squat comp', '2026-12-04')?.kg).toBe(200);
  });
});
