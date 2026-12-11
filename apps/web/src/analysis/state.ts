import { useEffect, useState } from 'react';
import { readSearch, updateSearch } from '../workspace/ui';
import type { Mode, Scale, Source } from './types';

/**
 * Estado de la pantalla en la URL (se comparte y se conserva al recargar): fuente (real / previsto / ambos), escala, pestaña,
 * magnitudes que se ven en el gráfico y vista (por período / por bloque).
 */
export type Tab = 'evolucion' | 'fuerza' | 'tendencias' | 'distribucion' | 'bloques';
export const TABS: Tab[] = ['evolucion', 'fuerza', 'tendencias', 'distribucion', 'bloques'];
const DEFAULT_SEL = ['nl'];

export interface AnalysisState {
  source: Source;
  /** Nivel de los períodos que se dibujan: 'week' (por defecto) o 'session' (al elegir una semana). */
  scale: Scale;
  tab: Tab;
  /** Magnitudes visibles en la pestaña Evolución. */
  sel: string[];
  block: string;
  mode: Mode;
  /** Macro elegido: '' = automático (vigente al corte), 'periodo' = el período de la cabecera, o el id del macro. */
  macro: string;
  /** Alcance: meso y semana elegidos. Sin meso = todo el macro; con semana = las sesiones de esa semana. */
  focusBlock: string;
  focusWeek: number | null;
  /** Tendencias: alcance elegido (movimiento o variante), magnitud y semanas hacia atrás. */
  tScope: string;
  tMetric: string;
  tWeeks: number;
  setTrend: (v: { scope?: string; metric?: string; weeks?: number }) => void;
  setMacro: (id: string) => void;
  setMeso: (blockKey: string) => void;
  setWeek: (week: number | null) => void;
  /** Baja un nivel desde una semana: entra a sus sesiones. */
  drill: (p: { blockKey: string; weekNo: number }) => void;
  setSource: (s: Source) => void;
  setTab: (t: Tab) => void;
  setBlock: (b: string) => void;
  setMode: (m: Mode) => void;
  toggle: (ids: string[], on?: boolean) => void;
  clear: () => void;
}

const SOURCES: Source[] = ['real', 'plan', 'ambos'];

export function useAnalysisState(): AnalysisState {
  const [, force] = useState(0);
  useEffect(() => {
    const on = () => force((n) => n + 1);
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const q = readSearch();
  const src = q.get('src') as Source | null;
  const tab = q.get('sec') as Tab | null;
  // «-» = el usuario vació la selección a propósito; sin parámetro = selección inicial.
  const rawSel = q.get('sel');
  const sel = rawSel === null ? DEFAULT_SEL : rawSel.split(',').filter((x) => x && x !== '-');
  const set = (v: Record<string, string | null>) => updateSearch(v, true);
  return {
    source: src && SOURCES.includes(src) ? src : 'real',
    // la evolución es siempre semana a semana; solo al elegir una semana se abren sus sesiones
    scale: q.get('fw') ? 'session' : 'week',
    tab: tab && TABS.includes(tab) ? tab : 'evolucion',
    sel,
    block: q.get('ablock') ?? '',
    macro: q.get('amacro') ?? '',
    focusBlock: q.get('fb') ?? '',
    focusWeek: q.get('fw') ? Number(q.get('fw')) : null,
    tScope: q.get('ts') ?? '',
    tMetric: q.get('tm') ?? 'e1rm',
    tWeeks: Number(q.get('tw')) || 16,
    setTrend: (v) =>
      set({
        ...(v.scope !== undefined ? { ts: v.scope || null } : {}),
        ...(v.metric !== undefined ? { tm: v.metric === 'e1rm' ? null : v.metric } : {}),
        ...(v.weeks !== undefined ? { tw: v.weeks === 16 ? null : String(v.weeks) } : {}),
      }),
    setMacro: (id) => set({ amacro: id || null, fb: null, fw: null }),
    setMeso: (b) => set({ fb: b || null, fw: null }),
    setWeek: (w) => set({ fw: w === null ? null : String(w) }),
    drill: (p) => set({ fb: p.blockKey, fw: String(p.weekNo) }),
    mode: q.get('vista') === 'bloque' ? 'bloque' : 'periodo',
    setSource: (s) => set({ src: s === 'real' ? null : s }),
    setTab: (t) => set({ sec: t === 'evolucion' ? null : t }),
    setBlock: (b) => set({ ablock: b || null }),
    setMode: (m) => set({ vista: m === 'periodo' ? null : m }),
    toggle: (ids, on) => {
      const cur = new Set(sel);
      const all = ids.every((i) => cur.has(i));
      const turnOn = on ?? !all;
      for (const i of ids) {
        if (turnOn) cur.add(i);
        else cur.delete(i);
      }
      set({ sel: cur.size ? [...cur].join(',') : '-' });
    },
    clear: () => set({ sel: '-' }),
  };
}
