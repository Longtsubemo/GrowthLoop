// Port of backend/app/schemas/experiment.py. REST and MCP both validate with these,
// as the Python version shares its Pydantic schemas.
import { z } from "zod";

export const STATUSES = ["draft", "planned", "running", "completed", "paused", "cancelled"] as const;
export const Status = z.enum(STATUSES);
export type Status = z.infer<typeof Status>;

// shortcut: demo-only caps (the Python schemas have none on text fields), so a public
// demo can't be filled with megabytes of text. Drop them if this stops being public.
const MAX_TEXT = 5000;
const MAX_STEPS = 30;

export const Title = z.string().trim().min(1).max(200);
export const Channel = z.string().trim().min(1).max(50);
export const NonEmptyText = z.string().trim().min(1).max(MAX_TEXT);
export const CurrencyCode = z.string().regex(/^[A-Z]{3}$/, "must be a 3-letter uppercase code like INR");
export const ExecutionSteps = z.array(z.string().trim().min(1).max(500)).max(MAX_STEPS);

// Decimal(12,2) >= 0, kept as a string so cents stay exact ("15000.50"), like Postgres NUMERIC.
export const BudgetAmount = z
  .union([z.number(), z.string()])
  .transform((value, ctx) => {
    const text = String(value).trim();
    const match = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(text);
    if (!match) {
      ctx.addIssue({ code: "custom", message: "must be a non-negative amount with at most 10 digits before the decimal point and 2 after" });
      return z.NEVER;
    }
    return `${BigInt(match[1])}.${(match[2] ?? "").padEnd(2, "0")}`;
  });

export const ExperimentCreate = z.strictObject({
  title: Title,
  hypothesis: NonEmptyText,
  target_audience: NonEmptyText,
  channel: Channel,
  budget_amount: BudgetAmount.nullable().default(null),
  currency_code: CurrencyCode.default("INR"),
  status: Status.default("draft"),
  execution_steps: ExecutionSteps.default([]),
  success_metric: NonEmptyText,
  actual_result: NonEmptyText.nullable().default(null),
});
export type ExperimentCreate = z.infer<typeof ExperimentCreate>;

// Omitted = unchanged. null clears the optional fields; required fields reject null.
// Status changes go through the dedicated status endpoint/tool.
export const ExperimentUpdate = z.strictObject({
  title: Title.optional(),
  hypothesis: NonEmptyText.optional(),
  target_audience: NonEmptyText.optional(),
  channel: Channel.optional(),
  budget_amount: BudgetAmount.nullable().optional(),
  currency_code: CurrencyCode.optional(),
  execution_steps: ExecutionSteps.optional(),
  success_metric: NonEmptyText.optional(),
  actual_result: NonEmptyText.nullable().optional(),
});
export type ExperimentUpdate = z.infer<typeof ExperimentUpdate>;

export const ExperimentStatusUpdate = z.strictObject({ status: Status });
export const ExperimentResultUpdate = z.strictObject({ actual_result: NonEmptyText });

export const ListQuery = z.object({
  status: Status.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const ExperimentId = z.uuid();
