import { describe, expect, it } from "vitest";
import { DEFAULT_DAILY_LIMIT, aggregateByDay, parseDailyLimit, startOfUtcDay, totals } from "./usage";

const row = (iso: string, extra: Partial<Parameters<typeof aggregateByDay>[0][number]> = {}) => ({
  createdAt: new Date(iso),
  status: "succeeded",
  model: "claude-opus-5-5",
  inputTokens: 1000,
  outputTokens: 500,
  cacheReadInputTokens: 0,
  cacheCreationInputTokens: 0,
  ...extra,
});

describe("usage", () => {
  it("parses the daily limit with a safe default", () => {
    expect(parseDailyLimit("25")).toBe(25);
    expect(parseDailyLimit(undefined)).toBe(DEFAULT_DAILY_LIMIT);
    expect(parseDailyLimit("-3")).toBe(DEFAULT_DAILY_LIMIT);
    expect(parseDailyLimit("abc")).toBe(DEFAULT_DAILY_LIMIT);
  });

  it("starts the day at UTC midnight", () => {
    expect(startOfUtcDay(new Date("2026-12-21T23:59:00-05:00")).toISOString()).toBe(
      "2026-12-22T00:00:00.000Z",
    );
  });

  it("groups by UTC day, newest first, and flags unknown prices", () => {
    const days = aggregateByDay([
      row("2026-12-20T10:00:00Z"),
      row("2026-12-21T01:00:00Z", { status: "failed" }),
      row("2026-12-21T02:00:00Z", { model: "mystery" }),
    ]);
    expect(days.map((d) => [d.day, d.requests, d.failed, d.costIncomplete])).toEqual([
      ["2026-12-21", 2, 1, true],
      ["2026-12-20", 1, 0, false],
    ]);
    const t = totals(days);
    expect(t.requests).toBe(3);
    expect(t.outputTokens).toBe(1500);
    expect(t.costUsd).toBeCloseTo(2 * (0.004 + 0.01), 10);
  });
});
