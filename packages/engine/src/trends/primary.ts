import { orderedBlocks } from '../block-analysis/select.js';
import { variantPerformance } from '../block-analysis/variant-performance.js';
import type { ActualSet, Lift, PlannedSet } from '../types.js';

/**
 * Variante PRIMARIA de cada movimiento en cada bloque y su e1RM observado. Sirve cuando el atleta no tiene (o no entrenó) el
 * ejercicio de competencia exacto: el e1RM se lee de la variante que el bloque trabajó como principal, rotulada con su nombre.
 * Nunca se transfiere un e1RM entre variantes.
 */
export interface PrimaryVariant {
  lift: Lift;
  blockKey: string;
  variantKey: string;
  exerciseName: string;
  /** `rol_primaria`: el plan la marca como primaria. `mas_series`: ninguna tiene rol primaria y se tomó la de más series (se rotula). */
  source: 'rol_primaria' | 'mas_series';
  /** Es el bloque vigente al corte. */
  current: boolean;
  closed: boolean;
  sets: number;
  last: { kg: number; date: string; week: number } | null;
  best: { kg: number; date: string; week: number } | null;
}

export function primaryVariants(
  planned: PlannedSet[],
  actual: ActualSet[],
  cutoff: string,
  o: { lift?: Lift; maxBlocks?: number } = {},
): PrimaryVariant[] {
  const started = orderedBlocks(planned, cutoff).filter((b) => b.start <= cutoff);
  const blocks = started.slice(-(o.maxBlocks ?? 4));
  const out: PrimaryVariant[] = [];
  for (const b of blocks) {
    const sets = planned.filter((s) => !s.isWarmup && s.lift !== null && s.blockKey === b.blockKey);
    for (const lift of ['SQ', 'BP', 'DL'] as Lift[]) {
      if (o.lift && o.lift !== lift) continue;
      const mine = sets.filter((s) => s.lift === lift);
      if (!mine.length) continue;
      const groups = new Map<string, { name: string; n: number; primary: boolean; priority: number }>();
      for (const s of mine) {
        const g = groups.get(s.variantKey) ?? {
          name: s.exerciseName,
          n: 0,
          primary: false,
          priority: 99,
        };
        g.n++;
        if (s.exposureRole === 'primaria') g.primary = true;
        g.priority = Math.min(g.priority, s.priority ?? 99);
        groups.set(s.variantKey, g);
      }
      const anyPrimary = [...groups.values()].some((g) => g.primary);
      const pool = [...groups.entries()].filter(([, g]) => !anyPrimary || g.primary);
      pool.sort((a, b2) => b2[1].n - a[1].n || a[1].priority - b2[1].priority || (a[0] < b2[0] ? -1 : 1));
      const [variantKey, g] = pool[0] as [string, (typeof pool)[number][1]];
      const perf = variantPerformance(planned, actual, b.blockKey, cutoff, b.closed, lift).find(
        (v) => v.variantKey === variantKey,
      );
      const lastPt = perf?.weekly.at(-1);
      out.push({
        lift,
        blockKey: b.blockKey,
        variantKey,
        exerciseName: g.name,
        source: anyPrimary ? 'rol_primaria' : 'mas_series',
        current: false,
        closed: b.closed,
        sets: g.n,
        last: lastPt ? { kg: lastPt.e1rm, date: lastPt.lastDate, week: lastPt.week } : null,
        best:
          perf && perf.bestKg !== null && perf.bestDate && perf.bestWeek !== null
            ? { kg: perf.bestKg, date: perf.bestDate, week: perf.bestWeek }
            : null,
      });
    }
  }
  // «vigente» = el último bloque (hasta el corte) en que el movimiento tiene series
  for (const lift of ['SQ', 'BP', 'DL'] as Lift[]) {
    const last = out.filter((x) => x.lift === lift).at(-1);
    if (last) last.current = true;
  }
  return out;
}
