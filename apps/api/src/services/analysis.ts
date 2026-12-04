import { ANALYSIS_METRICS, buildPeriods, knownAt, type Granularity, type Lift } from '@coaching/engine';
import type { AnalysisResult, AnalysisStructure, DistributionBasis } from '@coaching/contracts';
import type { ProgrammingRepo } from '../repositories/programming.js';
import type { HistoryRepo } from '../repositories/history.js';
import type { BlockAnalysisService } from './block-analysis.js';
import type { DataLoader } from './data.js';
import type { HistoryService } from './history.js';
import type { QueryService } from './queries.js';

const ANALYSIS_FRAME_VERSION = 'analysis-frame-v1';

const addDays = (iso: string, n: number): string =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/**
 * Analizar: UNA respuesta con todo lo que la pantalla muestra (períodos, bloques, distribución, récords, TTP). Solo lectura.
 * Reutiliza los servicios existentes (no recalcula nada) y la web solo presenta: sin agregación en el navegador.
 * Todo respeta el corte `asOf`; lo previsto y lo realizado viajan por separado.
 */
export class AnalysisService {
  constructor(
    private loader: DataLoader,
    private history: HistoryRepo,
    private blockAnalysis: BlockAnalysisService,
    private queries: QueryService,
    private historyService: HistoryService,
    private programming: ProgrammingRepo,
  ) {}

  async build(
    athleteId: string,
    o: {
      asOf: string;
      from?: string;
      to?: string;
      lift: Lift | 'ALL';
      granularity: Granularity;
      macroId?: string;
      block?: string;
      blocksSource?: 'planned' | 'actual';
    },
  ): Promise<AnalysisResult> {
    const d = await this.loader.load(athleteId, o.asOf);
    const k = knownAt(
      {
        plannedSets: d.planned,
        actualSets: d.actual,
        snapshots: await this.history.listVersions(athleteId),
        sessionFeedback: d.feedback,
        coachReviews: d.reviews,
        changeEvents: d.events,
      },
      o.asOf,
    );
    const [macros, mesos] = await Promise.all([
      this.programming.listMacros(athleteId),
      this.programming.listMesos(athleteId),
    ]);
    const mesoOf = (m: (typeof mesos)[number]) => ({
      blockKey: m.blockKey,
      name: m.name,
      objective: m.objective,
      startDate: m.startDate,
      endDate: m.endDate,
    });
    const structure: AnalysisStructure = {
      macros: macros.map((m) => ({
        id: m.id,
        name: m.name,
        objective: m.objective,
        status: m.status,
        startDate: m.startDate,
        endDate: m.endDate,
        mesos: mesos
          .filter((x) => x.macroId === m.id)
          .map(mesoOf)
          .sort((a, b) => ((a.startDate ?? '') < (b.startDate ?? '') ? -1 : 1)),
      })),
      looseMesos: mesos.filter((x) => !x.macroId || !macros.some((m) => m.id === x.macroId)).map(mesoOf),
      selectedMacroId: null,
    };
    // «auto»: el macro vigente al corte; si ninguno lo contiene, el último que ya empezó
    const started = macros
      .filter((m) => m.startDate <= o.asOf)
      .sort((a, b) => (a.startDate < b.startDate ? 1 : -1));
    const auto = started.find((m) => m.endDate === null || m.endDate >= o.asOf) ?? started[0];
    const macro =
      o.macroId === 'auto' ? auto : o.macroId ? macros.find((m) => m.id === o.macroId) : undefined;
    // Con un macro elegido el período es TODO el macro: sus fechas y, si no las tiene, lo que abarca su plan (también las semanas
    // futuras, que son lo previsto). Se toma el rango más amplio entre lo declarado y lo planificado.
    const macroKeys = new Set(
      structure.macros.find((m) => m.id === macro?.id)?.mesos.map((x) => x.blockKey) ?? [],
    );
    const planDates = k.plannedSets
      .filter((x) => macroKeys.has(x.blockKey) && !x.isWarmup)
      .map((x) => x.plannedDate)
      .sort();
    const declared = macro
      ? [
          macro.endDate,
          ...(structure.macros.find((m) => m.id === macro.id)?.mesos.map((x) => x.endDate) ?? []),
        ].filter((x): x is string => !!x)
      : [];
    const macroEnd = macro
      ? [...declared, planDates[planDates.length - 1] ?? o.asOf].sort().pop()
      : undefined;
    structure.selectedMacroId = macro?.id ?? null;
    const from = macro
      ? [macro.startDate, planDates[0] ?? macro.startDate].sort()[0]!
      : (o.from ?? addDays(o.asOf, -182));
    const to = macroEnd ?? o.to ?? o.asOf;
    const macroOf: Record<string, { id: string; name: string }> = {};
    const mesoNames: Record<string, string> = {};
    for (const m of mesos) {
      mesoNames[m.blockKey] = m.name;
      const mc = macros.find((x) => x.id === m.macroId);
      if (mc) macroOf[m.blockKey] = { id: mc.id, name: mc.name };
    }
    const periodsOf = (granularity: Granularity) =>
      buildPeriods({
        planned: k.plannedSets,
        actual: k.actualSets,
        feedback: k.sessionFeedback,
        cutoff: o.asOf,
        from,
        to,
        lift: o.lift,
        granularity,
        macroOf,
        mesoNames,
      });
    const periods = periodsOf(o.granularity);
    // Totales del macro y de cada meso (promedio por semana) para la fila de resumen; la evolución se ve siempre semana a semana.
    const rollups = [...periodsOf('macro'), ...periodsOf('meso')];
    const blocks = await this.blockAnalysis.build(athleteId, {
      asOf: o.asOf,
      block: o.block,
      source: o.blocksSource ?? 'actual',
      lift: o.lift,
    });
    const cutoff = o.asOf;
    const lift = o.lift === 'ALL' ? undefined : o.lift;
    const slim = async (basis: 'realizado' | 'previsto'): Promise<DistributionBasis> => {
      const core = await this.queries.core(athleteId, {
        from,
        to: basis === 'previsto' ? to : to > cutoff ? cutoff : to,
        cutoff: basis === 'previsto' && to > cutoff ? to : cutoff,
        lift,
        domain: 'recomendado',
        view: 'weeks',
        basis,
      });
      const weeks = core.weeks.map((w) => ({
        from: w.week.from,
        to: w.week.to,
        muscles: w.muscles.rows.map((r) => ({
          muscle: r.muscle,
          label: r.label,
          directSets: r.directSets,
          indirectSets: r.indirectSets,
          equivalentSets: r.equivalentSets,
        })),
        patterns: w.patterns.rows.map((r) => ({
          pattern: r.pattern,
          sets: r.sets,
          nl: r.nl,
          tonnage: r.tonnage,
        })),
      }));
      return {
        weeks,
        muscles: core.muscles.rows.map((r) => ({
          muscle: r.muscle,
          label: r.label,
          directSets: r.directSets,
          indirectSets: r.indirectSets,
          equivalentSets: r.equivalentSets,
        })),
        patterns: core.patterns.rows.map((r) => ({
          pattern: r.pattern,
          sets: r.sets,
          nl: r.nl,
          tonnage: r.tonnage,
        })),
      };
    };
    const [actual, planned, recs, summary] = await Promise.all([
      slim('realizado'),
      slim('previsto'),
      this.queries.records(athleteId, cutoff),
      this.historyService.blocks(athleteId, cutoff),
    ]);
    return {
      version: ANALYSIS_FRAME_VERSION,
      athleteId,
      asOf: o.asOf,
      from,
      to,
      lift: o.lift,
      granularity: o.granularity,
      structure,
      metrics: ANALYSIS_METRICS,
      periods,
      rollups,
      blocks,
      distribution: { actual, planned },
      records: recs.records.map((r) => ({
        type: r.type,
        exercise: r.exercise,
        variantKey: r.variantKey,
        key: r.key,
        value: r.value,
        unit: r.unit,
        date: r.date,
        isRealPR: r.isRealPR,
      })),
      references: d.references
        .filter((r) => r.asOf <= o.asOf)
        .map((r) => ({ exercise: r.exerciseName, kg: r.kg, source: r.source, date: r.asOf })),
      summary,
    };
  }
}
