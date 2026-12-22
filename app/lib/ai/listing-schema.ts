// Shape of what Claude returns, plus the post-processing that enforces our rules.
//
// Two layers on purpose:
// 1. `ListingOutputSchema` is sent to the API as structured output. Structured outputs
//    don't support maxLength, so lengths are stated in descriptions only.
// 2. `normalizeListing` enforces lengths, sanitizes HTML, maps alt texts back to
//    Shopify media IDs and reports anything it had to fix as warnings.

import { z } from "zod";
import sanitizeHtml from "sanitize-html";

import {
  ALT_TEXT_MAX,
  SEO_DESCRIPTION_MAX,
  SEO_TITLE_MAX,
  TAG_MAX_LENGTH,
  TAGS_MAX,
} from "./listing-limits";

export {
  ALT_TEXT_MAX,
  SEO_DESCRIPTION_MAX,
  SEO_TITLE_MAX,
  TAG_MAX_LENGTH,
  TAGS_MAX,
} from "./listing-limits";

export const ListingOutputSchema = z.object({
  description_html: z
    .string()
    .describe(
      "Product description as simple HTML. Allowed tags: p, ul, ol, li, strong, em, br, h3. No inline styles, links, images or scripts.",
    ),
  seo_title: z
    .string()
    .describe(`SEO page title, at most ${SEO_TITLE_MAX} characters.`),
  seo_description: z
    .string()
    .describe(`SEO meta description, at most ${SEO_DESCRIPTION_MAX} characters.`),
  image_alts: z
    .array(
      z.object({
        image_number: z
          .number()
          .int()
          .describe("The number from the 'Image N' label before the image."),
        alt: z
          .string()
          .describe(`Alt text for that image, at most ${ALT_TEXT_MAX} characters.`),
      }),
    )
    .describe("Exactly one entry per provided image."),
  tags: z
    .array(z.string())
    .describe(`Up to ${TAGS_MAX} short, lowercase product tags.`),
});

export type ListingOutput = z.infer<typeof ListingOutputSchema>;

export interface ListingDraft {
  descriptionHtml: string;
  seoTitle: string;
  seoDescription: string;
  /** Keyed by Shopify media ID. */
  imageAlts: Array<{ mediaId: string; alt: string }>;
  tags: string[];
}

export interface NormalizeResult {
  draft: ListingDraft;
  warnings: string[];
}

const ALLOWED_TAGS = ["p", "ul", "ol", "li", "strong", "em", "br", "h3"];

export function sanitizeDescriptionHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {},
    // Drop the content of dangerous elements, not just the tags.
    nonTextTags: ["script", "style", "textarea", "noscript", "iframe"],
  }).trim();
}

/** Cut at the last word boundary that fits, without a dangling separator. */
export function truncateAtWord(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const slice = clean.slice(0, max + 1);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace > max * 0.6 ? slice.slice(0, lastSpace) : clean.slice(0, max);
  return cut.replace(/[\s,;:.\-–—|]+$/u, "");
}

function normalizeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    // Shopify splits tags on commas, so a comma inside a tag would create two.
    const tag = raw.replace(/,/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
    if (!tag || tag.length > TAG_MAX_LENGTH || seen.has(tag)) continue;
    seen.add(tag);
    result.push(tag);
    if (result.length === TAGS_MAX) break;
  }
  return result;
}

function findBannedWords(text: string, banned: string[]): string[] {
  const lower = text.toLowerCase();
  return banned.filter((word) => {
    const w = word.trim().toLowerCase();
    return w.length > 0 && lower.includes(w);
  });
}

export function normalizeListing(
  output: ListingOutput,
  options: { mediaIds: string[]; bannedWords: string[] },
): NormalizeResult {
  const warnings: string[] = [];

  const descriptionHtml = sanitizeDescriptionHtml(output.description_html);
  // Compare against the same HTML re-serialized without filtering, so harmless
  // formatting differences (e.g. `<br/>` vs `<br />`) don't count as removals.
  // This unfiltered copy is only compared, never returned or rendered.
  const reserialized = sanitizeHtml(output.description_html, {
    allowedTags: false,
    allowedAttributes: false,
    allowVulnerableTags: true,
  }).trim();
  if (descriptionHtml !== reserialized) {
    warnings.push("Unsupported HTML was removed from the description.");
  }
  if (!descriptionHtml) warnings.push("The generated description is empty.");

  const seoTitle = truncateAtWord(output.seo_title, SEO_TITLE_MAX);
  if (seoTitle.length < output.seo_title.trim().length) {
    warnings.push(`SEO title was shortened to ${SEO_TITLE_MAX} characters.`);
  }

  const seoDescription = truncateAtWord(output.seo_description, SEO_DESCRIPTION_MAX);
  if (seoDescription.length < output.seo_description.trim().length) {
    warnings.push(`SEO description was shortened to ${SEO_DESCRIPTION_MAX} characters.`);
  }

  // Map "Image N" back to media IDs; ignore numbers we never sent.
  const altByNumber = new Map<number, string>();
  for (const { image_number, alt } of output.image_alts) {
    if (image_number >= 1 && image_number <= options.mediaIds.length) {
      altByNumber.set(image_number, truncateAtWord(alt, ALT_TEXT_MAX));
    }
  }
  const imageAlts = options.mediaIds.flatMap((mediaId, index) => {
    const alt = altByNumber.get(index + 1);
    return alt ? [{ mediaId, alt }] : [];
  });
  if (imageAlts.length < options.mediaIds.length) {
    warnings.push(
      `Alt text was generated for ${imageAlts.length} of ${options.mediaIds.length} images.`,
    );
  }

  const tags = normalizeTags(output.tags);

  const banned = findBannedWords(
    [descriptionHtml, seoTitle, seoDescription, ...imageAlts.map((a) => a.alt), ...tags].join(" "),
    options.bannedWords,
  );
  if (banned.length > 0) {
    warnings.push(`Contains words from your blocked list: ${banned.join(", ")}.`);
  }

  return {
    draft: { descriptionHtml, seoTitle, seoDescription, imageAlts, tags },
    warnings,
  };
}
