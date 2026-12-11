import { useMemo, useState } from 'react';
import { useLoad } from '../hooks';
import { get, query } from '../workspace/api';
import { type Mov, useMov } from '../workspace/MovementFilter';
import { usePlanMarks } from '../workspace/planMarks';
import { BlocksCard } from './BlocksCard';
import { ControlBar } from './ControlBar';
import { DistributionCard } from './DistributionCard';
import { IntentPanel } from './IntentPanel';
import { MetricPicker, MetricsView } from './MetricsView';
import { PeriodDrawer } from './PeriodDrawer';
import { StrengthCard } from './StrengthCard';
import { TrendsCard } from './TrendsCard';
import { TABS, useAnalysisState, type Tab } from './state';
import type { AnalysisResult, Lift, Linked, PeriodRow } from './types';
import './analysis.css';
import './charts.css';

const BLOCK_COLORS = ['var(--c-gray)', 'var(--c-steel)', 'var(--c-bone)', 'var(--c-steel-dk)'];

/**
 * Analizar: una sola llamada y cinco pestañas (Evolución, Fuerza, Tendencias, Distribución, Bloques). En Evolución hay UNA lista de
 * magnitudes: lo que se tilda se grafica y se tabula junto, real, previsto o ambos. El navegador solo presenta lo que entrega el servidor.
 */
export function AnalysisPage({
  id,
  cutoff,
  from,
  to,
}: {
  id: string;
  cutoff: string;
  from: string;
  to: string;
}) {
  const [mov, setMov] = useMov();
  const state = useAnalysisState();
  const marks = usePlanMarks();
  const [date, setDate] = useState<string | null>(null);
  const [open, setOpen] = useState<PeriodRow | null>(null);
  const linked: Linked = { date, set: setDate };

  const data = useLoad(
    () =>
      get<AnalysisResult>(
        id,
        'analysis' +
          query({
            asOf: cutoff,
            from,
            to,
            lift: mov,
            granularity: state.scale,
            macro: state.macro === 'periodo' ? undefined : state.macro || 'auto',
            block: state.block || undefined,
            source: state.source === 'plan' ? 'planned' : 'actual',
          }),
      ),
    [id, cutoff, from, to, mov, state.scale, state.macro, state.block, state.source],
  );
  // El desglose (meso / semana en los que se entró) se filtra acá: es presentación, los valores ya vienen del servidor.
  const d = useMemo(() => {
    const raw = data.data;
    if (!raw) return null;
    const periods = raw.periods.filter(
      (p) =>
        (!state.focusBlock || p.blockKey === state.focusBlock) &&
        (state.focusWeek === null || p.weekNo === state.focusWeek),
    );
    return { ...raw, periods };
  }, [data.data, state.scale, state.focusBlock, state.focusWeek]);
  // Número de semana dentro del macro (1..N), aunque se esté mirando un solo meso.
  const ordinals = useMemo(() => {
    const m = new Map<string, number>();
    if (state.scale === 'week') (data.data?.periods ?? []).forEach((x, i) => m.set(x.key, i + 1));
    return m;
  }, [data.data, state.scale]);
  const bands = useMemo(
    () =>
      (d?.blocks?.window.blocks ?? []).map((b, i) => ({
        from: b.start,
        to: b.end,
        color: BLOCK_COLORS[i % 4] as string,
        label:
          [...(d?.structure.macros.flatMap((m) => m.mesos) ?? []), ...(d?.structure.looseMesos ?? [])].find(
            (m) => m.blockKey === b.blockKey,
          )?.name ?? b.blockKey,
      })),
    [d],
  );
  const lift: 'ALL' | Lift = mov as Mov;

  const TAB_LABEL: Record<Tab, string> = {
    evolucion: 'Evolución',
    fuerza: 'Fuerza',
    tendencias: 'Tendencias',
    distribucion: 'Distribución',
    bloques: 'Bloques y respuesta',
  };

  return (
    <section className="an-page" aria-label="Análisis">
      <ControlBar data={d} asOf={cutoff} mov={mov} onMov={setMov} state={state} />
      <div className="an-tabs" role="tablist" aria-label="Secciones del análisis">
        {TABS.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={state.tab === t}
            onClick={() => state.setTab(t)}
          >
            {TAB_LABEL[t]}
          </button>
        ))}
      </div>
      {data.error && <p className="an-empty">No se pudo cargar el análisis: {data.error}</p>}
      {!d && !data.error && <p className="an-empty">Cargando análisis…</p>}
      {d && state.tab === 'evolucion' && (
        <div className="an-layout">
          <MetricPicker metrics={d.metrics} state={state} />
          <div className="an-main">
            <section className="an-card">
              <IntentPanel data={d} state={state} />
              <MetricsView
                data={d}
                state={state}
                linked={linked}
                bands={bands}
                marks={marks}
                ordinals={ordinals}
                onOpen={setOpen}
              />
            </section>
          </div>
        </div>
      )}
      {d && state.tab === 'fuerza' && (
        <StrengthCard data={d} mov={lift} marks={marks} asOf={cutoff} from={from} to={to} />
      )}
      {d && state.tab === 'tendencias' && <TrendsCard id={id} asOf={cutoff} mov={lift} state={state} />}
      {d && state.tab === 'distribucion' && <DistributionCard data={d} source={state.source} />}
      {d && state.tab === 'bloques' && <BlocksCard data={d} mov={lift} />}
      {d && open && (
        <PeriodDrawer period={open} metrics={d.metrics} scale={state.scale} onClose={() => setOpen(null)} />
      )}
    </section>
  );
}
