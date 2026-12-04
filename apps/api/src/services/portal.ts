import {
  slotIndex,
  suggestProgression,
  LIFTS,
  type ActualSet,
  type PlannedSet,
  type ProgSuggestion,
} from '@coaching/engine';
import type { BlockFeedbackAnswers } from '@coaching/contracts';
import { modeFrom, type AccountsRepo, type ViewMode } from '../repositories/accounts.js';
import type { BlockFeedbackRepo } from '../repositories/block-feedback.js';
import type { AthletesRepo } from '../repositories/athletes.js';
import type { HistoryRepo } from '../repositories/history.js';
import type { ProgrammingRepo } from '../repositories/programming.js';
import type { RecordsRepo } from '../repositories/records.js';
import { NotFoundError, UnprocessableError } from './errors.js';

export type SetKind = 'warmup' | 'top' | 'backoff' | 'work';
export interface SetView {
  id: string;
  setNo: number;
  kind: SetKind;
  reps: number;
  repsMax: number | null;
  /** Solo viene lo que el coach decidió mostrar. */
  rpe: number | null;
  kg: number | null;
  kgSource: 'fixed' | 'derived' | null;
  pct: number | null;
  note: string | null;
  tempo: string | null;
  pauseSec: number | null;
  actual: { kg: number | null; reps: number | null; rpe: number | null; status: string } | null;
  /** Meta sugerida para esta serie (solo si el coach decidió mostrarla). */
  goal: { reps: number | null; kg: number | null } | null;
}
export interface ExerciseView {
  name: string;
  lift: string | null;
  priority: number | null;
  /** Qué se muestra en este ejercicio (el del ejercicio manda sobre el de la sesión). */
  mode: ViewMode;
  /** Indicaciones del coach para el ejercicio (sin repetir por serie). */
  coachNotes: string[];
  /** Frase de progresión (solo si el coach la habilitó para este ejercicio). */
  goalText: string;
  /** Lo que escribió el atleta debajo de este ejercicio. */
  athleteNote: string;
  sets: SetView[];
  previous: { date: string; sets: { kg: number | null; reps: number | null; rpe: number | null }[] } | null;
}
export interface SessionMeta {
  key: string;
  date: string;
  blockKey: string;
  weekNo: number;
  dayNo: number;
  title: string;
  exercises: string[];
  status: 'done' | 'part' | 'none';
  /** El atleta apretó «Finalizar entrenamiento» (dejó su cierre). */
  finished: boolean;
  doneSets: number;
  totalSets: number;
}
export interface BlockInfo {
  key: string;
  name: string;
  startDate: string | null;
  endDate: string | null;
  weeks: number;
  objective: string | null;
  currentWeek: number | null;
}

/** Frase para el atleta según lo que el coach decidió mostrar (con carga solo si 'reps_kg' y la vista muestra kg). */
function goalTextFor(sg: ProgSuggestion, withKg: boolean, mode: ViewMode): string {
  const kgOk = withKg && (mode === 'completo' || mode === 'solo_carga');
  const reps = sg.sets[0]?.reps;
  const kg = sg.sets[0]?.kg;
  const parts: string[] = [];
  if (kgOk && kg) parts.push(`${String(kg).replace('.', ',')} kg`);
  if (reps) parts.push(`${reps} reps`);
  const verb =
    sg.action === 'subir_carga'
      ? 'Subí'
      : sg.action === 'bajar_carga'
        ? 'Bajá'
        : sg.action === 'mantener'
          ? 'Mantené'
          : 'Meta';
  return parts.length ? `${verb === 'Meta' ? 'Meta' : `${verb} · meta`}: ${parts.join(' × ')}` : '';
}
/** ¿El coach programó una carga (kg fijos o %)? Los kg derivados de un RPE con referencia no cuentan: eso sigue siendo «solo RPE». */
const programmedLoad = (s: PlannedSet) =>
  s.protocol?.loadMode === 'pct' || (s.plannedKg !== null && s.plannedKgSource !== 'derived');
const round1 = (x: number) => Math.round(x * 10) / 10;
const repsMaxOf = (p: PlannedSet): number | null => {
  const m = (p.protocol as { repsMax?: number | null } | null)?.repsMax;
  return typeof m === 'number' ? m : null;
};

/** Lo que el atleta ve y hace: sus sesiones, su próximo entreno, el registro de series y el check-in. Todo se filtra por atleta y por modo de vista. */
type Loaded = {
  planned: PlannedSet[];
  actual: Map<string, ActualSet>;
  bySession: Map<string, PlannedSet[]>;
  finished: Map<string, { sessionKey: string; endFatigue: number | null; note: string }>;
};
export class PortalService {
  constructor(
    private athletes: AthletesRepo,
    private records: RecordsRepo,
    private programming: ProgrammingRepo,
    private history: HistoryRepo,
    private accounts: AccountsRepo,
    private blockFeedback: BlockFeedbackRepo,
    private today: () => string,
    private nowIso: () => string,
  ) {}

  private async load(athleteId: string) {
    // las dos lecturas son independientes: van juntas (cada ida a la base en la nube cuesta)
    const [allPlanned, actualRows, finishes] = await Promise.all([
      this.records.listActivePlanned(athleteId),
      this.records.listActual(athleteId),
      this.history.listFinishes(athleteId),
    ]);
    // El atleta ve hasta la semana actual (lunes a domingo); si esa semana no tiene nada programado, ve también la siguiente que tenga.
    const sun = this.horizon(allPlanned);
    const planned = allPlanned.filter((p) => p.plannedDate <= sun);
    const actual = new Map(actualRows.map((a) => [a.plannedSetId, a]));
    const finished = new Map(finishes.map((f) => [f.sessionKey, f]));
    const bySession = new Map<string, PlannedSet[]>();
    for (const p of planned) bySession.set(p.sessionKey, [...(bySession.get(p.sessionKey) ?? []), p]);
    return { planned, actual, bySession, finished };
  }
  /** Progresión sugerida de cada ejercicio de una sesión (por exposición), a partir del último entreno realizado del mismo ejercicio. */
  async progression(
    athleteId: string,
    key: string,
    loaded?: Loaded,
  ): Promise<{ exposureId: string; exerciseName: string; suggestion: ProgSuggestion }[]> {
    const { planned, actual, bySession } = loaded ?? (await this.load(athleteId));
    const sets = bySession.get(key);
    if (!sets?.length) throw new NotFoundError('Esa sesión no existe');
    const date = (sets[0] as PlannedSet).plannedDate;
    const out: { exposureId: string; exerciseName: string; suggestion: ProgSuggestion }[] = [];
    const ids = [...new Set(sets.map((s) => s.exposureId))];
    for (const ex of ids) {
      const g = sets.filter((s) => s.exposureId === ex && !s.isWarmup).sort((a, b) => a.setNo - b.setNo);
      if (!g.length) continue;
      const name = (g[0] as PlannedSet).exerciseName;
      const prev = planned.filter(
        (p) =>
          p.exerciseName === name &&
          !p.isWarmup &&
          p.plannedDate < date &&
          actual.get(p.id)?.status === 'done',
      );
      const lastDate = prev
        .map((p) => p.plannedDate)
        .sort()
        .pop();
      const last = prev
        .filter((p) => p.plannedDate === lastDate)
        .sort((a, b) => a.setNo - b.setNo)
        .map((p) => ({
          kg: actual.get(p.id)?.kg ?? null,
          reps: actual.get(p.id)?.reps ?? null,
          rpe: actual.get(p.id)?.rpe ?? null,
        }));
      out.push({
        exposureId: ex,
        exerciseName: name,
        suggestion: suggestProgression(
          g.map((p) => ({ reps: p.reps, repsMax: repsMaxOf(p), rpe: p.targetRpe })),
          last,
        ),
      });
    }
    return out;
  }
  private meta(
    key: string,
    sets: PlannedSet[],
    actual: Map<string, ActualSet>,
    finished: Loaded['finished'],
  ): SessionMeta {
    const first = sets[0] as PlannedSet;
    const work = sets.filter((s) => !s.isWarmup);
    const base = work.length ? work : sets;
    const done = base.filter((s) => actual.get(s.id)?.status === 'done').length;
    const names = [...new Set(sets.map((s) => s.exerciseName))];
    const main = [...sets]
      .filter((s) => s.priority != null)
      .sort((a, b) => (a.priority ?? 9) - (b.priority ?? 9))[0];
    return {
      key,
      date: first.plannedDate,
      blockKey: first.blockKey,
      weekNo: first.weekNo,
      dayNo: first.dayNo,
      title: main?.exerciseName ?? names[0] ?? 'Entrenamiento',
      exercises: names,
      status: done === 0 ? 'none' : done >= base.length ? 'done' : 'part',
      finished: finished.has(key),
      doneSets: done,
      totalSets: base.length,
    };
  }
  private async allMeta(athleteId: string): Promise<SessionMeta[]> {
    return this.metas(await this.load(athleteId));
  }
  private metas({ bySession, actual, finished }: Loaded): SessionMeta[] {
    return [...bySession.entries()]
      .map(([k, s]) => this.meta(k, s, actual, finished))
      .sort((a, b) => a.date.localeCompare(b.date) || a.dayNo - b.dayNo);
  }
  private async block(
    athleteId: string,
    blockKey: string,
    currentWeek: number | null,
    ctx?: { planned: PlannedSet[]; mesos: Awaited<ReturnType<ProgrammingRepo['listMesos']>> },
  ): Promise<BlockInfo> {
    const mesos = ctx?.mesos ?? (await this.programming.listMesos(athleteId));
    const m = mesos.find((x) => x.blockKey === blockKey);
    const sets = (ctx?.planned ?? (await this.records.listActivePlanned(athleteId))).filter(
      (p) => p.blockKey === blockKey,
    );
    const dates = sets.map((s) => s.plannedDate).sort();
    return {
      key: blockKey,
      name: m?.name ?? blockKey,
      startDate: m?.startDate ?? dates[0] ?? null,
      endDate: m?.endDate ?? dates[dates.length - 1] ?? null,
      weeks: Math.max(0, ...sets.map((s) => s.weekNo)),
      objective: m?.objective ?? null,
      currentWeek,
    };
  }
  /**
   * Dónde está el atleta HOY según la fecha (no según lo pendiente): la sesión de hoy; si no hay, la próxima por fecha; si ya pasó
   * todo, la última. Si hoy cae dentro del rango de un bloque, manda ese bloque. Devuelve el bloque y la semana vigentes.
   */
  private currentOf(
    all: SessionMeta[],
    mesos: { blockKey: string; startDate: string | null; endDate: string | null }[],
  ): { blockKey: string; weekNo: number; key: string } | null {
    if (!all.length) return null;
    const t = this.today();
    const inRange = mesos.find(
      (m) =>
        m.startDate &&
        m.endDate &&
        m.startDate <= t &&
        t <= m.endDate &&
        all.some((s) => s.blockKey === m.blockKey),
    );
    const pool = inRange ? all.filter((s) => s.blockKey === inRange.blockKey) : all;
    const pick =
      pool.find((s) => s.date === t) ??
      pool.find((s) => s.date > t) ??
      (pool[pool.length - 1] as SessionMeta);
    return { blockKey: pick.blockKey, weekNo: pick.weekNo, key: pick.key };
  }
  /** Lunes y domingo (YYYY-MM-DD) de la semana calendario de `t`. */
  private weekBounds(t: string): { mon: string; sun: string } {
    const d = new Date(`${t}T00:00:00Z`);
    const back = (d.getUTCDay() + 6) % 7; // lunes = 0
    const at = (n: number) => new Date(d.getTime() + n * 86400000).toISOString().slice(0, 10);
    return { mon: at(-back), sun: at(6 - back) };
  }
  /**
   * Hasta qué fecha ve el atleta: el domingo de la semana actual. Si en esa semana no hay nada programado (atleta nuevo que arranca
   * el lunes, semana posterior a una competencia, etc.), se abre la próxima semana que tenga sesiones.
   */
  private horizon(allPlanned: { plannedDate: string }[]): string {
    const { mon, sun } = this.weekBounds(this.today());
    if (allPlanned.some((p) => p.plannedDate >= mon && p.plannedDate <= sun)) return sun;
    const next = allPlanned
      .map((p) => p.plannedDate)
      .filter((d) => d > sun)
      .sort()[0];
    return next ? this.weekBounds(next).sun : sun;
  }
  /**
   * Qué le toca al atleta: la primera sesión SIN completar de la semana actual (lunes a domingo), aunque su día ya haya pasado.
   * Si esa semana no tiene pendientes: la próxima por fecha; y si no hay futuras, la pendiente más reciente.
   */
  private nextOf(all: SessionMeta[]): SessionMeta | null {
    const t = this.today();
    const { mon, sun } = this.weekBounds(t);
    return (
      all.find((s) => s.status !== 'done' && s.date >= mon && s.date <= sun) ??
      all.find((s) => s.status !== 'done' && s.date > sun) ??
      [...all].reverse().find((s) => s.status !== 'done') ??
      null
    );
  }

  /**
   * Bloques que ya se pueden cerrar: llegó su última sesión prevista o está todo registrado (hecho u omitido).
   * Se mira el plan completo (no solo lo visible) y solo bloques que el atleta ya empezó a ver.
   */
  private async closings(athleteId: string) {
    const [all, actualRows, mesos, sent] = await Promise.all([
      this.records.listActivePlanned(athleteId),
      this.records.listActual(athleteId),
      this.programming.listMesos(athleteId),
      this.blockFeedback.list(athleteId),
    ]);
    const t = this.today();
    const sun = this.horizon(all);
    const actual = new Map(actualRows.map((a) => [a.plannedSetId, a.status]));
    return [...new Set(all.map((s) => s.blockKey))]
      .flatMap((blockKey) => {
        const sets = all.filter((s) => s.blockKey === blockKey);
        const dates = sets.map((s) => s.plannedDate).sort();
        const first = dates[0] as string;
        const last = dates[dates.length - 1] as string;
        const work = sets.filter((s) => !s.isWarmup);
        const resolved =
          work.length > 0 && work.every((s) => ['done', 'skipped'].includes(actual.get(s.id) ?? ''));
        if (first > sun || (last > t && !resolved)) return [];
        return [
          {
            blockKey,
            name: mesos.find((m) => m.blockKey === blockKey)?.name ?? blockKey,
            lastDate: last,
            lifts: LIFTS.filter((l) => work.some((s) => s.lift === l)),
            feedback: sent.find((f) => f.blockKey === blockKey) ?? null,
          },
        ];
      })
      .sort((a, b) => b.lastDate.localeCompare(a.lastDate));
  }
  async closing(athleteId: string, blockKey: string) {
    const c = (await this.closings(athleteId)).find((x) => x.blockKey === blockKey);
    if (!c) throw new NotFoundError('Ese bloque todavía no se puede cerrar.');
    return c;
  }
  async saveClosing(athleteId: string, blockKey: string, answers: BlockFeedbackAnswers) {
    const c = await this.closing(athleteId, blockKey);
    // solo se guardan los movimientos que el bloque tiene
    const lifts = Object.fromEntries(
      c.lifts.flatMap((l) => (answers.lifts[l] ? [[l, answers.lifts[l]]] : [])),
    );
    await this.blockFeedback.upsert(athleteId, blockKey, { ...answers, lifts }, this.nowIso());
    return { ok: true };
  }

  async home(athleteId: string) {
    const closings = await this.closings(athleteId);
    // Se ofrece solo el último bloque cerrado, si sigue sin respuesta y no es viejo.
    const latest = closings[0];
    const recent = new Date(Date.parse(`${this.today()}T00:00:00Z`) - 45 * 86400000)
      .toISOString()
      .slice(0, 10);
    const pendingClosing =
      latest && !latest.feedback && latest.lastDate >= recent
        ? { blockKey: latest.blockKey, name: latest.name }
        : null;
    const [a, loaded, checks, mesos] = await Promise.all([
      this.athletes.get(athleteId),
      this.load(athleteId),
      this.records.listCheckIns(athleteId),
      this.programming.listMesos(athleteId),
    ]);
    if (!a) throw new NotFoundError('Atleta inexistente');
    const all = this.metas(loaded);
    const t = this.today();
    const todays = all.filter((s) => s.date === t);
    const session = todays.find((s) => s.status !== 'done') ?? todays[0] ?? null;
    const next = this.nextOf(all);
    // Sesiones pasadas sin terminar (empezadas o no, con series faltantes o sin «Finalizar»), solo de la última semana.
    const since = new Date(Date.parse(`${t}T00:00:00Z`) - 7 * 86400000).toISOString().slice(0, 10);
    const unfinished = all
      .filter((s) => s.date < t && s.date >= since && (s.status !== 'done' || !s.finished))
      .reverse();
    const current = this.currentOf(all, mesos);
    const todayCheck = checks.find((c) => c.date === t) ?? null;
    return {
      athlete: { id: a.id, name: a.name },
      today: t,
      pendingClosing,
      session,
      todaysCount: todays.length,
      next,
      unfinished,
      block: current
        ? await this.block(athleteId, current.blockKey, current.weekNo, { planned: loaded.planned, mesos })
        : null,
      checkin: { doneToday: !!todayCheck, today: todayCheck, recent: checks.slice(-14) },
    };
  }
  async plan(athleteId: string) {
    const loaded = await this.load(athleteId);
    const all = this.metas(loaded);
    const mesos = await this.programming.listMesos(athleteId);
    const keys = [...new Set(all.map((s) => s.blockKey))];
    const blocks = (
      await Promise.all(
        keys.map(async (k) => {
          const ss = all.filter((s) => s.blockKey === k);
          const weeks = [...new Set(ss.map((s) => s.weekNo))].sort((x, y) => x - y);
          return {
            ...(await this.block(athleteId, k, null, { planned: loaded.planned, mesos })),
            weeksList: weeks.map((w) => ({ weekNo: w, sessions: ss.filter((s) => s.weekNo === w) })),
            first: ss[0]?.date ?? '',
          };
        }),
      )
    ).sort((x, y) => x.first.localeCompare(y.first));
    const closings = await this.closings(athleteId);
    return {
      today: this.today(),
      next: this.nextOf(all),
      current: this.currentOf(all, mesos),
      blocks: blocks.map((b) => {
        const c = closings.find((x) => x.blockKey === b.key);
        return { ...b, closing: c ? (c.feedback ? ('enviado' as const) : ('pendiente' as const)) : null };
      }),
    };
  }
  async next(athleteId: string) {
    return { next: this.nextOf(await this.allMeta(athleteId)) };
  }
  async hasSession(athleteId: string, key: string): Promise<boolean> {
    return !!(await this.load(athleteId)).bySession.get(key)?.length;
  }
  async session(athleteId: string, key: string) {
    // una sola lectura del plan y de lo hecho; el resto (independiente) se pide en paralelo
    const loaded = await this.load(athleteId);
    const { actual, bySession } = loaded;
    const sets = bySession.get(key);
    if (!sets?.length) throw new NotFoundError('Esa sesión no existe');
    const [settings, notes, mesos] = await Promise.all([
      this.accounts.viewSettings(athleteId),
      this.accounts.notes(athleteId, key),
      this.programming.listMesos(athleteId),
    ]);
    const mode: ViewMode = modeFrom(settings, key);
    const meta = this.meta(key, sets, actual, loaded.finished);
    const past = loaded.planned.filter((p) => p.plannedDate < meta.date);
    const myNotes = new Map(notes.map((n) => [n.exerciseName, n.note]));
    const groups = new Map<string, PlannedSet[]>();
    for (const s of [...sets].sort((a, b) => slotIndex(a.slotKey) - slotIndex(b.slotKey)))
      groups.set(s.exposureId, [...(groups.get(s.exposureId) ?? []), s]);
    const prog = new Map(
      (await this.progression(athleteId, key, loaded)).map((x) => [x.exposureId, x.suggestion]),
    );
    const exercises: ExerciseView[] = await Promise.all(
      [...groups.values()].map(async (g) => {
        const first = g[0] as PlannedSet;
        // Un básico programado solo con RPE (sin kg ni %): el atleta ve ÚNICAMENTE el RPE, sin carga ni meta sugerida.
        const rpeOnlyBasic = first.lift !== null && !g.some(programmedLoad);
        const show = rpeOnlyBasic
          ? null
          : (g.map((s) => s.protocol?.athleteProgression).find((m) => !!m) ?? null);
        const sg = show ? prog.get(first.exposureId) : undefined;
        const goalSets = sg && sg.action !== 'sin_datos' ? sg.sets : null;
        const exMode: ViewMode = rpeOnlyBasic
          ? 'solo_rpe'
          : ((g.map((s) => s.protocol?.athleteView).find((m) => !!m) as ViewMode | undefined) ??
            modeFrom(settings, key, first.lift));
        const prevSets = past
          .filter((p) => p.exerciseName === first.exerciseName && actual.get(p.id)?.status === 'done')
          .sort((x, y) => y.plannedDate.localeCompare(x.plannedDate) || x.setNo - y.setNo);
        const prevDate = prevSets[0]?.plannedDate;
        return {
          name: first.exerciseName,
          lift: first.lift,
          priority:
            g
              .map((s) => s.priority)
              .filter((p): p is number => p != null)
              .sort()[0] ?? null,
          mode: exMode,
          goalText: goalSets && sg ? goalTextFor(sg, show === 'reps_kg', exMode) : '',
          coachNotes: [
            ...new Set(
              g
                .map((s) => s.protocol?.instructions?.trim() ?? '')
                .filter((n) => n && !/^reps \d+[–-]\d+ \(rango/.test(n)),
            ),
          ],
          athleteNote: myNotes.get(first.exerciseName) ?? '',
          sets: [...g]
            .sort((x, y) => x.setNo - y.setNo)
            .map((p, i) => {
              const eff = [...g].filter((x) => !x.isWarmup).sort((x, y) => x.setNo - y.setNo);
              const idx = eff.findIndex((x) => x.id === p.id);
              const gs = goalSets && idx >= 0 ? (goalSets[Math.min(idx, goalSets.length - 1)] ?? null) : null;
              void i;
              const showKg = show === 'reps_kg' && (exMode === 'completo' || exMode === 'solo_carga');
              return this.view(
                p,
                actual.get(p.id),
                exMode,
                gs ? { reps: gs.reps, kg: showKg ? gs.kg : null } : null,
              );
            }),
          previous: prevDate
            ? {
                date: prevDate,
                sets: prevSets
                  .filter((p) => p.plannedDate === prevDate)
                  .map((p) => ({
                    kg: actual.get(p.id)?.kg ?? null,
                    reps: actual.get(p.id)?.reps ?? null,
                    rpe: actual.get(p.id)?.rpe ?? null,
                  })),
              }
            : null,
        };
      }),
    );
    const fb = loaded.finished.get(key);
    return {
      ...meta,
      mode,
      block: await this.block(athleteId, meta.blockKey, meta.weekNo, { planned: loaded.planned, mesos }),
      exercises,
      endFatigue: fb?.endFatigue ?? null,
      endNote: fb?.note ?? '',
    };
  }
  private view(
    p: PlannedSet,
    a: ActualSet | undefined,
    mode: ViewMode,
    goal: { reps: number | null; kg: number | null } | null = null,
  ): SetView {
    const showKg = mode === 'completo' || mode === 'solo_carga';
    const showRpe = mode !== 'solo_carga';
    const showPct = mode === 'completo' || mode === 'rpe_porcentaje';
    const pct = p.protocol?.pct ?? (p.plannedKg && p.refKg ? round1((p.plannedKg / p.refKg) * 100) : null);
    const seg = p.protocol?.segment;
    return {
      id: p.id,
      setNo: p.setNo,
      kind: p.isWarmup ? 'warmup' : seg === 'top' ? 'top' : seg === 'backoff' ? 'backoff' : 'work',
      reps: p.reps,
      repsMax: repsMaxOf(p),
      rpe: showRpe ? p.targetRpe : null,
      kg: showKg ? p.plannedKg : null,
      kgSource: showKg ? p.plannedKgSource : null,
      pct: showPct ? pct : null,
      note: p.protocol?.instructions ?? null,
      tempo: p.protocol?.tempo ?? null,
      pauseSec: p.protocol?.pauseSec ?? null,
      actual: a ? { kg: a.kg, reps: a.reps, rpe: a.rpe, status: a.status } : null,
      goal,
    };
  }
  /** Registra o corrige UNA serie del propio atleta. */
  async logSet(
    athleteId: string,
    b: {
      plannedSetId: string;
      status: 'done' | 'pending' | 'skipped';
      kg: number | null;
      reps: number | null;
      rpe: number | null;
      pain?: number | null;
    },
  ) {
    const allPlanned = await this.records.listActivePlanned(athleteId);
    const sun = this.horizon(allPlanned);
    if (!allPlanned.some((p) => p.id === b.plannedSetId && p.plannedDate <= sun))
      throw new UnprocessableError('Esa serie no existe en tu plan.');
    await this.records.upsertActual(
      athleteId,
      [
        {
          plannedSetId: b.plannedSetId,
          status: b.status,
          kg: b.kg,
          reps: b.reps,
          rpe: b.rpe,
          performedOn: b.status === 'pending' ? null : this.today(),
          pain: b.pain ?? null,
        },
      ],
      this.nowIso(),
      'Registrado por el atleta',
    );
    return { ok: true };
  }
  /** Cierre del entreno: el atleta deja fatiga y comentario. Se puede volver a cerrar (corrige el cierre anterior). */
  async finish(athleteId: string, key: string, endFatigue: number | null, note?: string) {
    if (!(await this.load(athleteId)).bySession.has(key)) throw new NotFoundError('Esa sesión no existe');
    await this.history.upsertFeedback(athleteId, { sessionKey: key, endFatigue, note });
    return { ok: true };
  }
}
