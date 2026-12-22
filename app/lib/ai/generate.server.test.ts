import { describe, expect, it, vi } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import { generateListing, type ClaudeClient } from "./generate.server";
import { DEFAULT_SETTINGS, MAX_IMAGES, buildSystemPrompt, buildUserContent } from "./prompt";
import type { ClaudeConfig } from "./config.server";

const config: ClaudeConfig = {
  apiKey: "test-key",
  model: "claude-opus-5-5",
  effort: "medium",
  timeoutMs: 1000,
  maxRetries: 0,
  mock: false,
};

const product = {
  title: "Linen shirt",
  productType: "Shirts",
  vendor: "Acme",
  options: [{ name: "Size", values: ["S", "M"] }],
  variants: [{ title: "S", price: "40.00" }],
  tags: ["linen"],
  imageUrls: ["https://cdn.shopify.com/a.jpg", "https://cdn.shopify.com/b.jpg"],
  mediaIds: ["gid://shopify/MediaImage/1", "gid://shopify/MediaImage/2"],
};

const usage = {
  input_tokens: 3000,
  output_tokens: 600,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
};

function fakeClient(parse: (...args: unknown[]) => Promise<unknown>) {
  const spy = vi.fn(parse);
  const client = { beta: { messages: { parse: spy } } } as unknown as ClaudeClient;
  return { client, spy };
}

describe("generateListing", () => {
  it("returns a normalized draft and usage on success", async () => {
    const { client, spy } = fakeClient(async () => ({
      model: "claude-opus-5-5",
      stop_reason: "end_turn",
      usage,
      parsed_output: {
        description_html: "<p>Breathable linen shirt.</p>",
        seo_title: "Linen shirt",
        seo_description: "Breathable linen shirt for warm days.",
        image_alts: [
          { image_number: 1, alt: "Front of a beige linen shirt" },
          { image_number: 2, alt: "Close-up of the collar" },
        ],
        tags: ["linen", "shirt"],
      },
    }));

    const result = await generateListing(product, DEFAULT_SETTINGS, { client, config });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.draft.imageAlts.map((a) => a.mediaId)).toEqual(product.mediaIds);
    expect(result.usage).toMatchObject({ model: "claude-opus-5-5", inputTokens: 3000, outputTokens: 600 });

    // Request shape we rely on.
    const params = spy.mock.calls[0][0] as Record<string, unknown>;
    expect(params.model).toBe("claude-opus-5-5");
    expect(params.fallbacks).toBe("default");
    expect(params.betas).toEqual(["server-side-fallback-2026-07-01"]);
    expect(params).not.toHaveProperty("temperature");
  });

  it("uses the shop's model and sends fallbacks only where supported", async () => {
    const ok = async () => ({
      model: "x",
      stop_reason: "end_turn",
      usage,
      parsed_output: { description_html: "<p>a</p>", seo_title: "a", seo_description: "a", image_alts: [], tags: [] },
    });
    const sonnet = fakeClient(ok);
    await generateListing(product, { ...DEFAULT_SETTINGS, model: "claude-sonnet-5-5" }, { client: sonnet.client, config });
    const p1 = sonnet.spy.mock.calls[0][0] as Record<string, unknown>;
    expect(p1.model).toBe("claude-sonnet-5-5");
    expect(p1.fallbacks).toBe("default");

    const haiku = fakeClient(ok);
    await generateListing(product, { ...DEFAULT_SETTINGS, model: "claude-haiku-5-5" }, { client: haiku.client, config });
    const p2 = haiku.spy.mock.calls[0][0] as Record<string, unknown>;
    expect(p2.model).toBe("claude-haiku-5-5");
    expect(p2).not.toHaveProperty("fallbacks");
    expect(p2).not.toHaveProperty("betas");
  });

  it("test mode returns a placeholder draft without an API key or a call", async () => {
    const result = await generateListing(product, DEFAULT_SETTINGS, {
      config: { ...config, apiKey: undefined, mock: true },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.usage).toMatchObject({ model: "mock", inputTokens: 0, outputTokens: 0 });
    expect(result.draft.imageAlts.map((a) => a.mediaId)).toEqual(product.mediaIds);
    expect(result.draft.seoTitle).toContain("Linen shirt");
    expect(result.warnings[0]).toMatch(/Test mode/);
  });

  it("checks stop_reason before reading output", async () => {
    const { client } = fakeClient(async () => ({
      model: "claude-opus-5-5",
      stop_reason: "refusal",
      usage,
      parsed_output: null,
    }));
    const result = await generateListing(product, DEFAULT_SETTINGS, { client, config });
    expect(result).toMatchObject({ ok: false, code: "refused" });
  });

  it("maps a timeout to a friendly error", async () => {
    const { client } = fakeClient(async () => {
      throw new Anthropic.APIConnectionTimeoutError();
    });
    const result = await generateListing(product, DEFAULT_SETTINGS, { client, config });
    expect(result).toMatchObject({ ok: false, code: "timeout" });
  });

  it("maps an invalid structured output to invalid_output", async () => {
    const { client } = fakeClient(async () => {
      throw new Anthropic.AnthropicError("Failed to parse structured output: bad");
    });
    const result = await generateListing(product, DEFAULT_SETTINGS, { client, config });
    expect(result).toMatchObject({ ok: false, code: "invalid_output" });
  });

  it("refuses to run without an API key or without images", async () => {
    expect(
      await generateListing(product, DEFAULT_SETTINGS, { config: { ...config, apiKey: undefined } }),
    ).toMatchObject({ ok: false, code: "not_configured" });

    const { client, spy } = fakeClient(async () => ({}));
    expect(
      await generateListing({ ...product, imageUrls: [], mediaIds: [] }, DEFAULT_SETTINGS, { client, config }),
    ).toMatchObject({ ok: false, code: "no_images" });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("prompt", () => {
  it("labels each image and caps the count", () => {
    const urls = Array.from({ length: MAX_IMAGES + 3 }, (_, i) => `https://cdn.shopify.com/${i}.jpg`);
    const blocks = buildUserContent({ ...product, imageUrls: urls });
    const images = blocks.filter((b) => b.type === "image");
    expect(images).toHaveLength(MAX_IMAGES);
    expect(blocks[0]).toEqual({ type: "text", text: "Image 1:" });
  });

  it("sends only product data", () => {
    const text = JSON.stringify(buildUserContent(product));
    expect(text).toContain("Linen shirt");
    expect(text).not.toMatch(/myshopify|@/);
  });

  it("applies settings to the system prompt", () => {
    const prompt = buildSystemPrompt({
      language: "ru",
      tone: "premium",
      length: "short",
      bannedWords: ["cheap"],
      model: "default",
    });
    expect(prompt).toContain("language: ru");
    expect(prompt).toContain("No exclamation marks");
    expect(prompt).toContain("cheap");
  });
});
