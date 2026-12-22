// Approximate cost of Claude calls, for the usage page. Client-safe.
// Prices in USD per million tokens, from https://platform.claude.com/docs/en/about-claude/pricing
// (checked 2026-12-21). The Anthropic invoice is the source of truth; this is an estimate.

export interface ModelPrice {
  input: number;
  output: number;
  /** 5-minute cache write. */
  cacheWrite: number;
  /** Cache hit / refresh. */
  cacheRead: number;
}

export const PRICES_USD_PER_MTOK: Record<string, ModelPrice> = {
  // Test mode (CLAUDE_MOCK=1): no API call.
  mock: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 },
  "claude-opus-5-5": { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  // Prompts up to 100K tokens; ours are far below that.
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
  "claude-opus-5": { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  "claude-opus-4-8": { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  "claude-sonnet-5": { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.2 },
};

export interface TokenCounts {
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
}

/** Returns null for models without a known price. */
export function estimateCostUsd(usage: TokenCounts): number | null {
  if (!usage.model) return 0;
  const price = PRICES_USD_PER_MTOK[usage.model];
  if (!price) return null;
  return (
    (usage.inputTokens * price.input +
      usage.outputTokens * price.output +
      usage.cacheCreationInputTokens * price.cacheWrite +
      usage.cacheReadInputTokens * price.cacheRead) /
    1_000_000
  );
}

export function formatUsd(value: number | null): string {
  if (value === null) return "—";
  if (value > 0 && value < 0.01) return "< $0.01";
  return `$${value.toFixed(2)}`;
}
