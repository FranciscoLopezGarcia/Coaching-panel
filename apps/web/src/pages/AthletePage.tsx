import { laboratory } from '../laboratory/environment';
import type { PerformanceData } from '@coaching/contracts';
import { get, query } from '../workspace/api';
import { pendingEvaluation } from '../laboratory/freshness';
import { useEffect, useState } from 'react';
import type { DecisionRow, Lift } from '@coaching/contracts';
import { api } from '../api/client';
import { useLoad, watchAthlete } from '../hooks';
import { PlanMarksProvider } from '../workspace/planMarks';
import { Async } from '../components/Async';
import { StatusBadge } from '../components/StatusBadge';
import { LIFT_NAMES } from '../labels';
import { workspaceApi as w } from '../workspace/api';
import { Programming } from '../workspace/Programming';
import { AnalysisPage } from '../analysis/AnalysisPage';
import { Registration } from '../workspace/Registration';
import { EvidenceDialog } from '../workspace/EvidenceDialog';
import { Settings } from '../workspace/Settings';
import { DeleteAthleteDialog, EditAthleteDialog } from '../workspace/AthleteAdmin';
import './athlete/athlete-header.css';
import { RecoveryTab } from './athlete/RecoveryTab';
import { BlockClosingPanel } from '../workspace/BlockClosingPanel';
import { AgendaCard } from '../workspace/AgendaCard';
import { CompetitionsPanel } from '../workspace/CompetitionsPanel';
import { ProfilePanel } from '../workspace/ProfilePanel';
import { SessionsTab } from './athlete/SessionsTab';
import { Empty, Message, readSearch, updateSearch, today, shift, number, dateLabel } from '../workspace/ui';
/** Una sola barra de secciones del atleta. */
const tabs = [
  ['resumen', 'Resumen'],
  ['plan', 'Programar'],
  ['analisis', 'Analizar'],
  ['perfil', 'Perfil'],
  ['competencias', 'Competencias'],
  ['config', 'Configuración'],
] as const;
const DAY = 86_400_000;
const addDays = (iso: string, n: number) => new Date(Date.parse(iso) + n * DAY).toISOString().slice(0, 10);

/** Atajos del período: bloques del macro (por fecha) o ventana reciente. Se pueden mezclar bloques cercanos para ver una transición. */
function periodPresets(
  mesos: { name: string; startDate: string | null; endDate: string | null }[],
  cutoff: string,
): { id: string; label: string; from: string; to: string }[] {
  const dated = mesos
    .filter((m): m is { name: string; startDate: string; endDate: string } => !!m.startDate && !!m.endDate)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  const started = dated.filter((m) => m.startDate <= cutoff);
  const out: { id: string; label: string; from: string; to: string }[] = [];
  const last = started.at(-1);
  if (last)
    out.push({ id: 'b1', label: `Bloque actual · ${last.name}`, from: last.startDate, to: last.endDate });
  const two = started.slice(-2);
  if (two.length === 2)
    out.push({
      id: 'b2',
      label: `Últimos 2 bloques · ${two[0]!.name} + ${two[1]!.name}`,
      from: two[0]!.startDate,
      to: two[1]!.endDate,
    });
  const three = started.slice(-3);
  if (three.length === 3)
    out.push({ id: 'b3', label: 'Últimos 3 bloques', from: three[0]!.startDate, to: three[2]!.endDate });
  if (dated.length > 1)
    out.push({
      id: 'all',
      label: 'Macro completo',
      from: dated[0]!.startDate,
      to: dated.at(-1)!.endDate,
    });
  out.push({ id: '8w', label: 'Últimas 8 semanas', from: addDays(cutoff, -55), to: cutoff });
  return out;
}
export function AthletePage({ id }: { id: string }) {
  const [dialog, setDialog] = useState<'' | 'edit' | 'delete'>('');
  const [search, setSearch] = useState(readSearch);
  useEffect(() => {
    const on = () => setSearch(readSearch());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const tab = search.get('tab') ?? 'resumen';
  const macro = search.get('macro') ?? '';
  const block = search.get('block') ?? '';
  const week = Number(search.get('week') ?? 0);
  const session = search.get('session') ?? '';
  const evaluates = tab === 'resumen' || tab === 'analisis';
  const data = useLoad(() => api.athlete(id), [id]);
  const cutoff = search.get('cutoff') ?? (laboratory ? data.data?.evaluation?.cutoff : undefined) ?? today();
  const from = search.get('from') ?? shift(cutoff, -55);
  const to = search.get('to') ?? cutoff;

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => watchAthlete(id), [id]);
  const [pending, setPending] = useState(() => pendingEvaluation(id));
  const [resultVersion, setResultVersion] = useState(0);
  useEffect(() => {
    const changed = () => setPending(pendingEvaluation(id));
    window.addEventListener('base-data-changed', changed);
    window.addEventListener('storage', changed);
    return () => {
      window.removeEventListener('base-data-changed', changed);
      window.removeEventListener('storage', changed);
    };
  }, [id]);
  const [evidence, setEvidence] = useState<DecisionRow | null>(null);
  const [recovery, setRecovery] = useState(false);

  const context = useLoad(async () => {
    const [active, mesos, sessions, macros] = await Promise.all([
      w.active(id),
      w.mesos(id),
      api.sessions(id),
      w.macros(id),
    ]);
    return { active, mesos, sessions, macros };
  }, [id]);
  const performance = useLoad(
    () => get<PerformanceData>(id, 'performance' + query({ cutoff })),
    [id, cutoff],
  );
  const state = useLoad(() => w.state(id), [id]);
  useEffect(() => {
    const reload = () => {
      data.reload();
      state.reload();
    };
    window.addEventListener('focus', reload);
    window.addEventListener('base-data-changed', reload);
    return () => {
      window.removeEventListener('focus', reload);
      window.removeEventListener('base-data-changed', reload);
    };
  }, [id]);
  const refresh = () => {
    data.reload();
    state.reload();
    context.reload();
    performance.reload();
    setResultVersion((v) => v + 1);
  };
  const select = (v: Record<string, string | null>) => updateSearch(v);
  useEffect(() => {
    if (!context.data || search.has('context') || macro || block) return;
    const active = context.data.active;
    const blockKey =
      active?.mesos.find((m) => m.startDate <= cutoff && m.endDate >= cutoff)?.blockKey ??
      active?.activeMeso ??
      context.data.sessions[0]?.blockKey;
    const ss = context.data.sessions.filter((s) => s.blockKey === blockKey);
    const current =
      ss.filter((s) => s.date <= cutoff).sort((a, b) => b.date.localeCompare(a.date))[0] ?? ss.at(-1);
    select({
      context: '1',
      macro: active?.id ?? null,
      block: blockKey ?? null,
      week: current ? String(current.weekNo) : null,
    });
  }, [context.data, cutoff]);
  return (
    <PlanMarksProvider id={id}>
      <Async state={data}>
        {(athlete) => (
          <section className={`athlete-page ${tab === 'registro' ? 'recording' : ''}`}>
            {dialog === 'edit' && (
              <EditAthleteDialog
                id={id}
                name={athlete.name}
                competition={athlete.competitionExercises}
                onClose={() => setDialog('')}
                onSaved={refresh}
                onDelete={() => setDialog('delete')}
              />
            )}
            {dialog === 'delete' && (
              <DeleteAthleteDialog
                id={id}
                name={athlete.name}
                onClose={() => setDialog('')}
                onDeleted={() => {
                  setDialog('');
                  window.location.hash = '#/';
                }}
              />
            )}
            <header className="athlete-bar">
              <a className="back-link" href="#/">
                Volver al plantel
              </a>
              <span className="avatar" aria-hidden="true">
                {athlete.name
                  .split(' ')
                  .map((x) => x[0])
                  .slice(0, 2)
                  .join('')}
              </span>
              <h1>{athlete.name}</h1>
              <div className="athlete-bar-actions">
                <button type="button" onClick={() => setDialog('edit')}>
                  Editar atleta
                </button>
                <button
                  type="button"
                  onClick={() => select({ tab: tab === 'registro' ? 'resumen' : 'registro' })}
                >
                  {tab === 'registro' ? 'Volver al resumen' : 'Registrar entrenamiento'}
                </button>
              </div>
            </header>
            {tab !== 'registro' && (
              <nav className="athlete-tabs" aria-label="Secciones del atleta">
                {tabs.map(([key, label]) => (
                  <button
                    key={key}
                    className={tab === key ? 'on' : ''}
                    aria-current={tab === key ? 'page' : undefined}
                    onClick={() => select({ tab: key })}
                  >
                    {label}
                  </button>
                ))}
              </nav>
            )}
            {evaluates && (
              <div className="athlete-context">
                <label>
                  Fecha de análisis
                  <input
                    type="date"
                    value={cutoff}
                    onChange={(e) =>
                      e.target.value &&
                      select({
                        cutoff: e.target.value,
                        to: e.target.value,
                        ...(from > e.target.value ? { from: shift(e.target.value, -55) } : {}),
                      })
                    }
                  />
                </label>
                {tab === 'analisis' && (
                  <fieldset>
                    <legend>Período</legend>
                    <input
                      type="date"
                      aria-label="Período desde"
                      value={from}
                      max={to}
                      onChange={(e) => e.target.value && select({ from: e.target.value })}
                    />
                    <span>a</span>
                    <input
                      type="date"
                      aria-label="Período hasta"
                      value={to}
                      min={from}
                      onChange={(e) => e.target.value && select({ to: e.target.value })}
                    />
                    <select
                      aria-label="Atajos de período"
                      value=""
                      onChange={(e) => {
                        const p = periodPresets(context.data?.mesos ?? [], cutoff).find(
                          (x) => x.id === e.target.value,
                        );
                        if (p) select({ from: p.from, to: p.to });
                      }}
                    >
                      <option value="">Atajos…</option>
                      {periodPresets(context.data?.mesos ?? [], cutoff).map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </fieldset>
                )}
                <button
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    setError('');
                    try {
                      await api.evaluate(id, cutoff || undefined);
                      refresh();
                    } catch (e) {
                      setError((e as Error).message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {busy ? 'Evaluando…' : 'Actualizar evaluación'}
                </button>
                <p className="small muted" role="status">
                  {athlete.evaluation
                    ? `Evaluado al ${dateLabel(athlete.evaluation.cutoff)}${
                        athlete.evaluation.cutoff !== cutoff ? ' · la fecha elegida aún no se evaluó' : ''
                      }`
                    : 'Sin evaluación'}
                </p>
              </div>
            )}
            {!!context.data?.active?.otherActiveMacros?.length && (
              <Message>
                Hay varios macros activos. La API seleccionó «{context.data.active.name}». Podés elegir otro
                desde Programar.
              </Message>
            )}
            {context.error && (
              <Message error>
                Contexto de programación: {context.error}
                <button onClick={context.reload}>Reintentar</button>
              </Message>
            )}
            {error && <Message error>{error}</Message>}
            {evaluates && (state.data?.freshness?.inputsChangedSinceEvaluation ?? !!pending) && (
              <Message>
                Hay datos nuevos sin evaluar. Las conclusiones anteriores pueden estar desactualizadas: pulsá
                «Actualizar evaluación».
              </Message>
            )}
            {evaluates && pending && state.data?.freshness?.inputsChangedSinceEvaluation === false && (
              <p role="status" className="small muted">
                Datos guardados. Las entradas de la evaluación al corte{' '}
                {dateLabel(state.data.freshness.evaluatedCutoff)} no cambiaron. Para analizar registros
                posteriores, elegí otra fecha y actualizá.
              </p>
            )}
            {evaluates && state.data?.freshness?.inputsChangedSinceEvaluation === null && (
              <p className="small muted">
                La evaluación guardada no tiene huella de vigencia. Actualizala para verificar cambios entre
                clientes.
              </p>
            )}
            {tab === 'resumen' && (
              <>
                <BlockClosingPanel id={id} />
                <AgendaCard
                  id={id}
                  onOpen={(sessionKey) => select({ tab: 'plan', session: sessionKey, context: '1' })}
                  onPlanNext={() => select({ tab: 'plan', action: 'next' })}
                />
                <details className="coach-context" open>
                  <summary>Estado del atleta y recomendaciones</summary>
                  <div className="section-heading row between">
                    <div>
                      <h2>Qué está pasando</h2>
                      <p className="small muted">Rendimiento y próximas decisiones</p>
                    </div>
                  </div>
                  {!athlete.evaluation && (
                    <Empty title="Todavía no hay conclusiones">
                      Actualizá la evaluación para consultar hallazgos y evidencia.
                    </Empty>
                  )}
                  <div className="lift-grid">
                    {(['SQ', 'BP', 'DL'] as Lift[]).map((l) => {
                      const lift = state.data?.lifts[l];
                      const compLast = performance.data?.[l]?.exposures.filter((e) => e.e !== null).at(-1);
                      const primaries = performance.data?.[l]?.primaries ?? [];
                      // Variante primaria del bloque vigente: si el atleta no tiene (o no entrenó) el ejercicio de competencia,
                      // el e1RM se lee de ella, rotulada con su nombre (un e1RM nunca se transfiere entre variantes).
                      const primary = primaries.find((x) => x.current);
                      // Si la primaria vigente todavía no tiene series con RPE, se usa la última primaria que sí tiene (con su bloque a la vista).
                      const withE1rm = [...primaries].reverse().find((x) => x.last);
                      const main = compLast
                        ? {
                            kg: compLast.e as number,
                            date: compLast.date,
                            what: athlete.competitionExercises[l] ?? 'competencia',
                          }
                        : withE1rm?.last
                          ? {
                              kg: withE1rm.last.kg,
                              date: withE1rm.last.date,
                              what: `${withE1rm.exerciseName} · primaria de ${withE1rm.blockKey}`,
                            }
                          : null;
                      const alsoPrimary =
                        compLast && primary?.last && primary.variantKey !== compLast.variantKey
                          ? primary
                          : null;
                      const row =
                        athlete.decisions.find((d) => d.key === lift?.principal?.key) ??
                        athlete.decisions.find(
                          (d) => d.lift === l && d.isPrincipal && d.validity === 'vigente',
                        );
                      // Sin ninguna sesión del movimiento: una tarjeta corta, no una vacía del mismo tamaño.
                      if (performance.data && !performance.data[l]?.exposures.length && !primaries.length)
                        return (
                          <article className="lift-card lift-empty" data-lift={l} key={l}>
                            <h3>{LIFT_NAMES[l]}</h3>
                            <p className="small muted">Sin sesiones registradas para analizar.</p>
                            {row && (
                              <button className="text-button" onClick={() => setEvidence(row)}>
                                Ver evidencia
                              </button>
                            )}
                          </article>
                        );
                      return (
                        <article className="lift-card" data-lift={l} key={l}>
                          <div className="row between">
                            <span className="lift-symbol">{l}</span>
                            <StatusBadge status={lift?.principal?.status ?? row?.status} />
                          </div>
                          <h3>{LIFT_NAMES[l]}</h3>
                          <div className="lift-reading">
                            <small>Último e1RM · curva RPE{main ? ` · ${main.what}` : ''}</small>
                            <strong className="lift-value">
                              {main ? number(main.kg) + ' kg' : '—'}{' '}
                              <span>
                                {main
                                  ? dateLabel(main.date)
                                  : performance.loading
                                    ? 'Calculando…'
                                    : performance.error
                                      ? 'No se pudo calcular'
                                      : 'Sin estimación'}
                              </span>
                            </strong>
                          </div>
                          {alsoPrimary?.last && (
                            <p className="small muted lift-also">
                              Primaria de {alsoPrimary.blockKey}: {alsoPrimary.exerciseName}{' '}
                              {number(alsoPrimary.last.kg)} kg · {dateLabel(alsoPrimary.last.date)}
                            </p>
                          )}
                          {primary && !primary.last && (
                            <p className="small muted lift-also">
                              Primaria de {primary.blockKey}: {primary.exerciseName}.{' '}
                              {primary.heaviest
                                ? `Serie real más pesada: ${number(primary.heaviest.kg)} kg × ${primary.heaviest.reps} (${dateLabel(primary.heaviest.date)}). `
                                : 'Sin series hechas todavía. '}
                              {primary.done > 0 && primary.withRpe === 0
                                ? 'No tiene RPE real cargado: sin RPE no se estima el e1RM.'
                                : primary.done > 0
                                  ? 'Ninguna serie con RPE real alcanza para estimar el e1RM.'
                                  : ''}
                            </p>
                          )}
                          <p
                            className={
                              row?.status === 'revision_coach' ? 'brief-signal critical' : 'brief-signal'
                            }
                          >
                            {lift?.principal?.headline ??
                              row?.summary ??
                              'Completá los registros para analizar la evolución.'}
                          </p>
                          {row?.proposal && <p className="proposal">{row.proposal}</p>}
                          {row ? (
                            <button className="text-button" onClick={() => setEvidence(row)}>
                              Ver evidencia
                            </button>
                          ) : (
                            <p className="small muted">Evaluá o completá los registros.</p>
                          )}
                          {primaries.length > 0 && (
                            <details>
                              <summary>e1RM de la variante primaria por bloque</summary>
                              <table className="an-table lift-primaries">
                                <thead>
                                  <tr>
                                    <th>Bloque</th>
                                    <th>Variante</th>
                                    <th>Último e1RM</th>
                                    <th>Mejor e1RM</th>
                                    <th>Serie más pesada</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {[...primaries].reverse().map((x) => (
                                    <tr key={x.blockKey}>
                                      <th scope="row">{x.blockKey}</th>
                                      <td>
                                        {x.exerciseName}
                                        {x.source !== 'rol_primaria' && (
                                          <small
                                            title={
                                              x.source === 'prioridad'
                                                ? 'El plan no marca rol primaria: se tomó la de prioridad más baja.'
                                                : 'El plan no marca rol ni prioridad: se tomó la de más series.'
                                            }
                                          >
                                            {' '}
                                            {x.source === 'prioridad'
                                              ? `(prioridad ${x.priority})`
                                              : '(más series)'}
                                          </small>
                                        )}
                                      </td>
                                      <td className="num">{x.last ? `${number(x.last.kg)} kg` : '—'}</td>
                                      <td className="num">{x.best ? `${number(x.best.kg)} kg` : '—'}</td>
                                      <td className="num">
                                        {x.heaviest
                                          ? `${number(x.heaviest.kg)} kg × ${x.heaviest.reps}`
                                          : '—'}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                              <p className="small muted">
                                Cada fila es el e1RM de ESA variante en ese bloque; no se comparan entre sí.
                              </p>
                            </details>
                          )}
                          <details>
                            <summary>Rendimiento, recuperación y respuesta</summary>
                            {lift?.dimensions.map((d) => (
                              <div key={d.id} className="dimension">
                                <strong>{d.id.replaceAll('_', ' ')}</strong>
                                <span className="chip">{d.status.replaceAll('_', ' ')}</span>
                                <p>{d.summary}</p>
                                {row && (
                                  <button onClick={() => setEvidence(row)}>
                                    Evidencia de la conclusión principal
                                  </button>
                                )}
                              </div>
                            ))}
                            {lift?.sequence.map((x, i) => (
                              <p className="small muted" key={i}>
                                {x}
                              </p>
                            ))}
                            {!lift && <p>Estado multidimensional no disponible.</p>}
                          </details>
                        </article>
                      );
                    })}
                  </div>
                  {state.error && <Message error>{state.error}</Message>}
                  {state.data?.legacyEvaluation && (
                    <Message>
                      Resultado obsoleto: la evaluación requiere actualización con la versión actual del
                      motor.
                    </Message>
                  )}
                  {!!state.data?.missingConfig.length && (
                    <details className="message">
                      <summary>
                        Interpretaciones limitadas · falta configuración ({state.data.missingConfig.length})
                      </summary>
                      {state.data.missingConfig.map((m, i) => (
                        <p key={i}>
                          {m.lift} · {m.label}. Interpretaciones suspendidas: {m.suspends.join(', ')}.
                        </p>
                      ))}
                      <button onClick={() => select({ tab: 'config' })}>Completar parámetros</button>
                    </details>
                  )}
                  <details className="recent-changes">
                    <summary>Cambios recientes del plan</summary>
                    <RecentChanges id={id} />
                  </details>
                </details>
                <details className="card" open={recovery}>
                  <summary
                    onClick={(e) => {
                      e.preventDefault();
                      setRecovery(!recovery);
                    }}
                  >
                    Recuperación y revisión técnica
                  </summary>
                  {recovery && (
                    <>
                      <RecoveryTab id={id} />
                      <SessionsTab id={id} onChanged={refresh} />
                    </>
                  )}
                </details>
              </>
            )}
            {tab === 'plan' && (
              <Programming
                id={id}
                macro={macro}
                block={block}
                week={week}
                session={session}
                onSelect={select}
                onChanged={refresh}
              />
            )}
            {tab === 'analisis' && (
              <AnalysisPage key={resultVersion + cutoff} cutoff={cutoff} id={id} from={from} to={to} />
            )}
            {tab === 'perfil' && <ProfilePanel id={id} />}
            {tab === 'competencias' && <CompetitionsPanel id={id} />}
            {tab === 'config' && (
              <>
                <Settings id={id} athlete={athlete} onChanged={refresh} />
              </>
            )}
            {tab === 'registro' && (
              <Registration id={id} session={session} onSelect={select} onChanged={refresh} />
            )}
            {evidence && <EvidenceDialog id={id} row={evidence} onClose={() => setEvidence(null)} />}
          </section>
        )}
      </Async>
    </PlanMarksProvider>
  );
}

function RecentChanges({ id }: { id: string }) {
  const h = useLoad(() => api.history(id), [id]);
  return (
    <Async state={h}>
      {(d) => (
        <>
          {d.events
            .slice(-3)
            .reverse()
            .map((x) => (
              <div className="timeline-entry" key={x.event.id}>
                <time>{dateLabel(x.event.detectedOn)}</time>
                <span>{x.event.changes.map((c) => c.summary).join(' · ') || 'Cambio de programación'}</span>
              </div>
            ))}
          {!d.events.length && <p className="muted">Todavía no hay cambios registrados.</p>}
        </>
      )}
    </Async>
  );
}
