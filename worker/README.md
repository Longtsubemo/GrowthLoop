# GrowthLoop on Cloudflare Workers (public demo)

A TypeScript port of the GrowthLoop backend that runs on Cloudflare's free plan. It serves the
unchanged React dashboard from `../frontend`, the same REST API and the same 7 MCP tools, using D1
instead of PostgreSQL. The Python backend in `../backend` is still the reference implementation.

| Python (`../backend`) | Worker (`src/`) |
|---|---|
| Pydantic schemas | `schemas.ts` (zod), shared by REST and MCP |
| `experiment_service.py` | `service.ts`, the only code that touches the database |
| `mcp_server/server.py` (7 tools) | `mcp.ts`, same tool names, arguments and descriptions |
| FastAPI routers | `index.ts`, same paths, status codes and 422 error shape |
| Alembic migration | `migrations/0001_create_experiments.sql` |

## Differences, because this is a public demo

- **No login and no OAuth.** Everyone shares one dataset. The session endpoint always says
  "signed in", so the dashboard skips its login screen, and `/mcp` needs no token. The owner
  password, Argon2id sessions and the OAuth server stay in the Python version.
- **Nightly reset.** A cron trigger runs `src/seed.sql` at 00:00 UTC, which restores the demo data.
- **Abuse limits.** 60 writes per minute per IP, at most 200 experiments, and text fields capped at
  5,000 characters (30 execution steps).
- **Stateless MCP.** Streamable HTTP through the MCP SDK v2 `createMcpHandler`. Each request gets a
  fresh server, so nothing is held in memory between requests.

## Run locally

```bash
npm install
npm run build:frontend
npm run db:migrate:local && npm run db:seed:local
npx wrangler dev --port 8789 --test-scheduled
npm run smoke            # REST + MCP end-to-end checks against localhost:8789
```

To trigger the nightly reset by hand: `curl "localhost:8789/__scheduled?cron=0+0+*+*+*"`.

## Deploy

```bash
npx wrangler d1 create growthloop        # put the printed id into wrangler.jsonc
npm run db:migrate:remote && npm run db:seed:remote
npm run deploy
npm run smoke -- https://growthloop.<your-subdomain>.workers.dev
```

## Connect Claude

In Claude, go to **Settings → Connectors → Add custom connector** and use
`https://growthloop.<your-subdomain>.workers.dev/mcp`. Then ask, for example, "List my running growth
experiments" or "Create an experiment for a referral campaign". Changes show up in the dashboard at
the same address.
