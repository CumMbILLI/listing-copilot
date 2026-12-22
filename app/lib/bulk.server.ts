// Bulk generation: jobs stored in the database, processed by an in-process worker.
// Bulk runs only create drafts. Nothing is written to Shopify until the merchant
// reviews a draft on the product page and clicks Save.

import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";

import db from "../db.server";
import { unauthenticated } from "../shopify.server";
import { getProduct } from "./products.server";
import { generateForProduct } from "./listing-generation.server";
import { BULK_MAX_PRODUCTS, FATAL_CODES, finalStatus, type BulkJobStatus } from "./bulk";

const TITLES_QUERY = `#graphql
  query BulkProductTitles($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on Product {
        id
        title
      }
    }
  }`;

export type CreateJobResult =
  | { ok: true; jobId: string }
  | { ok: false; message: string };

export async function createBulkJob(
  admin: AdminApiContext,
  shop: string,
  productIds: string[],
): Promise<CreateJobResult> {
  const ids = [...new Set(productIds)].filter((id) => /^gid:\/\/shopify\/Product\/[1-9]\d*$/.test(id));
  if (ids.length === 0) return { ok: false, message: "Select at least one product." };
  if (ids.length > BULK_MAX_PRODUCTS) {
    return { ok: false, message: `Select at most ${BULK_MAX_PRODUCTS} products per run.` };
  }

  const active = await db.bulkJob.findFirst({
    where: { shop, status: { in: ["queued", "running", "cancelling"] } },
    select: { id: true },
  });
  if (active) {
    return { ok: false, message: "A bulk run is already in progress. Wait for it to finish or stop it." };
  }

  // Titles come from Shopify, not the browser. Unknown IDs come back as null and are dropped.
  const response = await admin.graphql(TITLES_QUERY, { variables: { ids } });
  const json = (await response.json()) as {
    data?: { nodes: Array<{ id?: string; title?: string } | null> };
  };
  const products = (json.data?.nodes ?? []).filter(
    (n): n is { id: string; title: string } => Boolean(n?.id && n.title !== undefined),
  );
  if (products.length === 0) return { ok: false, message: "None of the selected products were found." };

  const job = await db.bulkJob.create({
    data: {
      shop,
      items: {
        create: products.map((p, position) => ({ position, productId: p.id, productTitle: p.title })),
      },
    },
    select: { id: true },
  });
  ensureBulkWorker();
  return { ok: true, jobId: job.id };
}

/** Pending items stop at once; an item already being generated finishes first. */
export async function cancelBulkJob(shop: string, jobId: string): Promise<boolean> {
  const job = await db.bulkJob.findFirst({ where: { id: jobId, shop }, select: { status: true } });
  if (!job || !["queued", "running"].includes(job.status)) return false;

  await db.$transaction([
    db.bulkJobItem.updateMany({
      where: { jobId, status: "pending" },
      data: { status: "skipped", errorCode: "cancelled" },
    }),
    db.bulkJob.update({ where: { id: jobId }, data: { status: "cancelling" } }),
  ]);
  await finalizeIfDone(jobId);
  return true;
}

export async function finalizeIfDone(jobId: string) {
  const open = await db.bulkJobItem.count({ where: { jobId, status: { in: ["pending", "running"] } } });
  if (open > 0) return;
  const job = await db.bulkJob.findUnique({ where: { id: jobId }, select: { status: true } });
  if (!job) return;
  await db.bulkJob.updateMany({
    where: { id: jobId },
    data: { status: finalStatus(job.status as BulkJobStatus), finishedAt: new Date() },
  });
}

/** Ends a job early: every pending item is skipped with the given reason. */
async function stopJob(jobId: string, status: BulkJobStatus, reason: string) {
  await db.$transaction([
    db.bulkJobItem.updateMany({ where: { jobId, status: "pending" }, data: { status: "skipped", errorCode: reason } }),
    db.bulkJob.update({ where: { id: jobId }, data: { status, stopReason: reason } }),
  ]);
}

export interface WorkerDeps {
  getAdmin: (shop: string) => Promise<AdminApiContext>;
  generate: typeof generateForProduct;
  getProduct: typeof getProduct;
}

const defaultDeps: WorkerDeps = {
  getAdmin: async (shop) => (await unauthenticated.admin(shop)).admin,
  generate: generateForProduct,
  getProduct,
};

/**
 * Claims the next pending item (oldest job first) and processes it.
 * Returns false when there is nothing to do.
 */
export async function processNextItem(deps: WorkerDeps = defaultDeps): Promise<boolean> {
  const next = await db.bulkJobItem.findFirst({
    where: { status: "pending", job: { status: { in: ["queued", "running"] } } },
    orderBy: [{ job: { createdAt: "asc" } }, { position: "asc" }],
    include: { job: { select: { id: true, shop: true, status: true } } },
  });
  if (!next) return false;

  // Claim atomically so two worker loops never take the same item.
  const claimed = await db.bulkJobItem.updateMany({
    where: { id: next.id, status: "pending" },
    data: { status: "running" },
  });
  if (claimed.count === 0) return true;

  if (next.job.status === "queued") {
    await db.bulkJob.updateMany({
      where: { id: next.jobId, status: "queued" },
      data: { status: "running", startedAt: new Date() },
    });
  }

  const shop = next.job.shop;
  try {
    const admin = await deps.getAdmin(shop);
    const product = await deps.getProduct(admin, next.productId);
    if (!product) {
      await db.bulkJobItem.update({ where: { id: next.id }, data: { status: "failed", errorCode: "product_missing" } });
    } else {
      const { result, generationId } = await deps.generate(shop, product, {
        source: "bulk",
        bulkJobId: next.jobId,
      });
      if (!result.ok && result.code === "daily_limit") {
        await db.bulkJobItem.update({ where: { id: next.id }, data: { status: "skipped", errorCode: "daily_limit" } });
        await stopJob(next.jobId, "limit_reached", "daily_limit");
      } else {
        await db.bulkJobItem.update({
          where: { id: next.id },
          data: {
            status: result.ok ? "succeeded" : "failed",
            errorCode: result.ok ? null : result.code,
            generationId,
            productTitle: product.title,
          },
        });
        if (!result.ok && FATAL_CODES.includes(result.code)) {
          await stopJob(next.jobId, "failed", result.code);
        }
      }
    }
  } catch (error) {
    console.error("Bulk item failed:", error);
    // updateMany: the row may already be gone if the shop uninstalled meanwhile.
    await db.bulkJobItem.updateMany({ where: { id: next.id }, data: { status: "failed", errorCode: "unknown" } });
  }

  await finalizeIfDone(next.jobId);
  return true;
}

// ---- Worker lifecycle -------------------------------------------------------

// Two products at a time: fast enough for a store's selection, gentle on rate limits.
const CONCURRENCY = 2;
const PAUSE_BETWEEN_ITEMS_MS = 500;

interface WorkerState {
  loops: number;
  recovered: boolean;
}

declare global {
  // Survives dev-server hot reloads so we never start duplicate loops.
  // eslint-disable-next-line no-var
  var listingCopilotBulkWorker: WorkerState | undefined;
}

/** Starts worker loops if they aren't running. Safe to call on every request. */
export function ensureBulkWorker() {
  const state = (globalThis.listingCopilotBulkWorker ??= { loops: 0, recovered: false });
  if (state.loops >= CONCURRENCY) return;

  const start = async () => {
    if (!state.recovered) {
      state.recovered = true;
      // Items left "running" by a server restart go back to the queue.
      await db.bulkJobItem.updateMany({
        where: { status: "running", job: { status: { in: ["queued", "running"] } } },
        data: { status: "pending" },
      });
    }
    while (state.loops < CONCURRENCY) {
      state.loops += 1;
      void runLoop(state);
    }
  };
  void start().catch((error) => console.error("Bulk worker failed to start:", error));
}

async function runLoop(state: WorkerState) {
  try {
    while (await processNextItem()) {
      await new Promise((r) => setTimeout(r, PAUSE_BETWEEN_ITEMS_MS));
    }
  } catch (error) {
    console.error("Bulk worker loop stopped:", error);
  } finally {
    state.loops -= 1;
  }
}

// ---- Reads for the UI -------------------------------------------------------

export async function listBulkJobs(shop: string) {
  const jobs = await db.bulkJob.findMany({
    where: { shop },
    orderBy: { createdAt: "desc" },
    take: 20,
    include: { items: { select: { status: true } } },
  });
  return jobs.map((j) => ({
    id: j.id,
    status: j.status as BulkJobStatus,
    createdAt: j.createdAt.toISOString(),
    items: j.items,
  }));
}

export async function getBulkJob(shop: string, jobId: string) {
  const job = await db.bulkJob.findFirst({
    where: { id: jobId, shop },
    include: { items: { orderBy: { position: "asc" } } },
  });
  if (!job) return null;

  const generationIds = job.items.map((i) => i.generationId).filter((id): id is string => Boolean(id));
  const generations = await db.generation.findMany({
    where: { id: { in: generationIds }, shop },
    select: {
      id: true,
      model: true,
      inputTokens: true,
      outputTokens: true,
      cacheReadInputTokens: true,
      cacheCreationInputTokens: true,
      _count: { select: { changes: { where: { kind: "save" } } } },
    },
  });
  const byId = new Map(generations.map((g) => [g.id, g]));

  return {
    id: job.id,
    status: job.status as BulkJobStatus,
    stopReason: job.stopReason,
    createdAt: job.createdAt.toISOString(),
    finishedAt: job.finishedAt?.toISOString() ?? null,
    items: job.items.map((i) => {
      const g = i.generationId ? byId.get(i.generationId) : undefined;
      return {
        id: i.id,
        productId: i.productId,
        productTitle: i.productTitle,
        status: i.status,
        errorCode: i.errorCode,
        saved: (g?._count.changes ?? 0) > 0,
        usage: g
          ? {
              model: g.model,
              inputTokens: g.inputTokens,
              outputTokens: g.outputTokens,
              cacheReadInputTokens: g.cacheReadInputTokens,
              cacheCreationInputTokens: g.cacheCreationInputTokens,
            }
          : null,
      };
    }),
  };
}

/** Newest unsaved bulk draft for a product, if it is recent enough to still be useful. */
export async function getPendingBulkDraft(shop: string, productId: string) {
  const since = new Date(Date.now() - 14 * 86_400_000);
  const g = await db.generation.findFirst({
    where: {
      shop,
      productId,
      source: "bulk",
      status: "succeeded",
      createdAt: { gte: since },
      changes: { none: {} },
    },
    orderBy: { createdAt: "desc" },
  });
  if (!g?.draft) return null;
  try {
    return {
      generationId: g.id,
      createdAt: g.createdAt.toISOString(),
      draft: JSON.parse(g.draft),
      warnings: JSON.parse(g.warnings) as string[],
      meta: {
        model: g.model ?? "",
        inputTokens: g.inputTokens,
        outputTokens: g.outputTokens,
        cacheReadInputTokens: g.cacheReadInputTokens,
        cacheCreationInputTokens: g.cacheCreationInputTokens,
        durationMs: g.durationMs,
      },
    };
  } catch {
    return null;
  }
}
