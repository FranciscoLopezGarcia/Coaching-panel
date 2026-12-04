import { MovementFilter, type Mov } from '../workspace/MovementFilter';
import type { AnalysisResult, Source } from './types';
import type { AnalysisState } from './state';

const SOURCE_LABEL: Record<Source, string> = { real: 'Real', plan: 'Previsto', ambos: 'Previsto vs real' };

function Seg<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Record<T, string>;
  onChange: (v: T) => void;
}) {
  return (
    <div className="an-ctl" role="group" aria-label={label}>
      <span>{label}</span>
      <div className="an-seg">
        {(Object.keys(options) as T[]).map((k) => (
          <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)}>
            {options[k]}
          </button>
        ))}
      </div>
    </div>
  );
}

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** CSV de los períodos tal como los entrega el servidor (plan y real en columnas separadas). */
function periodsCsv(d: AnalysisResult): string {
  const ids = d.metrics.map((m) => m.id);
  const head = [
    'periodo',
    'bloque',
    'semana',
    'desde',
    'hasta',
    ...ids.map((i) => `real_${i}`),
    ...ids.map((i) => `previsto_${i}`),
  ];
  const cell = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v));
  const lines = d.periods.map((p) =>
    [
      p.key,
      p.blockKey,
      p.weekNo,
      p.from,
      p.to,
      ...ids.map((i) => cell(p.actual?.[i])),
      ...ids.map((i) => cell(p.planned?.[i])),
    ].join(','),
  );
  return [head.join(','), ...lines].join('\n');
}

export function ControlBar({
  data,
  asOf,
  mov,
  onMov,
  state,
}: {
  data: AnalysisResult | null;
  asOf: string;
  mov: Mov;
  onMov: (m: Mov) => void;
  state: AnalysisState;
}) {
  return (
    <div className="an-bar" role="region" aria-label="Controles de análisis">
      <MovementFilter value={mov} onChange={onMov} />
      <Seg label="Datos" value={state.source} options={SOURCE_LABEL} onChange={state.setSource} />
      {data && data.structure.macros.length > 0 && <ScopeSelects data={data} state={state} />}
      {data?.blocks && (
        <label className="an-ctl">
          <span>Bloque actual</span>
          <select value={state.block} onChange={(e) => state.setBlock(e.target.value)}>
            <option value="">Automático</option>
            {data.blocks.availableBlocks.map((b) => (
              <option key={b.blockKey} value={b.blockKey}>
                {b.blockKey}
              </option>
            ))}
          </select>
        </label>
      )}
      {data && (
        <div className="an-ctl an-export">
          <span>Exportar</span>
          <div className="an-seg">
            <button
              type="button"
              onClick={() => download(`analisis-${asOf}.csv`, periodsCsv(data), 'text/csv')}
            >
              CSV
            </button>
            <button
              type="button"
              onClick={() =>
                download(`analisis-${asOf}.json`, JSON.stringify(data, null, 2), 'application/json')
              }
            >
              JSON
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Alcance del análisis: un macro (por defecto el vigente) y, opcionalmente, uno de sus mesos. La evolución es siempre semana a semana. */
function ScopeSelects({ data, state }: { data: AnalysisResult; state: AnalysisState }) {
  const { macros, looseMesos, selectedMacroId } = data.structure;
  const current = macros.find((m) => m.id === selectedMacroId);
  const mesos = current ? current.mesos : looseMesos;
  return (
    <>
      <label className="an-ctl">
        <span title="Con un macro elegido se usan sus fechas, no las de la cabecera">Macro</span>
        <select value={state.macro} onChange={(e) => state.setMacro(e.target.value)}>
          <option value="">Automático (vigente al corte)</option>
          {macros.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
          <option value="periodo">Período de la cabecera</option>
        </select>
      </label>
      {mesos.length > 0 && (
        <label className="an-ctl">
          <span>Meso</span>
          <select value={state.focusBlock} onChange={(e) => state.setMeso(e.target.value)}>
            <option value="">Todo el macro</option>
            {mesos.map((m) => (
              <option key={m.blockKey} value={m.blockKey}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  );
}
