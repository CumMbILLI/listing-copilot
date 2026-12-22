// Calls Claude to generate listing content. Server-only.

import { mockListingOutput } from "./mock";
import { MOCK_MODEL, supportsServerFallback } from "./models";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";

import { getClaudeConfig, type ClaudeConfig } from "./config.server";
import { ListingOutputSchema, normalizeListing, type ListingDraft } from "./listing-schema";
import {
  MAX_IMAGES,
  buildSystemPrompt,
  buildUserContent,
  type GenerationSettings,
  type ProductInput,
} from "./prompt";

export type GenerationErrorCode =
  | "not_configured"
  | "no_images"
  | "timeout"
  | "rate_limited"
  | "overloaded"
  | "auth"
  | "billing"
  | "bad_request"
  | "connection"
  | "refused"
  | "truncated"
  | "invalid_output"
  | "daily_limit"
  | "unknown";

export interface GenerationUsage {
  /** Model that produced the answer (differs from the requested one after a fallback). */
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
}

export type GenerationResult =
  | {
      ok: true;
      draft: ListingDraft;
      warnings: string[];
      usage: GenerationUsage;
      durationMs: number;
    }
  | {
      ok: false;
      code: GenerationErrorCode;
      message: string;
      usage?: GenerationUsage;
      durationMs: number;
    };

/** Minimal surface we use, so tests can pass a fake. */
export type ClaudeClient = Pick<Anthropic, "beta">;

let sharedClient: { key: string; client: Anthropic } | null = null;

function getClient(config: ClaudeConfig): Anthropic {
  if (!sharedClient || sharedClient.key !== config.apiKey) {
    sharedClient = {
      key: config.apiKey!,
      client: new Anthropic({
        apiKey: config.apiKey,
        timeout: config.timeoutMs,
        maxRetries: config.maxRetries,
      }),
    };
  }
  return sharedClient.client;
}

export async function generateListing(
  product: ProductInput & { mediaIds: string[] },
  settings: GenerationSettings,
  deps: { client?: ClaudeClient; config?: ClaudeConfig } = {},
): Promise<GenerationResult> {
  const started = Date.now();
  const config = deps.config ?? getClaudeConfig();
  const fail = (code: GenerationErrorCode, message: string, usage?: GenerationUsage) =>
    ({ ok: false, code, message, usage, durationMs: Date.now() - started }) as const;

  const model = settings.model && settings.model !== "default" ? settings.model : config.model;

  if (product.imageUrls.length === 0) {
    return fail("no_images", "Add at least one product image first: generation works from photos.");
  }

  // Test mode: no API call, no cost. A real client passed in (tests) always wins.
  if (config.mock && !deps.client) {
    const { draft, warnings } = normalizeListing(mockListingOutput(product), {
      mediaIds: product.mediaIds.slice(0, MAX_IMAGES),
      bannedWords: settings.bannedWords,
    });
    warnings.unshift("Test mode (CLAUDE_MOCK=1): this is placeholder text, Claude was not called.");
    await new Promise((r) => setTimeout(r, 400));
    return {
      ok: true,
      draft,
      warnings,
      usage: { model: MOCK_MODEL, inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 },
      durationMs: Date.now() - started,
    };
  }

  if (!deps.client && !config.apiKey) {
    return fail(
      "not_configured",
      "Claude API key is missing. Add ANTHROPIC_API_KEY to the server's .env file and restart the app.",
    );
  }
  const client = deps.client ?? getClient(config);
  const mediaIds = product.mediaIds.slice(0, MAX_IMAGES);

  try {
    const response = await client.beta.messages.parse({
      model,
      max_tokens: 16000,
      // Opus 5.5 always thinks adaptively; effort controls how much.
      thinking: { type: "adaptive" },
      output_config: {
        effort: config.effort,
        format: betaZodOutputFormat(ListingOutputSchema),
      },
      // If a safety classifier declines, the API retries on a recommended model.
      // Only some models accept `fallbacks` (not Claude Haiku 5.5).
      ...(supportsServerFallback(model)
        ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }
        : {}),
      system: buildSystemPrompt(settings),
      messages: [{ role: "user", content: buildUserContent(product) }],
    });

    const usage: GenerationUsage = {
      model: response.model,
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
      cacheReadInputTokens: response.usage.cache_read_input_tokens ?? 0,
      cacheCreationInputTokens: response.usage.cache_creation_input_tokens ?? 0,
    };

    // Always check stop_reason before reading content.
    if (response.stop_reason === "refusal") {
      return fail(
        "refused",
        "Claude declined to describe this product. Check the photos and product data, or write this listing manually.",
        usage,
      );
    }
    if (response.stop_reason === "max_tokens") {
      return fail("truncated", "The answer was cut off before it was complete. Try again.", usage);
    }
    if (!response.parsed_output) {
      return fail("invalid_output", "Claude's answer didn't match the expected format. Try again.", usage);
    }

    const { draft, warnings } = normalizeListing(response.parsed_output, {
      mediaIds,
      bannedWords: settings.bannedWords,
    });
    if (product.imageUrls.length > MAX_IMAGES) {
      warnings.push(`Only the first ${MAX_IMAGES} images were used.`);
    }

    return { ok: true, draft, warnings, usage, durationMs: Date.now() - started };
  } catch (error) {
    return mapError(error, fail);
  }
}

function mapError(
  error: unknown,
  fail: (code: GenerationErrorCode, message: string) => GenerationResult,
): GenerationResult {
  // Most specific first: timeout is a subclass of connection error,
  // and every status error is a subclass of APIError.
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return fail("timeout", "Claude took too long to answer. Try again in a moment.");
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return fail("connection", "Couldn't reach the Claude API. Check the server's internet connection.");
  }
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return fail("auth", "The Claude API key was rejected. Check ANTHROPIC_API_KEY in .env.");
  }
  if (error instanceof Anthropic.RateLimitError) {
    return fail("rate_limited", "Too many requests to Claude right now. Wait a minute and try again.");
  }
  if (error instanceof Anthropic.OverloadedError) {
    return fail("overloaded", "Claude is temporarily overloaded. Try again in a few minutes.");
  }
  if (error instanceof Anthropic.APIError) {
    if (error.status === 402 || error.type === "billing_error") {
      return fail("billing", "The Claude account has no credits left. Top up in the Claude Console.");
    }
    if (error instanceof Anthropic.BadRequestError) {
      // Typical cause here: an image URL Claude couldn't fetch, or an oversized image.
      console.error("Claude bad request:", error.message);
      return fail("bad_request", "Claude rejected the request (often an image it couldn't load). Check the product images.");
    }
    console.error("Claude API error:", error.status, error.message);
    return fail("unknown", "The Claude API returned an error. Try again.");
  }
  // parse() raises a plain AnthropicError (not an APIError) when the reply
  // isn't valid JSON or doesn't match the Zod schema.
  if (
    error instanceof Anthropic.AnthropicError &&
    error.message.startsWith("Failed to parse structured output")
  ) {
    return fail("invalid_output", "Claude's answer didn't match the expected format. Try again.");
  }
  console.error("Unexpected generation error:", error);
  return fail("unknown", "Something went wrong while generating. Try again.");
}
