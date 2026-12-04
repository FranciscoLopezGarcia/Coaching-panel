import { dateLabel } from '../workspace/ui';
import type { Trace } from '../workspace/OverviewChart';
import type { AnalysisMetric, PeriodRow, Scale, Source } from './types';

/** Valor de una métrica en un período según la fuente elegida. null = sin dato (nunca 0). */
export const valueOf = (p: PeriodRow, id: string, side: 'real' | 'plan'): number | null =>
  (side === 'real' ? p.actual : p.planned)?.[id] ?? null;

export const hasPlan = (m: AnalysisMetric | undefined): boolean => !!m?.hasPlan;

/** Etiqueta corta de un período: nombre del macro/meso, «S2 · 08 jun» (semana del bloque) o la fecha de la sesión. */
export function periodLabel(p: PeriodRow, scale: Scale): string {
  if (scale === 'macro') return p.label ?? 'Macro';
  if (scale === 'meso') return p.label ?? p.blockKey;
  return scale === 'week' ? `S${p.weekNo} · ${dateLabel(p.from)}` : dateLabel(p.from);
}

/** Nombre del nivel para los textos de la pantalla. */
export const LEVEL_LABEL: Record<Scale, string> = {
  macro: 'Macro',
  meso: 'Meso',
  week: 'Micro (semana)',
  session: 'Sesión',
};

/**
 * Un valor parcial con menos de la mitad de las series no se dibuja: una línea de «previsto» calculada con el 6 % de las series
 * parece un plan casi en cero. Ese valor sigue en la tabla, con su cobertura. Es un criterio de presentación, no de cálculo.
 */
export const MIN_COVER = 0.5;
export const lowCover = (p: PeriodRow, id: string, side: 'real' | 'plan'): boolean => {
  const c = (side === 'real' ? p.coverage.actual : p.coverage.planned)[id];
  return !!c && c.used / c.total < MIN_COVER;
};

/** Series para el gráfico: lo realizado (sólido) y, si corresponde, lo previsto (punteado). */
export function tracesFor(
  periods: PeriodRow[],
  metric: AnalysisMetric,
  source: Source,
  color: string,
): Trace[] {
  const out: Trace[] = [];
  if (source !== 'plan')
    out.push({
      label: metric.label,
      color,
      points: periods.map((p) => ({
        date: p.from,
        value: lowCover(p, metric.id, 'real') ? null : valueOf(p, metric.id, 'real'),
      })),
    });
  if (source !== 'real' && metric.hasPlan)
    out.push({
      label: metric.label,
      color,
      dashed: true,
      legend: 'previsto',
      points: periods.map((p) => ({
        date: p.from,
        value: lowCover(p, metric.id, 'plan') ? null : valueOf(p, metric.id, 'plan'),
      })),
    });
  return out;
}

/** Paleta de series (tokens de la identidad): acero, hueso, gris y acero oscuro. */
export const SERIES_COLORS = ['var(--c-steel)', 'var(--c-bone)', 'var(--c-gray)', 'var(--c-steel-dk)'];
