// Pure helpers that decide which listing content is missing.
// Kept free of Shopify/React imports so they are easy to unit-test.

export type GapFilter = "all" | "description" | "alt" | "seo";

export const GAP_FILTERS: GapFilter[] = ["all", "description", "alt", "seo"];

export interface ProductContentSnapshot {
  /** Plain-text description (may be truncated); empty string when missing. */
  description: string;
  seo: { title: string | null; description: string | null };
  /** Alt text of each image; null or "" means missing. */
  imageAlts: Array<string | null>;
}

export interface ContentGaps {
  description: boolean;
  alt: boolean;
  seo: boolean;
}

const isBlank = (value: string | null | undefined) =>
  value === null || value === undefined || value.trim() === "";

export function getContentGaps(product: ProductContentSnapshot): ContentGaps {
  return {
    description: isBlank(product.description),
    // A product without images has nothing to describe, so it is not a gap.
    alt: product.imageAlts.some(isBlank),
    // Shopify falls back to title/description when SEO fields are empty,
    // but we treat either empty field as "SEO not filled in".
    seo: isBlank(product.seo.title) || isBlank(product.seo.description),
  };
}

export function matchesFilter(gaps: ContentGaps, filter: GapFilter): boolean {
  if (filter === "all") return true;
  return gaps[filter];
}

export function parseGapFilter(value: string | null): GapFilter {
  return GAP_FILTERS.includes(value as GapFilter)
    ? (value as GapFilter)
    : "all";
}
