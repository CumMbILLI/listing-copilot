// Server-only configuration for the Claude integration.
// Secrets live in .env (git-ignored) or the hosting platform's env vars, never in code.

let envLoaded = false;

export function loadDotEnvOnce() {
  if (envLoaded) return;
  envLoaded = true;
  try {
    // Node >= 20.12 built-in. Does not override variables that are already set,
    // so values from the hosting platform always win.
    process.loadEnvFile(".env");
  } catch {
    // No .env file (e.g. production with platform env vars) - that's fine.
  }
}

// Effort levels accepted by output_config.effort.
export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORT_LEVELS)[number];

export interface ClaudeConfig {
  apiKey: string | undefined;
  model: string;
  effort: Effort;
  /** Per-attempt HTTP timeout in milliseconds (the TypeScript SDK uses ms). */
  timeoutMs: number;
  maxRetries: number;
  /** CLAUDE_MOCK=1: return placeholder drafts without calling Claude (never in production). */
  mock: boolean;
}

export function getClaudeConfig(): ClaudeConfig {
  loadDotEnvOnce();
  const effort = process.env.CLAUDE_EFFORT as Effort | undefined;
  return {
    apiKey: process.env.ANTHROPIC_API_KEY || undefined,
    // Default: current Claude Opus model with vision + structured outputs support.
    model: process.env.CLAUDE_MODEL || "claude-opus-5-5",
    // Opus 5.5 defaults to "medium"; we set it explicitly so behaviour is visible.
    effort: effort && EFFORT_LEVELS.includes(effort) ? effort : "medium",
    timeoutMs: 90_000,
    // The SDK retries 408/409/429/5xx and connection errors with backoff.
    maxRetries: 1,
    mock: process.env.CLAUDE_MOCK === "1" && process.env.NODE_ENV !== "production",
  };
}
