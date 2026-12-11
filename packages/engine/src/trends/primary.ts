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
  /**
   * Cómo se eligió: `rol_primaria` (el plan la marca con rol primaria), `prioridad` (la de menor número de prioridad del bloque,
   * que es como el coach marca la principal) o `mas_series` (nada marcado: la de más series). Siempre se rotula.
   */
  source: 'rol_primaria' | 'prioridad' | 'mas_series';
  priority: number | null;
  /** Es el bloque vigente al corte. */
  current: boolean;
  closed: boolean;
  sets: number;
  /** Series hechas y, de ellas, las que tienen RPE real (sin RPE no hay e1RM). */
  done: number;
  withRpe: number;
  /** Serie real más pesada de la variante en el bloque (dato observado, no estimación). */
  heaviest: { kg: number; reps: number; date: string; rpe: number | null } | null;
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
  const amap = new Map(actual.map((a) => [a.plannedSetId, a]));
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
      const minPriority = Math.min(...[...groups.values()].map((g) => g.priority));
      const byPriority = !anyPrimary && minPriority < 99;
      const pool = [...groups.entries()].filter(([, g]) =>
        anyPrimary ? g.primary : byPriority ? g.priority === minPriority : true,
      );
      pool.sort((a, b2) => b2[1].n - a[1].n || a[1].priority - b2[1].priority || (a[0] < b2[0] ? -1 : 1));
      const [variantKey, g] = pool[0] as [string, (typeof pool)[number][1]];
      const perf = variantPerformance(planned, actual, b.blockKey, cutoff, b.closed, lift).find(
        (v) => v.variantKey === variantKey,
      );
      const lastPt = perf?.weekly.at(-1);
      let done = 0;
      let withRpe = 0;
      let heaviest: PrimaryVariant['heaviest'] = null;
      for (const ps of mine) {
        if (ps.variantKey !== variantKey) continue;
        const a = amap.get(ps.id);
        if (!a || a.status !== 'done' || !a.performedOn || a.performedOn > cutoff) continue;
        done++;
        if (a.rpe !== null) withRpe++;
        if (a.kg !== null && a.reps !== null && (!heaviest || a.kg > heaviest.kg))
          heaviest = { kg: a.kg, reps: a.reps, date: a.performedOn, rpe: a.rpe };
      }
      out.push({
        lift,
        blockKey: b.blockKey,
        variantKey,
        exerciseName: g.name,
        source: anyPrimary ? 'rol_primaria' : byPriority ? 'prioridad' : 'mas_series',
        priority: byPriority ? minPriority : null,
        current: false,
        closed: b.closed,
        sets: g.n,
        done,
        withRpe,
        heaviest,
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
