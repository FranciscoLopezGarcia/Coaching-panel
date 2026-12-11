import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/**
 * Cartel de un gráfico. Se mide a sí mismo y se acomoda DENTRO del recuadro que lo contiene (el ancestro posicionado):
 * si no entra a la derecha del cursor pasa a la izquierda, y nunca se sale por ningún borde.
 * `x` e `y` son la posición del cursor relativa a ese recuadro; sin `y` el cartel conserva su altura fija de la hoja de estilos.
 */
export function ChartTip({ x, y, children }: { x: number; y?: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top?: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const host = el?.offsetParent as HTMLElement | null;
    if (!el || !host) return;
    const gap = 14;
    const edge = 4;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    let left = x + gap;
    if (left + w > host.clientWidth - edge) left = x - gap - w;
    left = Math.max(edge, Math.min(left, host.clientWidth - w - edge));
    const top = y === undefined ? undefined : Math.max(edge, Math.min(y + 12, host.clientHeight - h - edge));
    setPos((p) => (p && p.left === left && p.top === top ? p : { left, top }));
  }, [x, y, children]);
  return (
    <div
      ref={ref}
      className="chart-tip"
      role="status"
      style={{ left: pos?.left ?? 0, top: pos?.top, visibility: pos ? 'visible' : 'hidden' }}
    >
      {children}
    </div>
  );
}
