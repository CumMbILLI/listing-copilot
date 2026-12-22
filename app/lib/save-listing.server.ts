// Saves merchant-approved listing content to Shopify. Server-only.
//
// Everything coming from the browser is re-validated here: field lengths,
// HTML (sanitized again), and that each image actually belongs to the product.

import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import { z } from "zod";

import { SEO_DESCRIPTION_MAX, SEO_TITLE_MAX, sanitizeDescriptionHtml } from "./ai/listing-schema";
import type { ProductDetail } from "./products.server";

// Shopify's own limits (fileUpdate rejects longer alt; tags are capped per product).
export const SHOPIFY_ALT_MAX = 512;
const SHOPIFY_TAG_MAX = 255;
const SHOPIFY_TAGS_MAX = 250;

const UPDATE_PRODUCT_MUTATION = `#graphql
  mutation UpdateListingContent($product: ProductUpdateInput!) {
    productUpdate(product: $product) {
      product {
        id
        descriptionHtml
        seo { title description }
        tags
      }
      userErrors { field message }
    }
  }`;

const UPDATE_ALTS_MUTATION = `#graphql
  mutation UpdateImageAlts($files: [FileUpdateInput!]!) {
    fileUpdate(files: $files) {
      files { id alt }
      userErrors { field message code }
    }
  }`;

/** What the browser sends: only the fields the merchant ticked. */
export const SaveRequestSchema = z.object({
  descriptionHtml: z.string().optional(),
  seoTitle: z.string().optional(),
  seoDescription: z.string().optional(),
  tags: z.array(z.string()).optional(),
  imageAlts: z.array(z.object({ mediaId: z.string(), alt: z.string() })).optional(),
});
export type SaveRequest = z.infer<typeof SaveRequestSchema>;

export type SaveField = "description" | "seoTitle" | "seoDescription" | "tags" | "imageAlts";

export interface FieldError {
  field: SaveField;
  message: string;
}

/** Snapshot of the saved fields before the change (used for history and rollback in stage 4). */
export interface ListingSnapshot {
  descriptionHtml?: string;
  seoTitle?: string | null;
  seoDescription?: string | null;
  tags?: string[];
  imageAlts?: Array<{ mediaId: string; alt: string | null }>;
}

export type SaveResult =
  | { ok: true; saved: SaveField[]; before: ListingSnapshot; after: ListingSnapshot }
  | {
      ok: false;
      saved: SaveField[];
      errors: FieldError[];
      before: ListingSnapshot;
      after: ListingSnapshot;
    };

export function normalizeTagsInput(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const tag = raw.replace(/,/g, " ").replace(/\s+/g, " ").trim();
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out;
}

/** Validates and cleans a save request. Pure, so it is easy to test. */
export function prepareSave(
  request: SaveRequest,
  product: Pick<ProductDetail, "images">,
): { clean: SaveRequest; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const clean: SaveRequest = {};

  if (request.descriptionHtml !== undefined) {
    clean.descriptionHtml = sanitizeDescriptionHtml(request.descriptionHtml);
  }

  if (request.seoTitle !== undefined) {
    const value = request.seoTitle.trim();
    if (!value) errors.push({ field: "seoTitle", message: "SEO title can't be empty." });
    else if (value.length > SEO_TITLE_MAX)
      errors.push({ field: "seoTitle", message: `SEO title must be ${SEO_TITLE_MAX} characters or fewer.` });
    else clean.seoTitle = value;
  }

  if (request.seoDescription !== undefined) {
    const value = request.seoDescription.trim();
    if (!value) errors.push({ field: "seoDescription", message: "SEO description can't be empty." });
    else if (value.length > SEO_DESCRIPTION_MAX)
      errors.push({
        field: "seoDescription",
        message: `SEO description must be ${SEO_DESCRIPTION_MAX} characters or fewer.`,
      });
    else clean.seoDescription = value;
  }

  if (request.tags !== undefined) {
    const tags = normalizeTagsInput(request.tags);
    if (tags.some((t) => t.length > SHOPIFY_TAG_MAX))
      errors.push({ field: "tags", message: `Each tag must be ${SHOPIFY_TAG_MAX} characters or fewer.` });
    else if (tags.length > SHOPIFY_TAGS_MAX)
      errors.push({ field: "tags", message: `A product can have at most ${SHOPIFY_TAGS_MAX} tags.` });
    else clean.tags = tags;
  }

  if (request.imageAlts !== undefined) {
    // Only allow images of this product, so a forged request can't edit other store files.
    const productMediaIds = new Set(product.images.map((i) => i.id));
    const alts = request.imageAlts.map((a) => ({ mediaId: a.mediaId, alt: a.alt.trim() }));
    if (alts.some((a) => !productMediaIds.has(a.mediaId)))
      errors.push({ field: "imageAlts", message: "Some images don't belong to this product." });
    else if (alts.some((a) => a.alt.length > SHOPIFY_ALT_MAX))
      errors.push({ field: "imageAlts", message: `Alt text must be ${SHOPIFY_ALT_MAX} characters or fewer.` });
    else if (alts.length > 0) clean.imageAlts = alts;
  }

  return { clean, errors };
}

export function snapshotBefore(product: ProductDetail, clean: SaveRequest): ListingSnapshot {
  const before: ListingSnapshot = {};
  if (clean.descriptionHtml !== undefined) before.descriptionHtml = product.descriptionHtml;
  if (clean.seoTitle !== undefined) before.seoTitle = product.seo.title;
  if (clean.seoDescription !== undefined) before.seoDescription = product.seo.description;
  if (clean.tags !== undefined) before.tags = product.tags;
  if (clean.imageAlts !== undefined) {
    const altById = new Map(product.images.map((i) => [i.id, i.alt]));
    before.imageAlts = clean.imageAlts.map((a) => ({ mediaId: a.mediaId, alt: altById.get(a.mediaId) ?? null }));
  }
  return before;
}

interface UserError {
  field?: string[] | null;
  message: string;
}

async function runMutation<T>(admin: AdminApiContext, query: string, variables: Record<string, unknown>) {
  const response = await admin.graphql(query, { variables });
  const json = (await response.json()) as { data?: T; errors?: Array<{ message: string }> };
  if (json.errors?.length || !json.data) {
    throw new Error(json.errors?.map((e) => e.message).join("; ") ?? "No data returned");
  }
  return json.data;
}

export interface WriteResult {
  saved: SaveField[];
  errors: FieldError[];
}

/**
 * Writes a snapshot to Shopify as-is (no validation: used for both saving and
 * reverting). Product fields (description, SEO, tags) go in one productUpdate;
 * alt texts go through fileUpdate. If one call fails, the other's result is
 * still reported, so the merchant knows exactly what was written.
 */
export async function writeSnapshot(
  admin: AdminApiContext,
  product: Pick<ProductDetail, "id" | "seo">,
  snapshot: ListingSnapshot,
): Promise<WriteResult> {
  const saved: SaveField[] = [];
  const errors: FieldError[] = [];

  const productFields: SaveField[] = [];
  const input: Record<string, unknown> = { id: product.id };
  if (snapshot.descriptionHtml !== undefined) {
    input.descriptionHtml = snapshot.descriptionHtml;
    productFields.push("description");
  }
  if (snapshot.seoTitle !== undefined || snapshot.seoDescription !== undefined) {
    // Send both SEO values so the one not being changed is kept as it is.
    input.seo = {
      title: snapshot.seoTitle !== undefined ? snapshot.seoTitle : product.seo.title,
      description:
        snapshot.seoDescription !== undefined ? snapshot.seoDescription : product.seo.description,
    };
    if (snapshot.seoTitle !== undefined) productFields.push("seoTitle");
    if (snapshot.seoDescription !== undefined) productFields.push("seoDescription");
  }
  if (snapshot.tags !== undefined) {
    input.tags = snapshot.tags;
    productFields.push("tags");
  }

  if (productFields.length > 0) {
    try {
      const data = await runMutation<{ productUpdate: { userErrors: UserError[] } }>(
        admin,
        UPDATE_PRODUCT_MUTATION,
        { product: input },
      );
      const userErrors = data.productUpdate.userErrors;
      if (userErrors.length > 0) {
        for (const field of productFields) {
          errors.push({ field, message: userErrors.map((e) => e.message).join("; ") });
        }
      } else {
        saved.push(...productFields);
      }
    } catch (error) {
      console.error("productUpdate failed:", error);
      for (const field of productFields) {
        errors.push({ field, message: "Shopify didn't accept the update. Try again." });
      }
    }
  }

  if (snapshot.imageAlts && snapshot.imageAlts.length > 0) {
    try {
      const data = await runMutation<{ fileUpdate: { userErrors: UserError[] } }>(
        admin,
        UPDATE_ALTS_MUTATION,
        // An empty string clears alt text (used when reverting to "no alt").
        { files: snapshot.imageAlts.map((a) => ({ id: a.mediaId, alt: a.alt ?? "" })) },
      );
      const userErrors = data.fileUpdate.userErrors;
      if (userErrors.length > 0) {
        errors.push({ field: "imageAlts", message: userErrors.map((e) => e.message).join("; ") });
      } else {
        saved.push("imageAlts");
      }
    } catch (error) {
      console.error("fileUpdate failed:", error);
      errors.push({ field: "imageAlts", message: "Shopify didn't accept the alt text update. Try again." });
    }
  }

  return { saved, errors };
}

const SNAPSHOT_KEY: Record<SaveField, keyof ListingSnapshot> = {
  description: "descriptionHtml",
  seoTitle: "seoTitle",
  seoDescription: "seoDescription",
  tags: "tags",
  imageAlts: "imageAlts",
};

/** Keeps only the snapshot entries for the given fields. */
export function pickFields(snapshot: ListingSnapshot, fields: SaveField[]): ListingSnapshot {
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    const key = SNAPSHOT_KEY[field];
    if (snapshot[key] !== undefined) out[key] = snapshot[key];
  }
  return out as ListingSnapshot;
}

/** Validates the merchant's request, then writes it. */
export async function saveListing(
  admin: AdminApiContext,
  product: ProductDetail,
  request: SaveRequest,
): Promise<SaveResult> {
  const { clean, errors } = prepareSave(request, product);
  const before = snapshotBefore(product, clean);
  const after: ListingSnapshot = { ...clean };

  // Validation errors block the whole save: partial input is usually a mistake.
  if (errors.length > 0) return { ok: false, saved: [], errors, before: {}, after: {} };

  const written = await writeSnapshot(admin, product, after);
  // History only records what actually reached Shopify.
  const result = {
    saved: written.saved,
    before: pickFields(before, written.saved),
    after: pickFields(after, written.saved),
  };
  return written.errors.length > 0
    ? { ok: false, errors: written.errors, ...result }
    : { ok: true, ...result };
}
