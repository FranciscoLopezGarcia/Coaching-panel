import { describe, expect, it } from 'vitest';
import { buildParams, buildTrends, describeTrend, fitLine, mondayOf, primaryVariants } from '../src/index.js';
import { Fixture, row, withMin } from './helpers.js';

const weekly = (vals: (number | null)[]) =>
  vals.map((value, i) => ({ date: `2026-01-${String(5 + 7 * i).padStart(2, '0')}`, value }));

describe('describeTrend', () => {
  it('recta perfecta: pendiente exacta e intervalo sin 0', () => {
    const f = fitLine(weekly([100, 102, 104, 106, 108]) as { date: string; value: number }[])!;
    expect(f.slopePerWeek).toBeCloseTo(2, 6);
    expect(f.r2).toBeCloseTo(1, 6);
  });
  it('e1RM: sin cambio mínimo configurado no se clasifica', () => {
    const t = describeTrend(weekly([100, 102, 104, 106, 108]), { needsThreshold: true, threshold: null });
    expect(t.state).toBe('umbral_no_configurado');
    expect(t.recent?.slopePerWeek).toBeCloseTo(2, 6);
  });
  it('e1RM: sube, estable y baja según el umbral', () => {
    const thr = { kg: 2.5, pct: 1.5 };
    expect(
      describeTrend(weekly([100, 102, 104, 106, 108, 110]), { needsThreshold: true, threshold: thr }).state,
    ).toBe('sube');
    expect(
      describeTrend(weekly([110, 110.2, 110, 110.1, 110, 110.1]), { needsThreshold: true, threshold: thr })
        .state,
    ).toBe('estable');
    expect(
      describeTrend(weekly([110, 108, 106, 104, 102, 100]), { needsThreshold: true, threshold: thr }).state,
    ).toBe('baja');
  });
  it('ruido grande con variación aparente: sin señal clara', () => {
    const t = describeTrend(weekly([100, 120, 98, 121]), {
      needsThreshold: true,
      threshold: { kg: 2.5, pct: null },
    });
    expect(t.state).toBe('sin_senal');
  });
  it('pocos datos o huecos: datos insuficientes, nunca se cuentan como cero', () => {
    expect(describeTrend(weekly([100, null, 104, null])).state).toBe('datos_insuficientes');
    expect(describeTrend(weekly([null, null])).n).toBe(0);
  });
  it('semanas sin nuevo máximo (descriptivo)', () => {
    const t = describeTrend(weekly([100, 110, 109, 110.5, 109.8, 110.1, 109.9]), {
      needsThreshold: true,
      threshold: { kg: 2.5, pct: null },
    });
    expect(t.best?.value).toBe(110.5);
    expect(t.weeksSinceBest).toBe(3);
    const t2 = describeTrend(weekly([100, 110, 109, 108.5, 109.2, 108.8, 109]), {
      needsThreshold: true,
      threshold: { kg: 2.5, pct: null },
    });
    expect(t2.weeksSinceBest).toBeGreaterThanOrEqual(4);
    expect(t2.noNewBest).toBe(true);
  });
});

describe('buildTrends', () => {
  // Sentadilla de competencia ausente: solo una variante «Squat pausa» como primaria; nunca se mezclan variantes.
  const build = () => {
    const fx = new Fixture();
    for (let w = 0; w < 6; w++) {
      const date = new Date(Date.UTC(2026, 0, 5 + 7 * w)).toISOString().slice(0, 10);
      fx.session(date, row(100 + 2 * w, 8, 8, 5, 3), {
        exercise: 'Squat pausa',
        variant: 'pausa',
        exposure: 'sq-pausa',
        key: `p${w}`,
        week: w + 1,
        block: 'B1',
      });
      fx.session(date, row(60 + w, 8, 8, 5, 2), {
        exercise: 'Squat tempo',
        variant: 'tempo',
        exposure: 'sq-tempo',
        slot: 'sq-tempo',
        key: `t${w}`,
        week: w + 1,
        block: 'B1',
      });
    }
    for (const s of fx.planned) if (s.variantKey === 'pausa') s.exposureRole = 'primaria';
    return fx;
  };

  it('primaryVariants: elige la variante primaria del bloque y su e1RM', () => {
    const fx = build();
    const p = primaryVariants(fx.planned, fx.actual, '2026-02-15');
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ lift: 'SQ', variantKey: 'pausa', source: 'rol_primaria', current: true });
    expect(p[0]?.best?.kg).toBeGreaterThan(100);
  });

  it('sin rol primaria se rotula «mas_series»', () => {
    const fx = build();
    for (const s of fx.planned) s.exposureRole = null;
    expect(primaryVariants(fx.planned, fx.actual, '2026-02-15')[0]).toMatchObject({
      variantKey: 'pausa',
      source: 'mas_series',
    });
  });

  it('sin rol: gana la prioridad más baja aunque tenga menos series, y informa la serie más pesada', () => {
    const fx = build();
    for (const s of fx.planned) {
      s.exposureRole = null;
      s.priority = s.variantKey === 'tempo' ? 1 : 2;
    }
    const [p] = primaryVariants(fx.planned, fx.actual, '2026-02-15');
    expect(p).toMatchObject({ variantKey: 'tempo', source: 'prioridad', priority: 1 });
    expect(p?.heaviest?.kg).toBe(65);
  });

  it('variante primaria sin RPE: no hay e1RM pero sí la serie real más pesada', () => {
    const fx = build();
    for (const a of fx.actual) a.rpe = null;
    const [p] = primaryVariants(fx.planned, fx.actual, '2026-02-15');
    expect(p?.last).toBeNull();
    expect(p?.withRpe).toBe(0);
    expect(p?.done).toBeGreaterThan(0);
    expect(p?.heaviest?.kg).toBe(110);
  });

  it('e1RM por variante, tendencia al alza y e1RM ausente a nivel movimiento', () => {
    const fx = build();
    const r = buildTrends({
      planned: fx.planned,
      actual: fx.actual,
      cutoff: '2026-02-15',
      params: withMin(),
      weeks: 8,
    });
    const lift = r.scopes.find((s) => s.id === 'lift:SQ')!;
    expect(lift.series.some((x) => x.metricId === 'e1rm')).toBe(false);
    const v = r.scopes.find((s) => s.variantKey === 'pausa')!;
    expect(v.primaryIn).toEqual(['B1']);
    const e = v.series.find((x) => x.metricId === 'e1rm')!;
    expect(e.planned).toBeNull();
    expect(e.actualTrend?.state).toBe('sube');
    // plan y real no se completan entre sí: una semana sin registro es hueco, no 0
    expect(e.actual!.filter((p) => p.value === null).length).toBeGreaterThan(0);
    expect(e.actual!.every((p) => p.value === null || p.value > 0)).toBe(true);
  });

  it('sin cambio mínimo configurado el e1RM no se clasifica', () => {
    const fx = build();
    const r = buildTrends({
      planned: fx.planned,
      actual: fx.actual,
      cutoff: '2026-02-15',
      params: buildParams({}),
      weeks: 8,
    });
    const e = r.scopes.find((s) => s.variantKey === 'pausa')!.series.find((x) => x.metricId === 'e1rm')!;
    expect(e.actualTrend?.state).toBe('umbral_no_configurado');
  });

  it('sin fuga de futuro: lo realizado después del corte no entra y la semana en curso no cuenta en acumulables', () => {
    const fx = build();
    const r = buildTrends({
      planned: fx.planned,
      actual: fx.actual,
      cutoff: '2026-01-21',
      params: withMin(),
      weeks: 6,
    });
    const nl = r.scopes.find((s) => s.id === 'lift:SQ')!.series.find((x) => x.metricId === 'nl')!;
    const after = nl.actual!.filter((p) => p.weekStart > mondayOf('2026-01-21'));
    expect(after.every((p) => p.value === null)).toBe(true);
    expect(nl.planned!.some((p) => p.future && p.value !== null)).toBe(true);
  });
});
