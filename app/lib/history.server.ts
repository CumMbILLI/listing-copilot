// Persists generations and listing changes, and reverts saved changes. Server-only.

import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";

import db from "../db.server";
import type { GenerationResult } from "./ai/generate.server";
import { getProduct } from "./products.server";
import { writeSnapshot, type FieldError, type ListingSnapshot, type SaveField } from "./save-listing.server";
import { detectConflicts, dropMissingImages, parseJson, snapshotOf } from "./history";

export async function recordGeneration(
  shop: string,
  product: { id: string; title: string },
  result: GenerationResult,
  options: { source?: "single" | "bulk"; bulkJobId?: string } = {},
): Promise<string> {
  const usage = result.usage;
  const row = await db.generation.create({
    data: {
      shop,
      productId: product.id,
      productTitle: product.title,
      status: result.ok ? "succeeded" : "failed",
      errorCode: result.ok ? null : result.code,
      model: usage?.model ?? null,
      inputTokens: usage?.inputTokens ?? 0,
      outputTokens: usage?.outputTokens ?? 0,
      cacheReadInputTokens: usage?.cacheReadInputTokens ?? 0,
      cacheCreationInputTokens: usage?.cacheCreationInputTokens ?? 0,
      durationMs: result.durationMs,
      draft: result.ok ? JSON.stringify(result.draft) : null,
      warnings: JSON.stringify(result.ok ? result.warnings : []),
      source: options.source ?? "single",
      bulkJobId: options.bulkJobId ?? null,
    },
    select: { id: true },
  });
  return row.id;
}

export async function recordChange(input: {
  shop: string;
  product: { id: string; title: string };
  kind: "save" | "revert";
  generationId?: string | null;
  revertOfId?: string | null;
  fields: SaveField[];
  before: ListingSnapshot;
  after: ListingSnapshot;
}) {
  // Only link to a generation that belongs to this shop and product.
  const generationId = input.generationId
    ? ((
        await db.generation.findFirst({
          where: { id: input.generationId, shop: input.shop, productId: input.product.id },
          select: { id: true },
        })
      )?.id ?? null)
    : null;

  return db.listingChange.create({
    data: {
      shop: input.shop,
      productId: input.product.id,
      productTitle: input.product.title,
      kind: input.kind,
      generationId,
      revertOfId: input.revertOfId ?? null,
      fields: JSON.stringify(input.fields),
      before: JSON.stringify(input.before),
      after: JSON.stringify(input.after),
    },
  });
}

export type RevertResult =
  | { ok: true; reverted: SaveField[] }
  | { ok: false; reason: "not_found" | "already_reverted" | "product_missing"; message: string }
  | { ok: false; reason: "conflict"; conflicts: SaveField[]; message: string }
  | { ok: false; reason: "write_failed"; reverted: SaveField[]; errors: FieldError[]; message: string };

/**
 * Restores the values from before a save. If a field changed since (edited in
 * Shopify admin or saved again), the revert stops and reports the conflict
 * unless `force` is set.
 */
export async function revertChange(
  admin: AdminApiContext,
  shop: string,
  changeId: string,
  { force = false }: { force?: boolean } = {},
): Promise<RevertResult> {
  // Scoped by shop: a shop can never revert another shop's change.
  const change = await db.listingChange.findFirst({ where: { id: changeId, shop, kind: "save" } });
  if (!change) return { ok: false, reason: "not_found", message: "This change wasn't found." };
  if (change.revertedAt) {
    return { ok: false, reason: "already_reverted", message: "This change has already been reverted." };
  }

  const product = await getProduct(admin, change.productId);
  if (!product) {
    return { ok: false, reason: "product_missing", message: "The product no longer exists in Shopify." };
  }

  const imageIds = new Set(product.images.map((i) => i.id));
  const written = dropMissingImages(parseJson<ListingSnapshot>(change.after, {}), imageIds);
  const restore = dropMissingImages(parseJson<ListingSnapshot>(change.before, {}), imageIds);

  const current = snapshotOf(product, written);
  const conflicts = detectConflicts(current, written);
  if (conflicts.length > 0 && !force) {
    return {
      ok: false,
      reason: "conflict",
      conflicts,
      message: "Some fields were changed after this save. Reverting will overwrite those changes.",
    };
  }

  const result = await writeSnapshot(admin, product, restore);
  if (result.saved.length > 0) {
    await db.$transaction([
      db.listingChange.create({
        data: {
          shop,
          productId: product.id,
          productTitle: product.title,
          kind: "revert",
          revertOfId: change.id,
          fields: JSON.stringify(result.saved),
          before: JSON.stringify(current),
          after: JSON.stringify(restore),
        },
      }),
      db.listingChange.update({ where: { id: change.id }, data: { revertedAt: new Date() } }),
    ]);
  }

  if (result.errors.length > 0) {
    return {
      ok: false,
      reason: "write_failed",
      reverted: result.saved,
      errors: result.errors,
      message: "Some fields couldn't be reverted.",
    };
  }
  return { ok: true, reverted: result.saved };
}

const PAGE_SIZE = 25;

export async function listHistory(shop: string, page: number) {
  const skip = Math.max(0, page - 1) * PAGE_SIZE;
  const [rows, total] = await Promise.all([
    db.generation.findMany({
      where: { shop },
      orderBy: { createdAt: "desc" },
      skip,
      take: PAGE_SIZE,
      include: {
        changes: { where: { kind: "save" }, orderBy: { createdAt: "desc" } },
      },
    }),
    db.generation.count({ where: { shop } }),
  ]);

  return {
    total,
    page,
    hasNext: skip + rows.length < total,
    rows: rows.map((g) => ({
      id: g.id,
      createdAt: g.createdAt.toISOString(),
      productId: g.productId,
      productTitle: g.productTitle,
      status: g.status as "succeeded" | "failed",
      errorCode: g.errorCode,
      model: g.model,
      inputTokens: g.inputTokens,
      outputTokens: g.outputTokens,
      changes: g.changes.map((c) => ({
        id: c.id,
        createdAt: c.createdAt.toISOString(),
        fields: parseJson<SaveField[]>(c.fields, []),
        revertedAt: c.revertedAt?.toISOString() ?? null,
      })),
    })),
  };
}
