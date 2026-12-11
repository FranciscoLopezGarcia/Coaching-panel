import { beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp, buildContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db/connection.js';
import { LAB_DEFAULT_START, createLab } from '../src/seed/lab.js';

let app: FastifyInstance;
let id: string;
const get = async (url: string) => await app.inject({ method: 'GET', url });

beforeAll(async () => {
  const k = { value: LAB_DEFAULT_START };
  const ctx = await buildContext(
    { ...loadConfig({}), dbPath: ':memory:' },
    await openDb(':memory:'),
    () => '2026-11-08',
  );
  app = await buildApp(ctx);
  const labs = await createLab(ctx, k, LAB_DEFAULT_START);
  id = labs[0]!.id;
});

describe('GET /athletes/:id/trends', () => {
  it('devuelve series semanales por movimiento y por variante, solo lectura', async () => {
    const r = await get(`/api/athletes/${id}/trends?asOf=2026-11-08&weeks=12`);
    expect(r.statusCode).toBe(200);
    const t = r.json();
    expect(t.version).toBe('trends-v1');
    expect(t.scopes.length).toBeGreaterThan(0);
    const lift = t.scopes.find((s: { kind: string }) => s.kind === 'lift');
    expect(lift.series.map((s: { metricId: string }) => s.metricId)).toContain('nl');
    // e1RM solo por variante: nunca agregado a nivel movimiento
    expect(lift.series.some((s: { metricId: string }) => s.metricId === 'e1rm')).toBe(false);
    const variant = t.scopes.find((s: { kind: string }) => s.kind === 'variant');
    expect(variant.series[0].metricId).toBe('e1rm');
    expect(variant.series[0].planned).toBeNull();
  });
  it('valida los parámetros', async () => {
    expect((await get(`/api/athletes/${id}/trends?weeks=2`)).statusCode).toBe(400);
    expect((await get(`/api/athletes/${id}/trends?lift=XX`)).statusCode).toBe(400);
  });
  it('el e1RM del inicio trae la variante primaria de cada bloque', async () => {
    const p = (await get(`/api/athletes/${id}/performance?cutoff=2026-11-08`)).json();
    const withPrimary = Object.values(p).filter(
      (x) => ((x as { primaries?: unknown[] }).primaries ?? []).length > 0,
    );
    expect(withPrimary.length).toBeGreaterThan(0);
  });
});
