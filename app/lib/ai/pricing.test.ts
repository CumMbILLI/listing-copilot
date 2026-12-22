import { describe, expect, it } from "vitest";
import { estimateCostUsd, formatUsd } from "./pricing";

describe("estimateCostUsd", () => {
  it("prices Opus 5.5 tokens, including cache reads and writes", () => {
    // 10k in × $4 + 1k out × $20 + 2k cache write × $5 + 100k cache read × $0.20, per MTok
    expect(
      estimateCostUsd({
        model: "claude-opus-5-5",
        inputTokens: 10_000,
        outputTokens: 1_000,
        cacheCreationInputTokens: 2_000,
        cacheReadInputTokens: 100_000,
      }),
    ).toBeCloseTo(0.04 + 0.02 + 0.01 + 0.02, 10);
  });

  it("returns null for unknown models and 0 when no call was made", () => {
    const zero = { inputTokens: 1, outputTokens: 1, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 };
    expect(estimateCostUsd({ model: "some-future-model", ...zero })).toBeNull();
    expect(estimateCostUsd({ model: null, ...zero })).toBe(0);
  });

  it("formats small amounts", () => {
    expect(formatUsd(0.004)).toBe("< $0.01");
    expect(formatUsd(1.234)).toBe("$1.23");
    expect(formatUsd(null)).toBe("—");
  });
});
