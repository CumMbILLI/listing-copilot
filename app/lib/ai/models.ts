// Models a shop can choose in Settings. Client-safe.
// Capabilities checked against platform.claude.com docs (2026-12-21): all three
// support images, structured outputs, adaptive thinking and every effort level.

export const MOCK_MODEL = "mock";

export interface ModelOption {
  id: string;
  label: string;
  details: string;
}

export const MODEL_OPTIONS: ModelOption[] = [
  {
    id: "claude-opus-5-5",
    label: "Claude Opus 5.5",
    details: "Best writing quality. Roughly $0.03–0.08 per product.",
  },
  {
    id: "claude-sonnet-5-5",
    label: "Claude Sonnet 5.5",
    details: "Faster, about half the price of Opus. Roughly $0.015–0.04 per product.",
  },
  {
    id: "claude-haiku-5-5",
    label: "Claude Haiku 5.5",
    details: "Fastest and cheapest, simpler text. Around $0.002 per product.",
  },
];

export const MODEL_IDS = MODEL_OPTIONS.map((m) => m.id);

/** "default" = use the server's CLAUDE_MODEL (or claude-opus-5-5). */
export const MODEL_SETTING_VALUES = ["default", ...MODEL_IDS] as [string, ...string[]];

// Models that accept the server-side fallback `fallbacks` field (docs: server-side fallback,
// supported models). Claude Haiku 5.5 is not one of them, so it gets no fallback.
const SERVER_FALLBACK_MODELS = new Set([
  "claude-fable-5-2",
  "claude-mythos-5-2",
  "claude-fable-5-1",
  "claude-mythos-5-1",
  "claude-fable-5",
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-sonnet-5-5",
]);

export function supportsServerFallback(model: string): boolean {
  return SERVER_FALLBACK_MODELS.has(model);
}

export function modelLabel(id: string): string {
  if (id === MOCK_MODEL) return "Test mode (no Claude call)";
  return MODEL_OPTIONS.find((m) => m.id === id)?.label ?? id;
}
