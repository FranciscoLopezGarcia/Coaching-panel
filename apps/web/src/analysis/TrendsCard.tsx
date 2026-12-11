import { useMemo } from 'react';
import type {
  TrendPoint,
  TrendScope,
  TrendSeries,
  TrendState,
  TrendStats,
  TrendsResult,
} from '@coaching/contracts';
import { useLoad } from '../hooks';
import { get, query } from '../workspace/api';
import { OverviewChart, type Trace } from '../workspace/OverviewChart';
import { dateLabel, number } from '../workspace/ui';
import type { AnalysisState } from './state';
import type { Lift } from './types';
import './trends.css';

const WEEK_CHOICES = [8, 12, 16, 26, 52];
const LIFT_NAME: Record<Lift, string> = { SQ: 'Sentadilla', BP: 'Banca', DL: 'Peso muerto' };

/** Estados descriptivos: ningún color significa «mejor» o «peor». */
const STATE: Record<TrendState, { glyph: string; text: string }> = {
  sube: { glyph: '↑', text: 'Sube' },
  baja: { glyph: '↓', text: 'Baja' },
  estable: { glyph: '=', text: 'Estable' },
  sin_senal: { glyph: '~', text: 'Sin señal clara' },
  datos_insuficientes: { glyph: '·', text: 'Datos insuficientes' },
  umbral_no_configurado: { glyph: '!', text: 'Falta el cambio mínimo' },
};

export function StateTag({ state }: { state: TrendState | undefined }) {
  if (!state) return <span className="tr-state tr-none">—</span>;
  const s = STATE[state];
  return (
    <span className={`tr-state tr-${state}`}>
      <b aria-hidden="true">{s.glyph}</b> {s.text}
    </span>
  );
}

const signed = (v: number | null | undefined, d = 1) =>
  v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${number(v, d)}`;
const pointsOf = (pts: TrendPoint[] | null) =>
  (pts ?? []).map((p) => ({ date: p.weekStart, value: p.value }));

/** Pendiente reciente sin intervalo (para la tabla resumen). */
function slopeShort(t: TrendStats | null | undefined, unit: string, d: number): string {
  const f = t?.recent ?? t?.whole;
  return f ? `${signed(f.slopePerWeek, d)} ${unit}/sem` : '—';
}

/** Texto de la pendiente reciente con su intervalo. */
function slopeText(t: TrendStats | null | undefined, unit: string, d: number): string {
  const f = t?.recent ?? t?.whole;
  if (!f) return '—';
  const ci =
    f.slopeLow !== null && f.slopeHigh !== null
      ? ` (intervalo ${signed(f.slopeLow, d)} a ${signed(f.slopeHigh, d)})`
      : '';
  return `${signed(f.slopePerWeek, d)} ${unit}/sem${ci}`;
}

/**
 * Tendencias: hacia dónde va cada magnitud semana a semana, lo previsto contra lo hecho, por movimiento y por variante.
 * Es descriptivo: pendiente con su incertidumbre, mejor valor y semanas sin nuevo máximo. No pronostica ni dice si algo es «bueno» o «malo».
 */
export function TrendsCard({
  id,
  asOf,
  mov,
  state,
}: {
  id: string;
  asOf: string;
  mov: 'ALL' | Lift;
  state: AnalysisState;
}) {
  const data = useLoad(
    () => get<TrendsResult>(id, 'trends' + query({ asOf, lift: mov, weeks: String(state.tWeeks) })),
    [id, asOf, mov, state.tWeeks],
  );
  const t = data.data;
  const scope: TrendScope | undefined = useMemo(
    () =>
      t?.scopes.find((s) => s.id === state.tScope) ??
      t?.scopes.find((s) => s.kind === 'lift') ??
      t?.scopes[0],
    [t, state.tScope],
  );
  const series: TrendSeries | undefined =
    scope?.series.find((s) => s.metricId === state.tMetric) ?? scope?.series[0];

  const traces: Trace[] = series
    ? [
        ...(series.actual
          ? [{ label: 'Real', color: 'var(--c-steel)', points: pointsOf(series.actual) }]
          : []),
        ...(series.planned
          ? [
              {
                label: series.metricId === 'rpe_mean' ? 'RPE objetivo' : 'Previsto',
                color: 'var(--c-gray)',
                dashed: true,
                legend: 'plan',
                points: pointsOf(series.planned),
              },
            ]
          : []),
      ]
    : [];

  return (
    <section className="an-card tr-card" id="tendencias" aria-labelledby="h-tendencias">
      <header className="an-cardhead">
        <div>
          <h3 id="h-tendencias">Tendencias</h3>
          <p>
            Hacia dónde va cada magnitud semana a semana, lo previsto contra lo hecho. Describe lo que pasó en
            la ventana con su incertidumbre; no pronostica.
          </p>
        </div>
        <label className="tr-weeks">
          <span>Ventana</span>
          <select value={state.tWeeks} onChange={(e) => state.setTrend({ weeks: Number(e.target.value) })}>
            {WEEK_CHOICES.map((w) => (
              <option key={w} value={w}>
                {w} semanas
              </option>
            ))}
          </select>
        </label>
      </header>
      {data.error && <p className="an-empty">No se pudieron cargar las tendencias: {data.error}</p>}
      {!t && !data.error && <p className="an-empty">Calculando tendencias…</p>}
      {t && !t.scopes.length && (
        <p className="an-empty">No hay series previstas ni hechas en la ventana para este filtro.</p>
      )}
      {t && !!t.scopes.length && scope && series && (
        <>
          <div className="an-tablewrap">
            <table className="an-table tr-summary" aria-label="Resumen por movimiento y variante">
              <thead>
                <tr>
                  <th>Alcance</th>
                  <th>e1RM</th>
                  <th>Pendiente</th>
                  <th>Volumen real</th>
                  <th>Hecho / plan</th>
                  <th>RPE medio</th>
                </tr>
              </thead>
              <tbody>
                {t.scopes.map((s) => {
                  const e = s.series.find((x) => x.metricId === 'e1rm');
                  const nl = s.series.find((x) => x.metricId === 'nl');
                  const rpe = s.series.find((x) => x.metricId === 'rpe_mean');
                  return (
                    <tr
                      key={s.id}
                      className={`${s.kind === 'variant' ? 'tr-variant' : 'tr-lift'} ${s.id === scope.id ? 'tr-on' : ''}`}
                    >
                      <th scope="row">
                        <button
                          type="button"
                          aria-pressed={s.id === scope.id}
                          onClick={() => state.setTrend({ scope: s.id })}
                        >
                          {s.label}
                        </button>
                        {s.primaryIn.length > 0 && <small>Primaria en {s.primaryIn.join(', ')}</small>}
                      </th>
                      <td>
                        {e ? (
                          <StateTag state={e.actualTrend?.state} />
                        ) : (
                          <span className="tr-na">por variante</span>
                        )}
                      </td>
                      <td className="num">{e ? slopeShort(e.actualTrend, 'kg', 1) : '—'}</td>
                      <td>
                        <StateTag state={nl?.actualTrend?.state} />
                      </td>
                      <td className="num">
                        {nl?.vsPlan?.ratio != null
                          ? `${number(100 * nl.vsPlan.ratio, 0)} % (${nl.vsPlan.weeks} sem.)`
                          : '—'}
                      </td>
                      <td>
                        <StateTag state={rpe?.actualTrend?.state} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="an-note">
            El e1RM se calcula por variante y no se agrega a nivel movimiento: no se transfiere entre
            variantes. En «{LIFT_NAME[scope.lift]} (todas las variantes)» se ven volumen, intensidad y RPE del
            movimiento completo.
          </p>

          <div className="tr-detail">
            <h4 className="an-sub">{scope.label}</h4>
            <div className="tr-metrics" role="group" aria-label="Magnitud">
              {scope.series.map((s) => (
                <button
                  key={s.metricId}
                  type="button"
                  aria-pressed={s.metricId === series.metricId}
                  onClick={() => state.setTrend({ metric: s.metricId })}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <OverviewChart
              title={`${series.label} · ${scope.label}`}
              unit={series.unit}
              traces={traces}
              zoom={series.metricId !== 'sets'}
              area={false}
            />
            <TrendFacts scope={scope} series={series} thresholds={t.thresholds[scope.lift]} />
          </div>
          <details className="tr-how">
            <summary>Cómo se calcula</summary>
            <ul>
              <li>
                Cada punto es una semana de calendario (lunes a domingo). El e1RM es el máximo de la semana
                con la curva RPE y el RPE real; las demás magnitudes se calculan igual que en Evolución.
              </li>
              <li>
                Pendiente: recta de mínimos cuadrados sobre las últimas 4 semanas con dato (o toda la ventana
                si no alcanzan), con un intervalo de ~95 % (t de Student). Si el intervalo incluye 0, la
                variación no se distingue del ruido.
              </li>
              <li>
                e1RM: se clasifica «sube / baja / estable» comparando la variación ajustada con el cambio
                mínimo relevante del atleta (si hay kg y % se exigen ambos). Sin ese dato solo se muestran los
                números. Las otras magnitudes no tienen umbral: se dice «sube» o «baja» solo si el intervalo
                no incluye 0.
              </li>
              <li>
                Las semanas sin dato quedan como hueco: no se completan ni cuentan como cero. La semana en
                curso no entra en las magnitudes acumulables. Lo previsto y lo hecho nunca se completan entre
                sí; el RPE previsto es el objetivo y no reemplaza al real.
              </li>
              <li>
                «Sin nuevo máximo» describe cuántas semanas pasaron desde el mejor e1RM de la ventana. No es
                una predicción de meseta o caída.
              </li>
            </ul>
          </details>
        </>
      )}
    </section>
  );
}

function TrendFacts({
  scope,
  series,
  thresholds,
}: {
  scope: TrendScope;
  series: TrendSeries;
  thresholds: { kg: number | null; pct: number | null };
}) {
  const a = series.actualTrend;
  const p = series.plannedTrend;
  const d = series.decimals;
  const u = series.unit;
  const isE1rm = series.metricId === 'e1rm';
  const thr =
    thresholds.kg === null && thresholds.pct === null
      ? 'no configurado'
      : [
          thresholds.kg !== null ? `${number(thresholds.kg, 1)} kg` : null,
          thresholds.pct !== null ? `${number(thresholds.pct, 1)} %` : null,
        ]
          .filter(Boolean)
          .join(' y ');
  return (
    <dl className="tr-facts">
      <div className="tr-fact tr-main">
        <dt>Real</dt>
        <dd>
          <StateTag state={a?.state} />
          <small>{a?.reason}</small>
        </dd>
      </div>
      {p && (
        <div className="tr-fact">
          <dt>Previsto</dt>
          <dd>
            <StateTag state={p.state} />
            <small>
              {series.metricId === 'rpe_mean' ? 'RPE objetivo del plan. ' : ''}
              {p.state === 'datos_insuficientes' ? p.reason : slopeText(p, u, d)}
            </small>
          </dd>
        </div>
      )}
      <div className="tr-fact">
        <dt>Pendiente reciente</dt>
        <dd>
          {slopeText(a, u, d)}
          <small>
            Últimas {a?.recentWeeks ?? 4} semanas con dato
            {a?.recent
              ? ` (${a.recent.n} puntos${a.recent.r2 !== null ? `, R² ${number(a.recent.r2, 2)}` : ''})`
              : ''}
          </small>
        </dd>
      </div>
      <div className="tr-fact">
        <dt>Toda la ventana</dt>
        <dd>
          {slopeText(a ? { ...a, recent: null } : null, u, d)}
          <small>{a?.whole ? `${a.whole.n} semanas con dato` : 'Pocos datos'}</small>
        </dd>
      </div>
      <div className="tr-fact">
        <dt>Últimas 4 semanas vs 4 previas</dt>
        <dd>
          {a?.recentMean != null && a.priorMean != null
            ? `${number(a.priorMean, d)} → ${number(a.recentMean, d)} ${u} (${signed(a.meanChange, d)}${a.meanChangePct !== null ? `, ${signed(a.meanChangePct, 1)} %` : ''})`
            : '—'}
          <small>Media de las semanas con dato</small>
        </dd>
      </div>
      <div className="tr-fact">
        <dt>Mejor de la ventana</dt>
        <dd>
          {a?.best ? `${number(a.best.value, d)} ${u} · ${dateLabel(a.best.date)}` : '—'}
          <small>
            {a?.weeksSinceBest != null ? `Hace ${a.weeksSinceBest} semanas. ` : ''}
            {a?.belowBest != null && a.belowBest < 0
              ? `El último está ${number(Math.abs(a.belowBest), d)} ${u} por debajo.`
              : a?.best
                ? 'El último es el mejor.'
                : ''}
          </small>
        </dd>
      </div>
      {isE1rm && a?.noNewBest && (
        <div className="tr-fact tr-note">
          <dt>Sin nuevo máximo</dt>
          <dd>
            Hace {a.weeksSinceBest} semanas sin superar el mejor e1RM y la variación reciente no supera el
            cambio mínimo.
            <small>Es una descripción de lo ocurrido, no un pronóstico.</small>
          </dd>
        </div>
      )}
      {series.vsPlan && (
        <div className="tr-fact">
          <dt>Hecho contra previsto</dt>
          <dd>
            {number(series.vsPlan.real, d)} de {number(series.vsPlan.planned, d)} {u}
            {series.vsPlan.ratio !== null ? ` (${number(100 * series.vsPlan.ratio, 0)} %)` : ''}
            <small>Últimas {series.vsPlan.weeks} semanas cerradas con registro y plan</small>
          </dd>
        </div>
      )}
      {isE1rm && (
        <div className="tr-fact">
          <dt>Cambio mínimo relevante ({LIFT_NAME[scope.lift]})</dt>
          <dd>{thr}</dd>
        </div>
      )}
    </dl>
  );
}
