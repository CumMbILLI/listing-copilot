// Pure helpers for history and rollback. No DB or Shopify access.

import type { ListingSnapshot, SaveField } from "./save-listing.server";

export interface CurrentValues {
  descriptionHtml: string;
  seo: { title: string | null; description: string | null };
  tags: string[];
  images: Array<{ id: string; alt: string | null }>;
}

/** Reads the current values of the same fields a snapshot covers. */
export function snapshotOf(current: CurrentValues, like: ListingSnapshot): ListingSnapshot {
  const out: ListingSnapshot = {};
  if (like.descriptionHtml !== undefined) out.descriptionHtml = current.descriptionHtml;
  if (like.seoTitle !== undefined) out.seoTitle = current.seo.title;
  if (like.seoDescription !== undefined) out.seoDescription = current.seo.description;
  if (like.tags !== undefined) out.tags = current.tags;
  if (like.imageAlts !== undefined) {
    const altById = new Map(current.images.map((i) => [i.id, i.alt]));
    out.imageAlts = like.imageAlts.map((a) => ({ mediaId: a.mediaId, alt: altById.get(a.mediaId) ?? null }));
  }
  return out;
}

// Shopify may re-serialize HTML and reorder tags, so compare loosely.
const normText = (v: string | null | undefined) => (v ?? "").replace(/\s+/g, " ").trim();
const normHtml = (v: string | null | undefined) => normText(v).replace(/>\s+</g, "><").replace(/\s*\/>/g, ">");
const normTags = (v: string[] | undefined) =>
  [...(v ?? [])].map((t) => t.trim().toLowerCase()).sort().join(",");

/**
 * Fields whose current value no longer matches what we wrote. Reverting those
 * would overwrite someone's later edit, so the merchant has to confirm.
 */
export function detectConflicts(current: ListingSnapshot, written: ListingSnapshot): SaveField[] {
  const conflicts: SaveField[] = [];
  if (written.descriptionHtml !== undefined && normHtml(current.descriptionHtml) !== normHtml(written.descriptionHtml))
    conflicts.push("description");
  if (written.seoTitle !== undefined && normText(current.seoTitle) !== normText(written.seoTitle))
    conflicts.push("seoTitle");
  if (written.seoDescription !== undefined && normText(current.seoDescription) !== normText(written.seoDescription))
    conflicts.push("seoDescription");
  if (written.tags !== undefined && normTags(current.tags) !== normTags(written.tags)) conflicts.push("tags");
  if (written.imageAlts !== undefined) {
    const now = new Map((current.imageAlts ?? []).map((a) => [a.mediaId, normText(a.alt)]));
    if (written.imageAlts.some((a) => now.get(a.mediaId) !== normText(a.alt))) conflicts.push("imageAlts");
  }
  return conflicts;
}

/** Images that were deleted from the product since the save can't be reverted. */
export function dropMissingImages(snapshot: ListingSnapshot, imageIds: Set<string>): ListingSnapshot {
  if (!snapshot.imageAlts) return snapshot;
  const imageAlts = snapshot.imageAlts.filter((a) => imageIds.has(a.mediaId));
  const rest = { ...snapshot };
  delete rest.imageAlts;
  return imageAlts.length > 0 ? { ...rest, imageAlts } : rest;
}

export function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}
