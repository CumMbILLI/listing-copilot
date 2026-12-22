// Shop settings: allowed values and form parsing. Client-safe (no DB access).

import { z } from "zod";
import { DEFAULT_SETTINGS, type GenerationSettings } from "./ai/prompt";
import { MODEL_SETTING_VALUES } from "./ai/models";

export const LANGUAGE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "auto", label: "Same as the product title" },
  { value: "en", label: "English" },
  { value: "ru", label: "Russian" },
  { value: "uk", label: "Ukrainian" },
  { value: "de", label: "German" },
  { value: "fr", label: "French" },
  { value: "es", label: "Spanish" },
  { value: "it", label: "Italian" },
  { value: "pt-BR", label: "Portuguese (Brazil)" },
  { value: "nl", label: "Dutch" },
  { value: "pl", label: "Polish" },
  { value: "tr", label: "Turkish" },
  { value: "ja", label: "Japanese" },
  { value: "zh-CN", label: "Chinese (Simplified)" },
];

export const TONE_OPTIONS = [
  { value: "neutral", label: "Neutral", details: "Clear and factual." },
  { value: "friendly", label: "Friendly", details: "Warm and conversational." },
  { value: "premium", label: "Premium", details: "Refined, focused on quality and craft." },
] as const;

export const LENGTH_OPTIONS = [
  { value: "short", label: "Short (40–70 words)" },
  { value: "medium", label: "Medium (100–160 words)" },
  { value: "long", label: "Long (200–300 words)" },
] as const;

export const BANNED_WORDS_MAX = 50;
export const BANNED_WORD_MAX_LENGTH = 50;

/** Splits the textarea input (one per line or comma-separated) into a clean list. */
export function parseBannedWords(input: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of input.split(/[\n,]/)) {
    const word = raw.trim();
    const key = word.toLowerCase();
    if (!word || seen.has(key)) continue;
    seen.add(key);
    out.push(word);
  }
  return out;
}

export const SettingsSchema = z.object({
  language: z.enum(LANGUAGE_OPTIONS.map((o) => o.value) as [string, ...string[]]),
  tone: z.enum(["neutral", "friendly", "premium"]),
  length: z.enum(["short", "medium", "long"]),
  bannedWords: z
    .array(z.string().max(BANNED_WORD_MAX_LENGTH, `Each word must be ${BANNED_WORD_MAX_LENGTH} characters or fewer.`))
    .max(BANNED_WORDS_MAX, `Add at most ${BANNED_WORDS_MAX} words.`),
  model: z.enum(MODEL_SETTING_VALUES),
});

export type SettingsFormResult =
  | { ok: true; settings: GenerationSettings }
  | { ok: false; errors: Partial<Record<keyof GenerationSettings, string>> };

export function parseSettingsForm(form: FormData): SettingsFormResult {
  const parsed = SettingsSchema.safeParse({
    language: form.get("language"),
    tone: form.get("tone"),
    length: form.get("length"),
    bannedWords: parseBannedWords(String(form.get("bannedWords") ?? "")),
    model: form.get("model") ?? "default",
  });
  if (parsed.success) return { ok: true, settings: parsed.data };

  const errors: Partial<Record<keyof GenerationSettings, string>> = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path[0] as keyof GenerationSettings;
    errors[key] ??= key === "bannedWords" ? issue.message : "Choose one of the options.";
  }
  return { ok: false, errors };
}

/** Reads a stored row, falling back to defaults for anything invalid. */
export function settingsFromRow(
  row: { language: string; tone: string; length: string; bannedWords: string; model?: string } | null,
): GenerationSettings {
  if (!row) return DEFAULT_SETTINGS;
  let bannedWords: unknown = [];
  try {
    bannedWords = JSON.parse(row.bannedWords);
  } catch {
    // Corrupt value: ignore and use defaults.
  }
  const parsed = SettingsSchema.safeParse({ ...row, bannedWords, model: row.model ?? "default" });
  return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}
