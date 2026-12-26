// End-to-end check of a running GrowthLoop Worker (local or deployed).
// Usage: node scripts/smoke.mjs [base-url]   (default http://localhost:8789)
// Creates one experiment through REST and one through MCP, checks both views agree, then deletes them.
import assert from "node:assert/strict";

const base = (process.argv[2] ?? "http://localhost:8789").replace(/\/$/, "");
const write = { "content-type": "application/json", "x-csrf-token": "demo" };

async function rest(method, path, body, headers = write) {
  const res = await fetch(base + path, { method, headers, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

let rpcId = 0;
async function mcp(method, params) {
  const res = await fetch(base + "/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  assert.equal(res.status, 200, `MCP ${method} HTTP ${res.status}: ${await res.clone().text()}`);
  const text = await res.text();
  // Responses come back as JSON or as one SSE "data:" frame.
  const payload = res.headers.get("content-type")?.includes("text/event-stream")
    ? text.split("\n").filter((l) => l.startsWith("data:")).map((l) => JSON.parse(l.slice(5))).find((m) => m.id === rpcId)
    : JSON.parse(text);
  assert.ok(!payload.error, `MCP ${method} error: ${JSON.stringify(payload.error)}`);
  return payload.result;
}
const callTool = async (name, args) => {
  const result = await mcp("tools/call", { name, arguments: args });
  return { isError: !!result.isError, data: result.isError ? result.content[0].text : JSON.parse(result.content[0].text) };
};

const draft = {
  title: "  Smoke test experiment  ",
  hypothesis: "The Worker port behaves like the Python API.",
  target_audience: "CI",
  channel: "Test",
  budget_amount: 1234.5,
  success_metric: "All assertions pass",
};

// REST: create, validate, read, update, status, result
let r = await rest("GET", "/health/ready", undefined, {});
assert.deepEqual(r.body, { status: "ready" });
r = await rest("POST", "/api/v1/experiments", draft);
assert.equal(r.status, 201);
const viaRest = r.body;
assert.equal(viaRest.title, "Smoke test experiment", "strips whitespace");
assert.equal(viaRest.budget_amount, "1234.50", "budget is an exact 2-decimal string");
assert.equal(viaRest.status, "draft");
assert.equal(viaRest.currency_code, "INR");

r = await rest("POST", "/api/v1/experiments", { ...draft, title: "" , extra: 1, budget_amount: -1 });
assert.equal(r.status, 422);
const fields = r.body.detail.map((d) => d.loc[1]).sort();
assert.deepEqual(fields, ["budget_amount", "extra", "title"], "422 lists each bad field");

r = await rest("POST", "/api/v1/experiments", draft, { "content-type": "application/json" });
assert.equal(r.status, 403, "writes need the CSRF header");

r = await rest("PATCH", `/api/v1/experiments/${viaRest.id}`, { budget_amount: null, title: "Renamed" });
assert.equal(r.body.budget_amount, null, "null clears optional field");
assert.equal(r.body.title, "Renamed");
r = await rest("PATCH", `/api/v1/experiments/${viaRest.id}`, { title: null });
assert.equal(r.status, 422, "null is rejected for required fields");
r = await rest("PATCH", `/api/v1/experiments/${viaRest.id}/status`, { status: "running" });
assert.equal(r.body.status, "running");
r = await rest("PATCH", `/api/v1/experiments/${viaRest.id}/result`, { actual_result: "It worked" });
assert.equal(r.body.actual_result, "It worked");
r = await rest("GET", "/api/v1/experiments/00000000-0000-4000-8000-000000000000", undefined, {});
assert.equal(r.status, 404);
r = await rest("GET", "/api/v1/experiments?limit=0", undefined, {});
assert.equal(r.status, 422);

// MCP: same data, same shapes
const init = await mcp("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "1" } });
assert.equal(init.serverInfo.name, "growthloop");
const { tools } = await mcp("tools/list", {});
assert.deepEqual(tools.map((t) => t.name).sort(), [
  "create_experiment", "delete_experiment", "get_experiment", "list_experiments",
  "record_experiment_result", "update_experiment", "update_experiment_status",
]);
const seen = await callTool("get_experiment", { experiment_id: viaRest.id });
assert.deepEqual(seen.data, (await rest("GET", `/api/v1/experiments/${viaRest.id}`, undefined, {})).body, "MCP and REST return the same JSON");

const viaMcp = await callTool("create_experiment", { ...draft, title: "Created over MCP", execution_steps: ["one", "two"] });
assert.equal(viaMcp.data.budget_amount, "1234.50");
assert.deepEqual(viaMcp.data.execution_steps, ["one", "two"]);
const updated = await callTool("update_experiment", { experiment_id: viaMcp.data.id, actual_result: "Done", budget_amount: null });
assert.equal(updated.data.actual_result, "Done");
assert.equal(updated.data.budget_amount, null);
assert.equal(updated.data.title, "Created over MCP", "omitted fields unchanged");
const listed = await callTool("list_experiments", { status: "running" });
assert.ok(listed.data.items.some((e) => e.id === viaRest.id));
const missing = await callTool("get_experiment", { experiment_id: "00000000-0000-4000-8000-000000000000" });
assert.ok(missing.isError && missing.data.includes("not found"));

// Clean up through both layers
assert.deepEqual((await callTool("delete_experiment", { experiment_id: viaMcp.data.id })).data, { deleted: true, experiment_id: viaMcp.data.id });
assert.equal((await rest("DELETE", `/api/v1/experiments/${viaRest.id}`)).status, 204);
assert.equal((await rest("GET", `/api/v1/experiments/${viaRest.id}`, undefined, {})).status, 404);

console.log(`OK: REST and MCP checks passed against ${base}`);
