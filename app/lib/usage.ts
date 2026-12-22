// Daily limit and usage aggregation helpers. Pure, client-safe.

import { estimateCostUsd, type TokenCounts } from "./ai/pricing";

export const DEFAULT_DAILY_LIMIT = 100;

/** Error codes returned before any request reached Claude: they don't count. */
export const NOT_BILLED_CODES = ["not_configured", "no_images"] as const;

export function parseDailyLimit(value: string | undefined): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_DAILY_LIMIT;
}

/** The limit resets at 00:00 UTC, the same moment for every shop. */
export function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export interface UsageRow extends TokenCounts {
  createdAt: Date;
  status: string;
}

export interface DayUsage {
  day: string; // YYYY-MM-DD (UTC)
  requests: number;
  failed: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  /** True if some calls used a model we have no price for. */
  costIncomplete: boolean;
}

export function aggregateByDay(rows: UsageRow[]): DayUsage[] {
  const days = new Map<string, DayUsage>();
  for (const row of rows) {
    const day = row.createdAt.toISOString().slice(0, 10);
    const d =
      days.get(day) ??
      { day, requests: 0, failed: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, costIncomplete: false };
    d.requests += 1;
    if (row.status !== "succeeded") d.failed += 1;
    d.inputTokens += row.inputTokens + row.cacheReadInputTokens + row.cacheCreationInputTokens;
    d.outputTokens += row.outputTokens;
    const cost = estimateCostUsd(row);
    if (cost === null) d.costIncomplete = true;
    else d.costUsd += cost;
    days.set(day, d);
  }
  return [...days.values()].sort((a, b) => b.day.localeCompare(a.day));
}

export function totals(days: DayUsage[]) {
  return days.reduce(
    (t, d) => ({
      requests: t.requests + d.requests,
      failed: t.failed + d.failed,
      inputTokens: t.inputTokens + d.inputTokens,
      outputTokens: t.outputTokens + d.outputTokens,
      costUsd: t.costUsd + d.costUsd,
      costIncomplete: t.costIncomplete || d.costIncomplete,
    }),
    { requests: 0, failed: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, costIncomplete: false },
  );
}
