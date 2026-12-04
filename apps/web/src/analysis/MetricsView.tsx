import { useMemo } from 'react';
import { MetricChart, DeltaTag, type CBlock, type CRow } from '../workspace/BlockCharts';
import { OverviewChart, type Annotation, type Threshold } from '../workspace/OverviewChart';
import { dateLabel, number } from '../workspace/ui';
import { ComplianceBlock, ZonesBlock } from './BlockExtras';
import { LEVEL_LABEL, SERIES_COLORS, periodLabel, tracesFor, valueOf } from './derive';
import { FAMILIES } from './families';
import type { AnalysisState } from './state';
import type { AnalysisMetric, AnalysisResult, Linked, PeriodRow } from './types';

type Band = { from: string; to: string; color: string; label: string };

/** Magnitudes con la misma unidad y la misma familia de escala comparten gráfico; el resto va en su propio gráfico. */
function groupByAxis(metrics: AnalysisMetric[]): AnalysisMetric[][] {
  const groups: AnalysisMetric[][] = [];
  for (const m of metrics) {
    const g = groups.find((x) => x[0]?.unit === m.unit && x[0]?.modelFamily === m.modelFamily);
    if (g) g.push(m);
    else groups.push([m]);
  }
  return groups;
}

/** Lista única de magnitudes agrupadas por familia: cada casillero decide qué se ve en el gráfico y en la tabla. */
export function MetricPicker({ metrics, state }: { metrics: AnalysisMetric[]; state: AnalysisState }) {
  return (
    <nav className="an-rail" aria-label="Magnitudes">
      {FAMILIES.map((f) => {
        const list = f.metrics
          .map((id) => metrics.find((m) => m.id === id))
          .filter((m): m is AnalysisMetric => !!m);
        if (!list.length) return null;
        return (
          <fieldset key={f.id} title={f.hint}>
            <legend>{f.title}</legend>
            {list.map((m) => (
              <label key={m.id}>
                <input
                  type="checkbox"
                  checked={state.sel.includes(m.id)}
                  onChange={() => state.toggle([m.id])}
                />
                <span>
                  {m.label}
                  <small>{m.unit}</small>
                </span>
              </label>
            ))}
          </fieldset>
        );
      })}
      <button type="button" className="an-rail-all" onClick={state.clear} disabled={!state.sel.length}>
        Limpiar selección
      </button>
    </nav>
  );
}

/** Tabla de períodos de las magnitudes elegidas. Con «Previsto vs real» suma la diferencia (real − previsto) de cada celda. */
function PeriodTable({
  periods,
  metrics,
  state,
  linked,
  onOpen,
}: {
  periods: PeriodRow[];
  metrics: AnalysisMetric[];
  state: AnalysisState;
  linked: Linked;
  onOpen: (p: PeriodRow) => void;
}) {
  const canDrill = state.scale !== 'session';
  const both = state.source === 'ambos';
  const side = state.source === 'plan' ? 'plan' : 'real';
  return (
    <div className="an-tablewrap">
      <table className="an-table">
        <thead>
          <tr>
            <th>{state.scale === 'macro' ? 'Macro y mesos' : LEVEL_LABEL[state.scale]}</th>
            {metrics.map((m) => (
              <th key={m.id}>
                {m.label}
                <small>{m.unit}</small>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {periods.map((p) => (
            <tr
              key={p.key}
              onMouseEnter={() => linked.set(p.from)}
              onMouseLeave={() => linked.set(null)}
              onClick={() =>
                !canDrill
                  ? onOpen(p)
                  : state.scale === 'macro' && p.granularity === 'meso'
                    ? state.goLevel('week', { block: p.blockKey })
                    : state.drill(p)
              }
              className={`${linked.date === p.from ? 'linked' : ''} ${p.future ? 'future' : ''} ${canDrill ? 'drill' : ''} ${p.granularity === 'macro' && state.scale === 'macro' ? 'total' : ''}`}
            >
              <th scope="row">
                {periodLabel(p, p.granularity)}
                <small>
                  {p.granularity === 'macro' || p.granularity === 'meso'
                    ? `${p.weeks} sem · ${dateLabel(p.from)} a ${dateLabel(p.to)}`
                    : p.blockKey}
                  {canDrill && ' · ver detalle'}
                </small>
              </th>
              {metrics.map((m) => {
                const v = valueOf(p, m.id, side);
                const plan = both && m.hasPlan ? valueOf(p, m.id, 'plan') : null;
                const diff = v !== null && plan !== null ? v - plan : null;
                return (
                  <td key={m.id}>
                    <span className="num">{v === null ? '—' : number(v, m.decimals)}</span>
                    {both && m.hasPlan && (
                      <small className="plan">
                        prev. {plan === null ? '—' : number(plan, m.decimals)}
                        {diff !== null && ` · dif. ${diff > 0 ? '+' : ''}${number(diff, m.decimals)}`}
                      </small>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BlockTable({
  rows,
  blocks,
  labels,
}: {
  rows: CRow[];
  blocks: CBlock[];
  labels: Record<string, string>;
}) {
  return (
    <div className="an-tablewrap">
      <table className="an-table">
        <thead>
          <tr>
            <th>Bloque</th>
            {rows.map((r) => (
              <th key={r.metricId}>
                {labels[r.metricId] ?? r.metricId}
                <small>{r.unit}</small>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {blocks.map((b, i) => (
            <tr key={b.blockKey} className={b.closed ? '' : 'future'}>
              <th scope="row">
                B{i} · {b.blockKey}
                <small>
                  {b.weeks} sem{b.closed ? '' : ' · en curso'}
                </small>
              </th>
              {rows.map((r) => {
                const v = r.values[i] ?? null;
                return (
                  <td key={r.metricId}>
                    <span className="num">
                      {v === null ? 'No observada' : number(v, r.metricId.includes('tonnage') ? 0 : 1)}
                    </span>
                    {i > 0 && <DeltaTag d={r.deltas[i - 1]} />}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Evolución: las magnitudes elegidas en la lista, graficadas por semana/sesión (o resumidas por bloque) y su tabla.
 * «Previsto vs real» dibuja lo realizado sólido y lo previsto punteado; plan y real nunca se completan entre sí.
 */
export function MetricsView({
  data,
  state,
  linked,
  bands,
  marks,
  onOpen,
}: {
  data: AnalysisResult;
  state: AnalysisState;
  linked: Linked;
  bands: Band[];
  marks: Annotation[];
  onOpen: (p: PeriodRow) => void;
}) {
  const metrics = useMemo(
    () => data.metrics.filter((m) => m.id !== 'e1rm' && state.sel.includes(m.id)),
    [data.metrics, state.sel],
  );
  const groups = useMemo(() => groupByAxis(metrics), [metrics]);
  const th = data.blocks?.thresholds;
  const has = (id: string) => metrics.some((m) => m.id === id);
  const noPlan = state.source !== 'real' ? metrics.filter((m) => !m.hasPlan) : [];

  const thresholdsFor = (g: AnalysisMetric[]): Threshold[] => {
    const out: Threshold[] = [];
    if (!th) return out;
    if (g.some((m) => m.id === 'rpe_dev'))
      out.push({
        from: th.rpeTolerance,
        to: 1000,
        color: 'var(--warn)',
        label: `sobre la tolerancia (+${number(th.rpeTolerance, 1)})`,
      });
    if (g.some((m) => m.id === 'compliance_sets'))
      out.push({
        from: 0,
        to: 100 * th.compliance,
        color: 'var(--warn)',
        label: `bajo el mínimo configurado (${number(100 * th.compliance, 0)} %)`,
      });
    if (g.some((m) => m.id === 'fatigue_end'))
      out.push({
        from: th.fatigue,
        to: 10,
        color: 'var(--warn)',
        label: `desde ${number(th.fatigue, 0)}: cuenta para R-FREQUENCY`,
      });
    return out;
  };

  const blockRows = useMemo(() => {
    const rows = (data.blocks?.rows ?? []) as unknown as CRow[];
    return metrics.flatMap((m) => {
      const r = m.blockRow ? rows.find((x) => x.metricId === m.blockRow) : undefined;
      return r ? [r] : [];
    });
  }, [data.blocks, metrics]);
  const labelByRow = Object.fromEntries(
    metrics.filter((m) => m.blockRow).map((m) => [m.blockRow as string, m.label]),
  );
  const cblocks = (data.blocks?.window.blocks ?? []) as CBlock[];

  if (!metrics.length)
    return <p className="an-empty">Elegí una o más magnitudes en la lista para ver su evolución.</p>;

  const side = state.source === 'plan' ? 'plan' : 'real';
  // En el nivel macro la primera fila es el total del macro; el gráfico muestra la evolución de sus mesos.
  const chartPeriods = data.periods.filter((p) => p.granularity !== 'macro' || state.scale !== 'macro');
  const hasData = (g: AnalysisMetric[]) =>
    chartPeriods.some((p) =>
      g.some(
        (m) =>
          valueOf(p, m.id, side) !== null || (state.source === 'ambos' && valueOf(p, m.id, 'plan') !== null),
      ),
    );

  return (
    <div className="an-evo">
      <Crumbs data={data} state={state} />
      <div className="an-evohead">
        {(state.scale === 'week' || state.scale === 'session') && (
          <div className="an-seg" role="group" aria-label="Vista">
            <button
              type="button"
              aria-pressed={state.mode === 'periodo'}
              onClick={() => state.setMode('periodo')}
            >
              Por {state.scale === 'session' ? 'sesión' : 'semana'}
            </button>
            <button
              type="button"
              aria-pressed={state.mode === 'bloque'}
              onClick={() => state.setMode('bloque')}
            >
              Por bloque
            </button>
          </div>
        )}
        {state.source === 'ambos' && state.mode === 'periodo' && (
          <span className="an-legend">
            <i className="solid" /> real <i className="dash" /> previsto
          </span>
        )}
      </div>

      {state.mode === 'periodo' || state.scale === 'macro' || state.scale === 'meso' ? (
        <>
          {groups.map((g) => (
            <div className="an-chart" key={g.map((m) => m.id).join()}>
              {hasData(g) ? (
                <OverviewChart
                  title={g.map((m) => m.label).join(' · ')}
                  unit={g[0]?.unit ?? ''}
                  traces={g.flatMap((m) =>
                    tracesFor(
                      chartPeriods,
                      m,
                      state.source,
                      SERIES_COLORS[metrics.indexOf(m) % SERIES_COLORS.length] as string,
                    ),
                  )}
                  bands={bands}
                  annotations={marks}
                  thresholds={thresholdsFor(g)}
                  area={g.length > 1}
                  zoom={!g.some((m) => ['compliance_sets', 'fatigue_end'].includes(m.id))}
                  domain={
                    g.some((m) => m.id === 'fatigue_end')
                      ? [0, 10]
                      : g.some((m) => m.id === 'compliance_sets')
                        ? [0, 100]
                        : undefined
                  }
                  height={g.length === 1 && groups.length > 2 ? 190 : 240}
                  width={1040}
                  linkedDate={linked.date}
                  onHoverDate={linked.set}
                />
              ) : (
                <p className="an-empty">
                  Sin registros de {g.map((m) => m.label).join(', ')} en este período
                  {state.source === 'plan' || state.source === 'ambos'
                    ? ''
                    : '. Probá «Previsto vs real» o ampliá el período'}
                  .
                </p>
              )}
            </div>
          ))}
          {noPlan.length > 0 && (
            <p className="an-note">
              {noPlan.map((m) => m.label).join(', ')}: no tiene versión prevista, solo se ve lo real.
            </p>
          )}
          <PeriodTable
            periods={data.periods}
            metrics={metrics}
            state={state}
            linked={linked}
            onOpen={onOpen}
          />
        </>
      ) : blockRows.length && data.blocks ? (
        <>
          {blockRows.slice(0, 2).map((r) => (
            <MetricChart
              key={r.metricId}
              row={r}
              label={labelByRow[r.metricId] ?? r.metricId}
              blocks={cblocks}
            />
          ))}
          <BlockTable rows={blockRows} blocks={cblocks} labels={labelByRow} />
          {(has('tonnage') || has('intensity_simple') || has('intensity_by_reps')) && (
            <ZonesBlock data={data} />
          )}
          {has('compliance_sets') && <ComplianceBlock data={data} />}
          {blockRows.length < metrics.length && (
            <p className="an-note">
              {metrics
                .filter((m) => !m.blockRow)
                .map((m) => m.label)
                .join(', ')}
              : sin vista por bloque; se ve por {state.scale === 'week' ? 'semana' : 'sesión'}.
            </p>
          )}
        </>
      ) : (
        <p className="an-empty">No hay bloques con datos para comparar en este período.</p>
      )}
    </div>
  );
}

/** Dónde estoy: Macro › Meso › Semana. Cada tramo vuelve a ese nivel. */
function Crumbs({ data, state }: { data: AnalysisResult; state: AnalysisState }) {
  const macro = data.structure.macros.find((m) => m.id === (state.macro || data.structure.selectedMacroId));
  const meso = [...data.structure.macros.flatMap((m) => m.mesos), ...data.structure.looseMesos].find(
    (m) => m.blockKey === state.focusBlock,
  );
  const items: { label: string; go: () => void; current: boolean }[] = [
    {
      label: macro ? macro.name : 'Todo el período',
      go: () => state.goLevel('macro'),
      current: state.scale === 'macro',
    },
    { label: 'Mesos', go: () => state.goLevel('meso'), current: state.scale === 'meso' },
  ];
  if (state.scale === 'week' || state.scale === 'session')
    items.push({
      label: meso?.name ?? (state.focusBlock || 'Semanas'),
      go: () => state.goLevel('week', { block: state.focusBlock || undefined }),
      current: state.scale === 'week',
    });
  if (state.scale === 'session')
    items.push({ label: `Semana ${state.focusWeek ?? ''}`.trim(), go: () => undefined, current: true });
  return (
    <ol className="an-crumbs" aria-label="Nivel de detalle">
      {items.map((it) => (
        <li key={it.label} aria-current={it.current ? 'location' : undefined}>
          {it.current ? (
            it.label
          ) : (
            <button type="button" onClick={it.go}>
              {it.label}
            </button>
          )}
        </li>
      ))}
    </ol>
  );
}
