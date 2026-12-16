import { createMcpHandler } from "@modelcontextprotocol/server";
import { z } from "zod";
import { createServer } from "./mcp";
import { ExperimentCreate, ExperimentId, ExperimentResultUpdate, ExperimentStatusUpdate, ExperimentUpdate, ListQuery } from "./schemas";
import * as service from "./service";
import seedSql from "./seed.sql";

interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  WRITE_LIMITER: RateLimit;
}

const json = (body: unknown, status = 200) => Response.json(body, { status });
const detail = (message: string, status: number) => json({ detail: message }, status);

class HttpError extends Error {
  constructor(readonly response: Response) {
    super("http error");
  }
}

// Validation errors in FastAPI's shape, which the dashboard already reads field by field.
function validate<T extends z.ZodType>(schema: T, input: unknown, where: "body" | "query" | "path"): z.infer<T> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const issues = result.error.issues.flatMap((issue) =>
    issue.code === "unrecognized_keys"
      ? issue.keys.map((key) => ({ loc: [where, ...issue.path, key], msg: "Extra inputs are not permitted" }))
      : [{ loc: [where, ...issue.path], msg: issue.message }],
  );
  throw new HttpError(json({ detail: issues }, 422));
}

async function body(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new HttpError(json({ detail: [{ loc: ["body"], msg: "Body must be valid JSON" }] }, 422));
  }
}

const mcp = (db: D1Database) => createMcpHandler(() => createServer(db));

async function resetDemoData(db: D1Database) {
  const statements = seedSql
    .replace(/^--.*$/gm, "")
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  await db.batch(statements.map((s) => db.prepare(s))); // one transaction: all or nothing
}

async function handle(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, "");
  const method = request.method;
  const writes = method !== "GET" && method !== "HEAD" && method !== "OPTIONS";

  // shortcut: per-IP write limit for the public demo (no accounts). Real auth lives in the Python version.
  if (writes) {
    const { success } = await env.WRITE_LIMITER.limit({ key: request.headers.get("cf-connecting-ip") ?? "local" });
    if (!success) return detail("Too many changes from your address. Try again in a minute.", 429);
  }

  if (path === "/mcp") return mcp(env.DB).fetch(request);

  if (path === "/health") return json({ status: "ok" });
  if (path === "/health/ready") {
    await env.DB.prepare("SELECT 1").first();
    return json({ status: "ready" });
  }

  // Demo mode: everyone is "signed in" and edits the same shared data. The dashboard's
  // login screen is skipped because the session endpoint always says authenticated.
  if (path.startsWith("/api/v1/auth/")) {
    if (path === "/api/v1/auth/logout") return new Response(null, { status: 204 });
    return json({ authenticated: true, csrf_token: "demo" });
  }

  const match = /^\/api\/v1\/experiments(?:\/([^/]+))?(?:\/(status|result))?$/.exec(path);
  if (!match) return detail("Not Found", 404);
  const [, rawId, action] = match;

  // Same rule as the Python API: state-changing calls need the X-CSRF-Token header,
  // which a cross-site form post can't set.
  if (writes && !request.headers.get("x-csrf-token")) return detail("Missing CSRF token", 403);

  if (!rawId) {
    if (method === "GET") {
      const query = validate(ListQuery, Object.fromEntries(url.searchParams), "query");
      const page = await service.listExperiments(env.DB, query);
      return json({ ...page, limit: query.limit, offset: query.offset });
    }
    if (method === "POST") return json(await service.createExperiment(env.DB, validate(ExperimentCreate, await body(request), "body")), 201);
    return detail("Method Not Allowed", 405);
  }

  const id = validate(ExperimentId, rawId, "path");
  if (action === "status" && method === "PATCH") {
    const { status } = validate(ExperimentStatusUpdate, await body(request), "body");
    return json(await service.updateExperimentStatus(env.DB, id, status));
  }
  if (action === "result" && method === "PATCH") {
    const { actual_result } = validate(ExperimentResultUpdate, await body(request), "body");
    return json(await service.recordExperimentResult(env.DB, id, actual_result));
  }
  if (action) return detail("Method Not Allowed", 405);
  if (method === "GET") return json(await service.getExperiment(env.DB, id));
  if (method === "PATCH") return json(await service.updateExperiment(env.DB, id, validate(ExperimentUpdate, await body(request), "body")));
  if (method === "DELETE") {
    await service.deleteExperiment(env.DB, id);
    return new Response(null, { status: 204 });
  }
  return detail("Method Not Allowed", 405);
}

export default {
  async fetch(request, env): Promise<Response> {
    try {
      return await handle(request, env);
    } catch (err) {
      if (err instanceof HttpError) return err.response;
      if (err instanceof service.NotFoundError) return detail(err.message, 404);
      if (err instanceof service.LimitError) return detail(err.message, 409);
      console.error(err);
      return detail("Internal Server Error", 500);
    }
  },

  // Nightly: put the demo back to its seed data.
  async scheduled(_controller, env): Promise<void> {
    await resetDemoData(env.DB);
  },
} satisfies ExportedHandler<Env>;
