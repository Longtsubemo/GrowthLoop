// Port of backend/mcp_server/server.py: the same seven tools, served over Streamable HTTP.
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { ExperimentCreate, ExperimentId, ExperimentUpdate, ListQuery, NonEmptyText, Status } from "./schemas";
import * as service from "./service";

const json = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] });

export function createServer(db: D1Database): McpServer {
  const server = new McpServer(
    { name: "growthloop", version: "0.1.0" },
    {
      instructions:
        "Manage growth experiments: create them, list and fetch them, update their fields and lifecycle " +
        "status, record their actual results, and delete them. Every change is saved immediately and is " +
        "visible in the GrowthLoop dashboard. This is a public demo: data resets every night.",
    },
  );

  server.registerTool(
    "create_experiment",
    {
      description:
        "Create a new growth experiment and save it. Returns the stored experiment, including its generated id " +
        'and timestamps. Defaults: status "draft", currency INR, no budget, no result, no execution steps.',
      inputSchema: ExperimentCreate,
    },
    async (args) => json(await service.createExperiment(db, args)),
  );

  server.registerTool(
    "list_experiments",
    {
      description:
        "List experiments, newest first. Optionally filter by status and paginate: limit must be between 1 and " +
        "100 (default 20), offset is zero-based (default 0). Returns the matching items plus the total count and " +
        "the limit/offset applied.",
      inputSchema: ListQuery,
      annotations: { readOnlyHint: true },
    },
    async (args) => json({ ...(await service.listExperiments(db, args)), limit: args.limit, offset: args.offset }),
  );

  server.registerTool(
    "get_experiment",
    {
      description: "Fetch a single experiment by its UUID.",
      inputSchema: z.object({ experiment_id: ExperimentId }),
      annotations: { readOnlyHint: true },
    },
    async ({ experiment_id }) => json(await service.getExperiment(db, experiment_id)),
  );

  server.registerTool(
    "update_experiment",
    {
      description:
        "Partially update an experiment by its UUID. Only the arguments actually provided are changed; omitted " +
        "fields keep their current value. An explicit null clears the optional fields budget_amount and " +
        "actual_result, but is rejected for required fields. To change the lifecycle status, call " +
        "update_experiment_status instead.",
      inputSchema: ExperimentUpdate.extend({ experiment_id: ExperimentId }),
    },
    async ({ experiment_id, ...changes }) => json(await service.updateExperiment(db, experiment_id, changes)),
  );

  server.registerTool(
    "update_experiment_status",
    {
      description:
        "Transition an experiment to a new lifecycle status. Valid statuses: draft, planned, running, completed, " +
        "paused, cancelled.",
      inputSchema: z.object({ experiment_id: ExperimentId, status: Status }),
    },
    async ({ experiment_id, status }) => json(await service.updateExperimentStatus(db, experiment_id, status)),
  );

  server.registerTool(
    "record_experiment_result",
    {
      description: "Record the actual outcome of running an experiment.",
      inputSchema: z.object({ experiment_id: ExperimentId, actual_result: NonEmptyText }),
    },
    async ({ experiment_id, actual_result }) =>
      json(await service.recordExperimentResult(db, experiment_id, actual_result)),
  );

  server.registerTool(
    "delete_experiment",
    {
      description:
        "Permanently delete an experiment. Destructive: the experiment and all of its data are removed and cannot " +
        "be recovered. Only call this tool when the user has explicitly confirmed the deletion.",
      inputSchema: z.object({ experiment_id: ExperimentId }),
      annotations: { destructiveHint: true },
    },
    async ({ experiment_id }) => {
      await service.deleteExperiment(db, experiment_id);
      return json({ deleted: true, experiment_id });
    },
  );

  return server;
}
