import { useEffect, useState } from 'react';
import { readSearch, updateSearch } from '../workspace/ui';
import type { Mode, Scale, Source } from './types';

/**
 * Estado de la pantalla en la URL (se comparte y se conserva al recargar): fuente (real / previsto / ambos), escala, pestaña,
 * magnitudes que se ven en el gráfico y vista (por período / por bloque).
 */
export type Tab = 'evolucion' | 'fuerza' | 'distribucion' | 'bloques';
export const TABS: Tab[] = ['evolucion', 'fuerza', 'distribucion', 'bloques'];
const DEFAULT_SEL = ['nl'];

export interface AnalysisState {
  source: Source;
  scale: Scale;
  tab: Tab;
  /** Magnitudes visibles en la pestaña Evolución. */
  sel: string[];
  block: string;
  mode: Mode;
  /** Macro elegido (vacío = período de análisis de la cabecera). */
  macro: string;
  /** Desglose: meso y semana en los que se entró al bajar de nivel. */
  focusBlock: string;
  focusWeek: number | null;
  setMacro: (id: string) => void;
  /** Baja un nivel desde un período (macro → meso → semana → sesión). */
  drill: (p: { blockKey: string; weekNo: number }) => void;
  /** Sube o cambia de nivel descartando el desglose que ya no corresponde. */
  goLevel: (s: Scale, focus?: { block?: string; week?: number }) => void;
  setSource: (s: Source) => void;
  setScale: (s: Scale) => void;
  setTab: (t: Tab) => void;
  setBlock: (b: string) => void;
  setMode: (m: Mode) => void;
  toggle: (ids: string[], on?: boolean) => void;
  clear: () => void;
}

const SOURCES: Source[] = ['real', 'plan', 'ambos'];
const SCALES: Scale[] = ['macro', 'meso', 'week', 'session'];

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
    scale: SCALES.includes(q.get('scale') as Scale) ? (q.get('scale') as Scale) : 'week',
    tab: tab && TABS.includes(tab) ? tab : 'evolucion',
    sel,
    block: q.get('ablock') ?? '',
    macro: q.get('amacro') ?? '',
    focusBlock: q.get('fb') ?? '',
    focusWeek: q.get('fw') ? Number(q.get('fw')) : null,
    setMacro: (id) => set({ amacro: id || null, fb: null, fw: null }),
    goLevel: (sc, f) =>
      set({
        scale: sc === 'week' ? null : sc,
        fb: f?.block ?? null,
        fw: f?.week !== undefined ? String(f.week) : null,
      }),
    drill: (p) => {
      const cur = q.get('scale') ?? 'week';
      if (cur === 'macro') set({ scale: 'meso', fb: null, fw: null });
      else if (cur === 'meso') set({ scale: null, fb: p.blockKey, fw: null });
      else if (cur === 'week') set({ scale: 'session', fb: p.blockKey, fw: String(p.weekNo) });
    },
    mode: q.get('vista') === 'bloque' ? 'bloque' : 'periodo',
    setSource: (s) => set({ src: s === 'real' ? null : s }),
    setScale: (s) => set({ scale: s === 'week' ? null : s, fb: null, fw: null }),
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
