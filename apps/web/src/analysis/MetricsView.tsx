import { useMemo, useState } from 'react';
import { MetricChart, DeltaTag, type CBlock, type CRow } from '../workspace/BlockCharts';
import { OverviewChart, type Annotation, type Threshold } from '../workspace/OverviewChart';
import { dateLabel, number } from '../workspace/ui';
import { ComplianceBlock, ZonesBlock } from './BlockExtras';
import { SERIES_COLORS, lowCover, periodLabel, tracesFor, valueOf } from './derive';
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
  // En pantallas angostas la lista empieza cerrada: el gráfico queda a la vista y el resumen dice qué hay elegido.
  const narrow = typeof window !== 'undefined' && window.matchMedia('(max-width: 1000px)').matches;
  return (
    <nav className="an-rail" aria-label="Magnitudes">
      <details open={!narrow}>
        <summary>
          {state.sel.length
            ? `Magnitudes: ${state.sel
                .map((id) => metrics.find((m) => m.id === id)?.label)
                .filter(Boolean)
                .join(', ')}`
            : 'Elegir magnitudes'}
        </summary>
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
      </details>
    </nav>
  );
}

function mesoNameOf(data: AnalysisResult, blockKey: string): string {
  return (
    [...data.structure.macros.flatMap((m) => m.mesos), ...data.structure.looseMesos].find(
      (m) => m.blockKey === blockKey,
    )?.name ?? blockKey
  );
}

/** Valor de una celda: real (y previsto con «Previsto vs real»). Si el valor es PARCIAL lo dice y no calcula diferencia. */
function Cell({
  p,
  m,
  state,
  noDiff,
}: {
  p: PeriodRow;
  m: AnalysisMetric;
  state: AnalysisState;
  /** Fila de total: real y previsto se promedian sobre sus propias semanas, así que no se restan. */
  noDiff?: boolean;
}) {
  const both = state.source === 'ambos';
  const side = state.source === 'plan' ? 'plan' : 'real';
  const v = valueOf(p, m.id, side);
  const cv = (side === 'plan' ? p.coverage.planned : p.coverage.actual)[m.id];
  const plan = both && m.hasPlan ? valueOf(p, m.id, 'plan') : null;
  const planCv = p.coverage.planned[m.id];
  const diff = !noDiff && v !== null && plan !== null && !cv && !planCv ? v - plan : null;
  return (
    <td>
      <span className="num">{v === null ? '—' : number(v, m.decimals)}</span>
      {cv && (
        <small className="partial" title="Calculado solo con las series que tienen el dato">
          parcial · {cv.used} de {cv.total} series
        </small>
      )}
      {both && m.hasPlan && (
        <small className="plan">
          prev. {plan === null ? '—' : number(plan, m.decimals)}
          {planCv && ` · parcial ${planCv.used}/${planCv.total}`}
          {diff !== null && ` · dif. ${diff > 0 ? '+' : ''}${number(diff, m.decimals)}`}
        </small>
      )}
    </td>
  );
}

/** Tabla semana a semana (o sesión a sesión) de las magnitudes elegidas, con una fila de total del alcance arriba. */
function PeriodTable({
  data,
  periods,
  metrics,
  state,
  linked,
  ordinals,
  onOpen,
}: {
  data: AnalysisResult;
  periods: PeriodRow[];
  metrics: AnalysisMetric[];
  state: AnalysisState;
  linked: Linked;
  ordinals: Map<string, number>;
  onOpen: (p: PeriodRow) => void;
}) {
  const weekly = state.scale === 'week';
  const total = weekly
    ? state.focusBlock
      ? data.rollups.find((r) => r.granularity === 'meso' && r.blockKey === state.focusBlock)
      : data.rollups.find((r) => r.granularity === 'macro')
    : undefined;
  return (
    <div className="an-tablewrap">
      <table className="an-table">
        <thead>
          <tr>
            <th>{weekly ? 'Semana' : 'Sesión'}</th>
            {metrics.map((m) => (
              <th key={m.id}>
                {m.label}
                <small>{m.unit}</small>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {total && (
            <tr className="total">
              <th scope="row">
                {state.focusBlock ? mesoNameOf(data, state.focusBlock) : (total.label ?? 'Macro')}
                <small>
                  promedio por semana · {total.weeks} sem · real y previsto sobre sus propias semanas
                </small>
              </th>
              {metrics.map((m) => (
                <Cell key={m.id} p={total} m={m} state={state} noDiff />
              ))}
            </tr>
          )}
          {periods.map((p) => (
            <tr
              key={p.key}
              className={`${linked.date === p.from ? 'linked' : ''} ${p.future ? 'future' : ''} ${weekly ? 'drill' : ''}`}
              onMouseEnter={() => linked.set(p.from)}
              onMouseLeave={() => linked.set(null)}
              onClick={() => (weekly ? state.drill(p) : onOpen(p))}
            >
              <th scope="row">
                {weekly
                  ? `Sem ${ordinals.get(p.key) ?? p.weekNo} · ${dateLabel(p.from)}`
                  : periodLabel(p, 'session')}
                <small>
                  {mesoNameOf(data, p.blockKey)}
                  {weekly && ' · ver sesiones'}
                </small>
              </th>
              {metrics.map((m) => (
                <Cell key={m.id} p={p} m={m} state={state} />
              ))}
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
 * Evolución: las magnitudes elegidas en la lista, SIEMPRE semana a semana dentro del alcance (macro o meso); al elegir una semana
 * se abren sus sesiones. «Previsto vs real» dibuja lo realizado sólido y lo previsto punteado; nunca se completan entre sí.
 */
export function MetricsView({
  data,
  state,
  linked,
  bands,
  marks,
  ordinals,
  onOpen,
}: {
  data: AnalysisResult;
  state: AnalysisState;
  linked: Linked;
  bands: Band[];
  marks: Annotation[];
  ordinals: Map<string, number>;
  onOpen: (p: PeriodRow) => void;
}) {
  const [showMarks, setShowMarks] = useState(false);
  const metrics = useMemo(
    () => data.metrics.filter((m) => m.id !== 'e1rm' && state.sel.includes(m.id)),
    [data.metrics, state.sel],
  );
  const groups = useMemo(() => groupByAxis(metrics), [metrics]);
  const th = data.blocks?.thresholds;
  const has = (id: string) => metrics.some((m) => m.id === id);
  const noPlan = state.source !== 'real' ? metrics.filter((m) => !m.hasPlan) : [];

  // Los umbrales se dibujan como franja sin texto encima; su explicación va en una nota debajo del gráfico.
  const thresholdsFor = (g: AnalysisMetric[]): { th: Threshold[]; notes: string[] } => {
    const out: Threshold[] = [];
    const notes: string[] = [];
    if (!th) return { th: out, notes };
    if (g.some((m) => m.id === 'rpe_dev')) {
      out.push({ from: th.rpeTolerance, to: 1000, color: 'var(--warn)', label: '' });
      notes.push(`Franja: desvío de RPE sobre la tolerancia (+${number(th.rpeTolerance, 1)}).`);
    }
    if (g.some((m) => m.id === 'compliance_sets')) {
      out.push({ from: 0, to: 100 * th.compliance, color: 'var(--warn)', label: '' });
      notes.push(`Franja: cumplimiento bajo el mínimo configurado (${number(100 * th.compliance, 0)} %).`);
    }
    if (g.some((m) => m.id === 'fatigue_end')) {
      out.push({ from: th.fatigue, to: 10, color: 'var(--warn)', label: '' });
      notes.push(`Franja: fatiga desde ${number(th.fatigue, 0)} (cuenta para R-FREQUENCY).`);
    }
    return { th: out, notes };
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
    return (
      <>
        <Crumbs data={data} state={state} />
        <p className="an-empty">Elegí una o más magnitudes en la lista para ver su evolución.</p>
      </>
    );

  const side = state.source === 'plan' ? 'plan' : 'real';
  const hasData = (g: AnalysisMetric[]) =>
    data.periods.some((p) =>
      g.some(
        (m) =>
          valueOf(p, m.id, side) !== null || (state.source === 'ambos' && valueOf(p, m.id, 'plan') !== null),
      ),
    );
  // semanas con valor parcial por magnitud: se avisa debajo del gráfico para que nadie lo lea como completo
  const partialNote = (m: AnalysisMetric): string | null => {
    const sides: ('planned' | 'actual')[] =
      state.source === 'plan' ? ['planned'] : state.source === 'real' ? ['actual'] : ['actual', 'planned'];
    const parts = sides.flatMap((sd) => {
      const n = data.periods.filter((p) => p.coverage[sd][m.id]).length;
      return n ? [`${sd === 'planned' ? 'previsto' : 'real'}: ${n} de ${data.periods.length}`] : [];
    });
    return parts.length
      ? `${m.label}: valor parcial (solo series con ${m.id === 'tonnage' ? 'kg' : 'RPE'}) en ${parts.join(' · ')} períodos.`
      : null;
  };
  const hiddenNote = (m: AnalysisMetric): string | null => {
    const n = data.periods.filter(
      (p) =>
        (state.source !== 'plan' && lowCover(p, m.id, 'real')) ||
        (state.source !== 'real' && lowCover(p, m.id, 'plan')),
    ).length;
    return n
      ? `${m.label}: en ${n} período${n > 1 ? 's' : ''} menos de la mitad de las series tiene el dato; no se dibuja (queda en la tabla, con su cobertura).`
      : null;
  };
  const weekly = state.scale === 'week';
  const marked = showMarks ? marks : [];

  return (
    <div className="an-evo">
      <Crumbs data={data} state={state} />
      <div className="an-evohead">
        {weekly && (
          <div className="an-seg" role="group" aria-label="Vista">
            <button
              type="button"
              aria-pressed={state.mode === 'periodo'}
              onClick={() => state.setMode('periodo')}
            >
              Semana a semana
            </button>
            <button
              type="button"
              aria-pressed={state.mode === 'bloque'}
              onClick={() => state.setMode('bloque')}
            >
              Resumen por bloque
            </button>
          </div>
        )}
        {state.source === 'ambos' && (weekly ? state.mode === 'periodo' : true) && (
          <span className="an-legend">
            <i className="solid" /> real <i className="dash" /> previsto
          </span>
        )}
        {marks.length > 0 && (
          <label className="an-marks">
            <input type="checkbox" checked={showMarks} onChange={(e) => setShowMarks(e.target.checked)} />
            Marcas de cambios del plan
          </label>
        )}
      </div>
      {bands.length > 0 && state.mode === 'periodo' && (
        <ul className="an-bandkey" aria-label="Mesos">
          {bands.map((b) => (
            <li key={b.label + b.from}>
              <i style={{ background: b.color }} />
              {b.label}
            </li>
          ))}
        </ul>
      )}

      {state.mode === 'periodo' || !weekly ? (
        <>
          {groups.map((g) => {
            const t = thresholdsFor(g);
            return (
              <div className="an-chart" key={g.map((m) => m.id).join()}>
                {hasData(g) ? (
                  <>
                    <OverviewChart
                      title={g.map((m) => m.label).join(' · ')}
                      unit={g[0]?.unit ?? ''}
                      traces={g.flatMap((m) =>
                        tracesFor(
                          data.periods,
                          m,
                          state.source,
                          SERIES_COLORS[metrics.indexOf(m) % SERIES_COLORS.length] as string,
                        ),
                      )}
                      bands={bands.map((b) => ({ ...b, label: '' }))}
                      annotations={marked}
                      thresholds={t.th}
                      area={g.length > 1}
                      zoom={!g.some((m) => ['compliance_sets', 'fatigue_end'].includes(m.id))}
                      domain={
                        g.some((m) => m.id === 'fatigue_end')
                          ? [0, 10]
                          : g.some((m) => m.id === 'compliance_sets')
                            ? [0, 100]
                            : undefined
                      }
                      height={220}
                      width={1040}
                      linkedDate={linked.date}
                      onHoverDate={linked.set}
                    />
                    {t.notes.map((n) => (
                      <p className="an-note" key={n}>
                        {n}
                      </p>
                    ))}
                  </>
                ) : (
                  <p className="an-empty">
                    Sin datos de {g.map((m) => m.label).join(', ')} en este alcance
                    {state.source === 'real' ? '. Probá «Previsto vs real»' : ''}.
                  </p>
                )}
              </div>
            );
          })}
          {metrics
            .flatMap((m) => [partialNote(m), hiddenNote(m)].filter((x): x is string => !!x))
            .map((n) => (
              <p className="an-note partial" key={n}>
                {n}
              </p>
            ))}
          {noPlan.length > 0 && (
            <p className="an-note">
              {noPlan.map((m) => m.label).join(', ')}: no tiene versión prevista, solo se ve lo real.
            </p>
          )}
          <PeriodTable
            data={data}
            periods={data.periods}
            metrics={metrics}
            state={state}
            linked={linked}
            ordinals={ordinals}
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
              : sin resumen por bloque; se ve semana a semana.
            </p>
          )}
        </>
      ) : (
        <p className="an-empty">No hay bloques con datos para comparar en este período.</p>
      )}
    </div>
  );
}

/** Dónde estoy: Macro › Meso › Semana. Cada tramo vuelve a ese alcance. */
function Crumbs({ data, state }: { data: AnalysisResult; state: AnalysisState }) {
  const macro = data.structure.macros.find((m) => m.id === data.structure.selectedMacroId);
  const items: { label: string; go: () => void; current: boolean }[] = [
    {
      label: macro ? macro.name : 'Período de la cabecera',
      go: () => state.setMeso(''),
      current: !state.focusBlock,
    },
  ];
  if (state.focusBlock)
    items.push({
      label: mesoNameOf(data, state.focusBlock),
      go: () => state.setMeso(state.focusBlock),
      current: state.focusWeek === null,
    });
  if (state.focusWeek !== null)
    items.push({ label: `Semana ${state.focusWeek} · sesiones`, go: () => undefined, current: true });
  return (
    <ol className="an-crumbs" aria-label="Alcance">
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
