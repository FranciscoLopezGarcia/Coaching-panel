import { isoToDays, shiftIsoDate } from '../dates.js';
import { SERIES_PICK } from '../analysis/registry.js';
import { e1rm } from '../e1rm.js';
import { groupMetrics } from '../metrics.js';
import type { EngineParams } from '../params.js';
import type { ActualSet, Lift, PlannedSet } from '../types.js';
import { toViews, type SetView } from '../views.js';
import { primaryVariants } from './primary.js';
import { describeTrend, TREND_VERSION, type TrendStats } from './stats.js';

export interface TrendPoint {
  /** Lunes de la semana. */
  weekStart: string;
  /** null = sin dato (hueco; nunca 0 por ausencia). */
  value: number | null;
  /** Series (o, en e1RM, observaciones) que sustentan el punto. */
  n: number;
  /** La semana todavía no terminó al corte: no entra en las tendencias de magnitudes acumulables. */
  partial: boolean;
  /** La semana empieza después del corte (solo lo previsto). */
  future: boolean;
}

export interface VsPlan {
  /** Semanas cerradas de la ventana reciente con real y previsto conocidos. */
  weeks: number;
  real: number;
  planned: number;
  /** real / previsto (null si lo previsto es 0). */
  ratio: number | null;
}

export interface TrendSeries {
  metricId: string;
  label: string;
  unit: string;
  decimals: number;
  /** Acumulable (suma por semana): la semana en curso se excluye del ajuste. */
  additive: boolean;
  /** Lo previsto: null en e1RM (el plan no tiene e1RM observado). En RPE son los objetivos, que nunca reemplazan al real. */
  planned: TrendPoint[] | null;
  actual: TrendPoint[] | null;
  plannedTrend: TrendStats | null;
  actualTrend: TrendStats | null;
  vsPlan: VsPlan | null;
}

export interface TrendScope {
  id: string;
  kind: 'lift' | 'variant';
  lift: Lift;
  variantKey: string | null;
  label: string;
  /** Bloques en los que esta variante es la primaria del movimiento. */
  primaryIn: string[];
  /** Series previstas / hechas de la variante dentro de la ventana. */
  plannedSets: number;
  doneSets: number;
  series: TrendSeries[];
}

export interface TrendsResult {
  version: typeof TREND_VERSION;
  asOf: string;
  /** Lunes de las semanas de la ventana (las últimas `weeks` hasta el corte, más las previstas por delante). */
  weeks: string[];
  weeksBack: number;
  /** Cambio mínimo relevante de cada movimiento (de la configuración del atleta); null = no configurado. */
  thresholds: Record<Lift, { kg: number | null; pct: number | null }>;
  scopes: TrendScope[];
}

export interface TrendsInput {
  planned: PlannedSet[];
  actual: ActualSet[];
  cutoff: string;
  params: EngineParams;
  /** Semanas hacia atrás desde el corte (por defecto 16; 4–52). */
  weeks?: number;
  /** Semanas previstas por delante del corte que se incluyen (solo lo previsto; por defecto 4). */
  ahead?: number;
  lift?: Lift | 'ALL';
}

const METRICS: {
  id: string;
  label: string;
  unit: string;
  decimals: number;
  additive: boolean;
}[] = [
  { id: 'nl', label: 'NL (repeticiones)', unit: 'reps', decimals: 0, additive: true },
  { id: 'sets', label: 'Series', unit: 'series', decimals: 0, additive: true },
  { id: 'tonnage', label: 'Tonelaje', unit: 'kg', decimals: 0, additive: true },
  { id: 'intensity_by_reps', label: 'Intensidad (%1RM)', unit: '%', decimals: 1, additive: false },
  { id: 'rpe_mean', label: 'RPE medio', unit: 'RPE', decimals: 1, additive: false },
];
const MAX_VARIANTS = 12;
const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));

/** Lunes de la semana de una fecha ISO. */
export const mondayOf = (iso: string): string => shiftIsoDate(iso, -((isoToDays(iso) + 3) % 7));

/**
 * Tendencias semanales por movimiento y por variante, previsto contra real. Solo lectura, sin fuga de futuro (lo realizado es
 * ≤ corte), sin mezclar variantes en e1RM y sin completar un universo con el otro. Resume (pendiente con su incertidumbre,
 * mejor valor, semanas sin nuevo máximo); no pronostica.
 */
export function buildTrends(inp: TrendsInput): TrendsResult {
  const weeksBack = clamp(Math.round(inp.weeks ?? 16), 4, 52);
  const ahead = clamp(Math.round(inp.ahead ?? 4), 0, 12);
  const cutWeek = mondayOf(inp.cutoff);
  const firstWeek = shiftIsoDate(cutWeek, -7 * (weeksBack - 1));
  const lastWeek = shiftIsoDate(cutWeek, 7 * ahead);
  const weeks: string[] = [];
  for (let w = firstWeek; w <= lastWeek; w = shiftIsoDate(w, 7)) weeks.push(w);
  const inWindow = (d: string) => d >= firstWeek && d < shiftIsoDate(lastWeek, 7);
  const weekIdx = new Map(weeks.map((w, i) => [w, i]));
  const isPast = (w: string) => w <= cutWeek;
  const isPartial = (w: string) => w === cutWeek && shiftIsoDate(w, 6) > inp.cutoff;

  const lifts: Lift[] = inp.lift && inp.lift !== 'ALL' ? [inp.lift] : ['SQ', 'BP', 'DL'];
  const thresholds = Object.fromEntries(
    (['SQ', 'BP', 'DL'] as Lift[]).map((l) => {
      const c = inp.params.perLift[l];
      return [l, { kg: c?.minChangeKg ?? null, pct: c?.minChangePct ?? null }];
    }),
  ) as TrendsResult['thresholds'];

  const pViews = toViews(inp.planned, inp.actual, 'planned', inp.cutoff).filter((v) => inWindow(v.date));
  const aViews = toViews(inp.planned, inp.actual, 'actual', inp.cutoff).filter((v) => inWindow(v.date));
  const primaries = primaryVariants(inp.planned, inp.actual, inp.cutoff);

  const bucket = (views: SetView[]): Map<number, SetView[]> => {
    const m = new Map<number, SetView[]>();
    for (const v of views) {
      const i = weekIdx.get(mondayOf(v.date));
      if (i !== undefined) m.set(i, [...(m.get(i) ?? []), v]);
    }
    return m;
  };

  const metricSeries = (pv: SetView[], av: SetView[], m: (typeof METRICS)[number]): TrendSeries => {
    const pick = SERIES_PICK[m.id] as (w: ReturnType<typeof groupMetrics>) => number | null;
    const make = (views: SetView[], universe: 'planned' | 'actual'): TrendPoint[] => {
      const b = bucket(views);
      return weeks.map((w, i) => {
        const v = b.get(i);
        const future = !isPast(w);
        // lo realizado no existe después del corte
        const value = v && !(universe === 'actual' && future) ? pick(groupMetrics(v, 0)) : null;
        return { weekStart: w, value, n: v?.length ?? 0, partial: isPartial(w), future };
      });
    };
    const planned = make(pv, 'planned');
    const actual = make(av, 'actual');
    const stat = (pts: TrendPoint[]) =>
      describeTrend(
        pts
          .filter((p) => !p.future && !(m.additive && p.partial))
          .map((p) => ({ date: p.weekStart, value: p.value })),
      );
    // previsto vs hecho en las últimas semanas CERRADAS en que ambos se conocen (faltante ≠ cero)
    let vsPlan: VsPlan | null = null;
    if (m.additive) {
      const recent = weeks
        .map((_, i) => i)
        .filter((i) => isPast(weeks[i]!) && !isPartial(weeks[i]!))
        .slice(-4);
      let real = 0;
      let plan = 0;
      let k = 0;
      for (const i of recent) {
        const a = actual[i]!.value;
        const p = planned[i]!.value;
        if (a === null || p === null) continue;
        real += a;
        plan += p;
        k++;
      }
      vsPlan = k ? { weeks: k, real, planned: plan, ratio: plan > 0 ? real / plan : null } : null;
    }
    return {
      metricId: m.id,
      label: m.label,
      unit: m.unit,
      decimals: m.decimals,
      additive: m.additive,
      planned,
      actual,
      plannedTrend: stat(planned),
      actualTrend: stat(actual),
      vsPlan,
    };
  };

  const e1rmSeries = (liftKey: Lift, av: SetView[]): TrendSeries => {
    const best = new Map<number, { e: number; n: number }>();
    for (const v of av) {
      if (v.kg === null || v.rpe === null) continue;
      const e = e1rm(v.kg, v.reps, v.rpe);
      const i = weekIdx.get(mondayOf(v.date));
      if (e === null || i === undefined) continue;
      const cur = best.get(i);
      best.set(i, { e: Math.max(cur?.e ?? 0, e), n: (cur?.n ?? 0) + 1 });
    }
    const actual: TrendPoint[] = weeks.map((w, i) => ({
      weekStart: w,
      value: best.get(i)?.e ?? null,
      n: best.get(i)?.n ?? 0,
      partial: isPartial(w),
      future: !isPast(w),
    }));
    const t = thresholds[liftKey];
    return {
      metricId: 'e1rm',
      label: 'e1RM (curva RPE, RPE real)',
      unit: 'kg',
      decimals: 1,
      additive: false,
      planned: null,
      actual,
      plannedTrend: null,
      actualTrend: describeTrend(
        actual.filter((p) => !p.future).map((p) => ({ date: p.weekStart, value: p.value })),
        { needsThreshold: true, threshold: t },
      ),
      vsPlan: null,
    };
  };

  const scopes: TrendScope[] = [];
  for (const lift of lifts) {
    const lp = pViews.filter((v) => v.lift === lift);
    const la = aViews.filter((v) => v.lift === lift);
    if (!lp.length && !la.length) continue;
    scopes.push({
      id: `lift:${lift}`,
      kind: 'lift',
      lift,
      variantKey: null,
      label: {
        SQ: 'Sentadilla (todas las variantes)',
        BP: 'Banca (todas las variantes)',
        DL: 'Peso muerto (todas las variantes)',
      }[lift],
      primaryIn: [],
      plannedSets: lp.length,
      doneSets: la.length,
      series: METRICS.map((m) => metricSeries(lp, la, m)),
    });
    const names = new Map<string, string>();
    for (const v of [...lp, ...la]) names.set(v.variantKey, v.exerciseName);
    const variants = [...names.keys()].map((k) => ({
      key: k,
      pv: lp.filter((v) => v.variantKey === k),
      av: la.filter((v) => v.variantKey === k),
      primaryIn: primaries.filter((p) => p.lift === lift && p.variantKey === k).map((p) => p.blockKey),
    }));
    variants.sort(
      (a, b) =>
        Number(b.primaryIn.length > 0) - Number(a.primaryIn.length > 0) ||
        b.av.length + b.pv.length - (a.av.length + a.pv.length) ||
        (a.key < b.key ? -1 : 1),
    );
    for (const v of variants.slice(0, MAX_VARIANTS))
      scopes.push({
        id: `variant:${lift}:${v.key}`,
        kind: 'variant',
        lift,
        variantKey: v.key,
        label: names.get(v.key) as string,
        primaryIn: v.primaryIn,
        plannedSets: v.pv.length,
        doneSets: v.av.length,
        series: [e1rmSeries(lift, v.av), ...METRICS.map((m) => metricSeries(v.pv, v.av, m))],
      });
  }
  return { version: TREND_VERSION, asOf: inp.cutoff, weeks, weeksBack, thresholds, scopes };
}
