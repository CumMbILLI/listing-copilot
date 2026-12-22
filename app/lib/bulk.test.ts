import { describe, expect, it } from "vitest";
import { finalStatus, summarize } from "./bulk";

describe("bulk helpers", () => {
  it("summarizes progress", () => {
    const p = summarize([
      { status: "succeeded" },
      { status: "failed" },
      { status: "skipped" },
      { status: "running" },
      { status: "pending" },
    ]);
    expect(p).toMatchObject({ total: 5, done: 3, succeeded: 1, failed: 1, skipped: 1, running: 1, pending: 1 });
  });

  it("picks the final status", () => {
    expect(finalStatus("running")).toBe("completed");
    expect(finalStatus("cancelling")).toBe("cancelled");
    expect(finalStatus("limit_reached")).toBe("limit_reached");
  });
});
