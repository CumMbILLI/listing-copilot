import { describe, expect, it } from "vitest";
import { parseBannedWords, parseSettingsForm, settingsFromRow } from "./settings";
import { DEFAULT_SETTINGS } from "./ai/prompt";

const form = (values: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
};

describe("settings", () => {
  it("parses banned words from lines and commas, deduped", () => {
    expect(parseBannedWords("cheap\nBest, best ,\n\n  amazing ")).toEqual(["cheap", "Best", "amazing"]);
  });

  it("accepts a valid form", () => {
    expect(
      parseSettingsForm(
        form({ language: "ru", tone: "premium", length: "short", bannedWords: "cheap", model: "claude-haiku-5-5" }),
      ),
    ).toEqual({
      ok: true,
      settings: {
        language: "ru",
        tone: "premium",
        length: "short",
        bannedWords: ["cheap"],
        model: "claude-haiku-5-5",
      },
    });
  });

  it("rejects unknown values and too many words", () => {
    const result = parseSettingsForm(
      form({
        language: "klingon",
        tone: "loud",
        length: "medium",
        bannedWords: Array.from({ length: 51 }, (_, i) => `w${i}`).join("\n"),
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(Object.keys(result.errors).sort()).toEqual(["bannedWords", "language", "tone"]);
  });

  it("falls back to defaults for missing or corrupt rows", () => {
    expect(settingsFromRow(null)).toEqual(DEFAULT_SETTINGS);
    expect(
      settingsFromRow({ language: "en", tone: "weird", length: "short", bannedWords: "not json" }),
    ).toEqual(DEFAULT_SETTINGS);
    expect(
      settingsFromRow({ language: "en", tone: "friendly", length: "long", bannedWords: '["x"]' }),
    ).toEqual({ language: "en", tone: "friendly", length: "long", bannedWords: ["x"], model: "default" });
    // Unknown model IDs (e.g. removed from the list) fall back to defaults.
    expect(
      settingsFromRow({ language: "en", tone: "friendly", length: "long", bannedWords: "[]", model: "gpt-x" }),
    ).toEqual(DEFAULT_SETTINGS);
  });
});
