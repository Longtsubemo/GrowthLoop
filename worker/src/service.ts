// Port of backend/app/services/experiment_service.py: the only code that reads or
// writes experiments. The REST routes and MCP tools both call these functions.
import type { ExperimentCreate, ExperimentUpdate, Status } from "./schemas";

// shortcut: demo-only cap on stored rows so the public demo can't be flooded;
// the nightly reset (see index.ts scheduled) brings it back to the seed data.
export const MAX_EXPERIMENTS = 200;

export interface Experiment {
  id: string;
  title: string;
  hypothesis: string;
  target_audience: string;
  channel: string;
  budget_amount: string | null;
  currency_code: string;
  status: Status;
  execution_steps: string[];
  success_metric: string;
  actual_result: string | null;
  created_at: string;
  updated_at: string;
}

type Row = Omit<Experiment, "execution_steps"> & { execution_steps: string };

export class NotFoundError extends Error {
  constructor(id: string) {
    super(`Experiment ${id} not found`);
  }
}

export class LimitError extends Error {}

const toExperiment = (row: Row): Experiment => ({ ...row, execution_steps: JSON.parse(row.execution_steps) });

export async function createExperiment(db: D1Database, data: ExperimentCreate): Promise<Experiment> {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  // The count check and insert run as one statement, so concurrent creates can't pass the cap.
  const result = await db
    .prepare(
      `INSERT INTO experiments (id, title, hypothesis, target_audience, channel, budget_amount, currency_code,
         status, execution_steps, success_metric, actual_result, created_at, updated_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT count(*) FROM experiments) < ?`,
    )
    .bind(
      id, data.title, data.hypothesis, data.target_audience, data.channel, data.budget_amount, data.currency_code,
      data.status, JSON.stringify(data.execution_steps), data.success_metric, data.actual_result, now, now,
      MAX_EXPERIMENTS,
    )
    .run();
  if (result.meta.changes === 0) {
    throw new LimitError(`This demo holds at most ${MAX_EXPERIMENTS} experiments. Delete one, or wait for the nightly reset.`);
  }
  return getExperiment(db, id);
}

export async function getExperiment(db: D1Database, id: string): Promise<Experiment> {
  const row = await db.prepare("SELECT * FROM experiments WHERE id = ?").bind(id).first<Row>();
  if (!row) throw new NotFoundError(id);
  return toExperiment(row);
}

export async function listExperiments(
  db: D1Database,
  { status, limit, offset }: { status?: Status; limit: number; offset: number },
): Promise<{ items: Experiment[]; total: number }> {
  const where = status ? "WHERE status = ?" : "";
  const args = status ? [status] : [];
  const [count, rows] = await db.batch([
    db.prepare(`SELECT count(*) AS total FROM experiments ${where}`).bind(...args),
    db.prepare(`SELECT * FROM experiments ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`).bind(...args, limit, offset),
  ]);
  return {
    items: (rows.results as Row[]).map(toExperiment),
    total: (count.results[0] as { total: number }).total,
  };
}

// Only keys that passed ExperimentUpdate's strict schema reach here, so the column names are safe.
async function setFields(db: D1Database, id: string, fields: Record<string, unknown>): Promise<Experiment> {
  const entries = Object.entries(fields).map(([k, v]) => [k, k === "execution_steps" ? JSON.stringify(v) : v] as const);
  const sets = [...entries.map(([k]) => `${k} = ?`), "updated_at = ?"].join(", ");
  const result = await db
    .prepare(`UPDATE experiments SET ${sets} WHERE id = ?`)
    .bind(...entries.map(([, v]) => v ?? null), new Date().toISOString(), id)
    .run();
  if (result.meta.changes === 0) throw new NotFoundError(id);
  return getExperiment(db, id);
}

export function updateExperiment(db: D1Database, id: string, data: ExperimentUpdate): Promise<Experiment> {
  const fields = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
  return setFields(db, id, fields);
}

export const updateExperimentStatus = (db: D1Database, id: string, status: Status) => setFields(db, id, { status });

export const recordExperimentResult = (db: D1Database, id: string, actualResult: string) =>
  setFields(db, id, { actual_result: actualResult });

export async function deleteExperiment(db: D1Database, id: string): Promise<void> {
  const result = await db.prepare("DELETE FROM experiments WHERE id = ?").bind(id).run();
  if (result.meta.changes === 0) throw new NotFoundError(id);
}
