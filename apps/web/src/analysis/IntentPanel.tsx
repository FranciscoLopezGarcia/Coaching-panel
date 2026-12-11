import type { AnalysisState } from './state';
import type { AnalysisResult } from './types';
import { dateLabel } from '../workspace/ui';

/**
 * Qué se busca: nombre y objetivo del macro y de cada meso, tal como los escribió el coach. El sistema no redacta ni infiere
 * objetivos: lo que no esté declarado se muestra como «sin objetivo declarado».
 */
export function IntentPanel({ data, state }: { data: AnalysisResult; state: AnalysisState }) {
  const { macros, looseMesos } = data.structure;
  const shownKeys = new Set(data.periods.map((p) => p.blockKey));
  const macro =
    macros.find((m) => m.id === data.structure.selectedMacroId) ??
    macros.find((m) => m.mesos.some((x) => shownKeys.has(x.blockKey)));
  const mesos = (macro?.mesos ?? looseMesos).filter(
    (m) =>
      (state.focusBlock ? m.blockKey === state.focusBlock : true) &&
      (macro ? true : shownKeys.has(m.blockKey)),
  );
  if (!macro && !mesos.length) return null;
  // En pantallas angostas empieza cerrado para que el gráfico quede a la vista.
  const narrow = typeof window !== 'undefined' && window.matchMedia('(max-width: 800px)').matches;
  const when = (a: string | null, b: string | null) =>
    a && b ? `${dateLabel(a)} a ${dateLabel(b)}` : 'sin fechas';
  return (
    <details className="an-intent" aria-label="Qué se busca" open={!narrow}>
      <summary>Qué se busca</summary>
      {macro && (
        <p className="an-intent-macro">
          <b>{macro.name}</b>
          <span>{when(macro.startDate, macro.endDate)}</span>
          <em>{macro.objective ?? 'Sin objetivo declarado'}</em>
        </p>
      )}
      {mesos.length > 0 && (
        <ul>
          {mesos.map((m) => (
            <li key={m.blockKey} className={shownKeys.has(m.blockKey) ? '' : 'muted'}>
              <b>{m.name}</b>
              <span>{when(m.startDate, m.endDate)}</span>
              <em>{m.objective ?? 'Sin objetivo declarado'}</em>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
