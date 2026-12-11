import { buildTrends, knownAt, type Lift } from '@coaching/engine';
import type { TrendsResult } from '@coaching/contracts';
import type { HistoryRepo } from '../repositories/history.js';
import type { DataLoader } from './data.js';

/** Tendencias semanales (previsto vs real) por movimiento y variante. Solo lectura; el plan es el conocido al corte. */
export class TrendsService {
  constructor(
    private loader: DataLoader,
    private history: HistoryRepo,
  ) {}

  async build(
    athleteId: string,
    o: { asOf: string; weeks?: number; lift: Lift | 'ALL' },
  ): Promise<TrendsResult> {
    const d = await this.loader.load(athleteId, o.asOf);
    const k = knownAt(
      {
        plannedSets: d.planned,
        actualSets: d.actual,
        snapshots: await this.history.listVersions(athleteId),
        coachReviews: d.reviews,
        changeEvents: d.events,
      },
      o.asOf,
    );
    return buildTrends({
      planned: k.plannedSets,
      actual: k.actualSets,
      cutoff: o.asOf,
      params: d.params,
      weeks: o.weeks,
      lift: o.lift,
    });
  }
}
