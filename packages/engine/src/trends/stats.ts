import { daysBetween } from '../dates.js';

/**
 * Estadística DESCRIPTIVA de una serie semanal. No predice ni diagnostica: resume hacia dónde fue la serie en la ventana mirada,
 * con su incertidumbre. Un hueco (null) es dato faltante: no se interpola ni se cuenta como cero.
 */
export const TREND_VERSION = 'trends-v1';

export type TrendState =
  | 'sube'
  | 'baja'
  | 'estable'
  | 'sin_senal' // hay variación pero no se distingue del ruido
  | 'datos_insuficientes'
  | 'umbral_no_configurado'; // e1RM sin «cambio mínimo relevante» del atleta: se dan los números, no la clasificación

export interface TrendInput {
  date: string;
  value: number | null;
}

export interface TrendFit {
  /** Puntos con dato usados en el ajuste. */
  n: number;
  /** Pendiente por semana (unidad de la métrica / semana). */
  slopePerWeek: number;
  /** Intervalo de ~95 % de la pendiente (t de Student con n−2 g.l.). null si n < 3. */
  slopeLow: number | null;
  slopeHigh: number | null;
  /** Variación ajustada a lo largo de la ventana (pendiente × semanas abarcadas). */
  fittedChange: number;
  /** Cuánto de la variación explica la recta (0–1). Bajo = serie ruidosa. */
  r2: number | null;
  spanWeeks: number;
}

export interface TrendStats {
  state: TrendState;
  /** Por qué el estado es ese (texto corto, para mostrar tal cual). */
  reason: string;
  n: number;
  last: { value: number; date: string } | null;
  best: { value: number; date: string } | null;
  /** Semanas (calendario) entre el mejor valor y el último punto con dato. null sin datos. */
  weeksSinceBest: number | null;
  /** Último valor respecto del mejor (en la unidad de la métrica, ≤ 0). */
  belowBest: number | null;
  belowBestPct: number | null;
  /** Ajuste sobre toda la ventana y sobre las últimas `recentWeeks` semanas. */
  whole: TrendFit | null;
  recent: TrendFit | null;
  recentWeeks: number;
  /** Media de las últimas `recentWeeks` semanas contra la media de las `recentWeeks` anteriores. */
  recentMean: number | null;
  priorMean: number | null;
  meanChange: number | null;
  meanChangePct: number | null;
  /** Descriptivo: sin nuevo máximo desde hace ≥ `PLATEAU_WEEKS` semanas con variación reciente por debajo del umbral. NO es un pronóstico. */
  noNewBest: boolean;
}

export interface Threshold {
  kg: number | null;
  pct: number | null;
}

export const RECENT_WEEKS = 4;
export const PLATEAU_WEEKS = 4;
export const MIN_POINTS = 4;

// t de Student bilateral al 95 % para 1..30 g.l. (más de 30: ~1,96).
const T95 = [
  12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131,
  2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042,
];
const tCrit = (df: number) => (df < 1 ? NaN : (T95[df - 1] ?? 1.96));

/** Regresión lineal por mínimos cuadrados sobre (semanas desde el primer punto, valor). */
export function fitLine(points: { date: string; value: number }[]): TrendFit | null {
  const n = points.length;
  if (n < 2) return null;
  const t0 = points[0]!.date;
  const xs = points.map((p) => daysBetween(p.date, t0) / 7);
  const ys = points.map((p) => p.value);
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (xs[i]! - mx) ** 2;
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    syy += (ys[i]! - my) ** 2;
  }
  if (sxx === 0) return null;
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  let sse = 0;
  for (let i = 0; i < n; i++) sse += (ys[i]! - (intercept + slope * xs[i]!)) ** 2;
  let low: number | null = null;
  let high: number | null = null;
  if (n >= 3) {
    const se = Math.sqrt(sse / (n - 2) / sxx);
    const t = tCrit(n - 2);
    low = slope - t * se;
    high = slope + t * se;
  }
  const span = xs[n - 1]! - xs[0]!;
  return {
    n,
    slopePerWeek: slope,
    slopeLow: low,
    slopeHigh: high,
    fittedChange: slope * span,
    r2: syy > 0 ? 1 - sse / syy : null,
    spanWeeks: span,
  };
}

const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);

/** Cambio mínimo relevante en la unidad de la métrica, respecto de `base`. Si hay kg y % se exigen ambos (el mayor). null = no configurado. */
export function thresholdValue(t: Threshold | null, base: number): number | null {
  if (!t) return null;
  const kg = t.kg !== null && t.kg > 0 ? t.kg : null;
  const pct = t.pct !== null && t.pct > 0 ? (t.pct / 100) * base : null;
  if (kg === null && pct === null) return null;
  return Math.max(kg ?? 0, pct ?? 0);
}

/**
 * Resume una serie semanal (en orden). `threshold` solo se pasa para e1RM (viene de la configuración del atleta): con él se clasifica
 * «sube / baja / estable»; sin él, e1RM queda en `umbral_no_configurado`. Las demás magnitudes se clasifican solo por la
 * incertidumbre de la pendiente (sube/baja si el intervalo no incluye 0; si no, `sin_senal`).
 */
export function describeTrend(
  series: TrendInput[],
  opts: { threshold?: Threshold | null; needsThreshold?: boolean } = {},
): TrendStats {
  const all = series.filter((p): p is { date: string; value: number } => p.value !== null);
  const n = all.length;
  const empty = (state: TrendState, reason: string): TrendStats => ({
    state,
    reason,
    n,
    last: null,
    best: null,
    weeksSinceBest: null,
    belowBest: null,
    belowBestPct: null,
    whole: null,
    recent: null,
    recentWeeks: RECENT_WEEKS,
    recentMean: null,
    priorMean: null,
    meanChange: null,
    meanChangePct: null,
    noNewBest: false,
  });
  if (!n) return empty('datos_insuficientes', 'Sin datos en la ventana.');
  const lastP = all[n - 1]!;
  let best = all[0]!;
  // empate: cuenta el más reciente (igual que el resto del motor)
  for (const p of all) if (p.value >= best.value) best = p;
  const whole = n >= 3 ? fitLine(all) : null;
  const lastDate = series[series.length - 1]!.date;
  const cutRecent = series.slice(-RECENT_WEEKS);
  const prior = series.slice(-2 * RECENT_WEEKS, -RECENT_WEEKS);
  const recentPts = cutRecent.filter((p): p is { date: string; value: number } => p.value !== null);
  const recent = recentPts.length >= 3 ? fitLine(recentPts) : null;
  const rMean = mean(recentPts.map((p) => p.value));
  const pMean = mean(prior.flatMap((p) => (p.value === null ? [] : [p.value])));
  const meanChange = rMean !== null && pMean !== null ? rMean - pMean : null;
  const base: TrendStats = {
    state: 'datos_insuficientes',
    reason: '',
    n,
    last: { value: lastP.value, date: lastP.date },
    best: { value: best.value, date: best.date },
    weeksSinceBest: Math.floor(daysBetween(lastDate, best.date) / 7),
    belowBest: lastP.value - best.value,
    belowBestPct: best.value ? ((lastP.value - best.value) / best.value) * 100 : null,
    whole,
    recent,
    recentWeeks: RECENT_WEEKS,
    recentMean: rMean,
    priorMean: pMean,
    meanChange,
    meanChangePct: meanChange !== null && pMean ? (meanChange / pMean) * 100 : null,
    noNewBest: false,
  };
  if (n < MIN_POINTS)
    return { ...base, reason: `Hay ${n} semana${n === 1 ? '' : 's'} con dato; hacen falta ${MIN_POINTS}.` };
  // La tendencia que se clasifica es la de las semanas recientes; si hay pocas, la de toda la ventana.
  const fit = recent ?? whole;
  if (!fit || fit.slopeLow === null || fit.slopeHigh === null)
    return { ...base, reason: 'No alcanzan los puntos para ajustar una recta.' };
  const scope = recent ? `últimas ${RECENT_WEEKS} semanas` : 'toda la ventana';
  const distinct = fit.slopeLow > 0 || fit.slopeHigh < 0; // el intervalo no incluye 0
  if (opts.needsThreshold) {
    const thr = thresholdValue(opts.threshold ?? null, rMean ?? lastP.value);
    if (thr === null)
      return {
        ...base,
        state: 'umbral_no_configurado',
        reason: 'Falta el «cambio mínimo relevante» del atleta: se muestran los números, sin clasificar.',
      };
    const change = fit.fittedChange;
    let state: TrendState;
    let reason: string;
    if (Math.abs(change) < thr) {
      state = 'estable';
      reason = `Variación ajustada (${scope}) menor al cambio mínimo relevante.`;
    } else if (!distinct) {
      state = 'sin_senal';
      reason = `La variación supera el umbral pero el intervalo de la pendiente incluye 0 (serie ruidosa).`;
    } else {
      state = change > 0 ? 'sube' : 'baja';
      reason = `Variación ajustada (${scope}) mayor al cambio mínimo relevante y con pendiente distinguible de 0.`;
    }
    const noNewBest = (base.weeksSinceBest ?? 0) >= PLATEAU_WEEKS && state !== 'sube';
    return { ...base, state, reason, noNewBest };
  }
  const state: TrendState = !distinct ? 'sin_senal' : fit.slopePerWeek > 0 ? 'sube' : 'baja';
  return {
    ...base,
    state,
    reason: distinct
      ? `Pendiente distinguible de 0 (${scope}).`
      : `Pendiente no distinguible de 0 (${scope}); no hay umbral de relevancia para esta magnitud.`,
  };
}
