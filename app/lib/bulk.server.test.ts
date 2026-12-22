import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";

const db = vi.hoisted(() => ({
  bulkJob: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
  bulkJobItem: { findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn(), count: vi.fn() },
  $transaction: vi.fn(async (ops: unknown[]) => ops),
}));
vi.mock("../db.server", () => ({ default: db }));
vi.mock("../shopify.server", () => ({ unauthenticated: { admin: vi.fn() } }));
vi.mock("./listing-generation.server", () => ({ generateForProduct: vi.fn() }));
vi.mock("./products.server", () => ({ getProduct: vi.fn() }));

import { cancelBulkJob, createBulkJob, processNextItem, type WorkerDeps } from "./bulk.server";

const item = {
  id: "i1",
  jobId: "j1",
  productId: "gid://shopify/Product/1",
  job: { id: "j1", shop: "shop-a", status: "running" },
};
const product = { id: "gid://shopify/Product/1", title: "Linen shirt" };

function deps(result: unknown): WorkerDeps {
  return {
    getAdmin: vi.fn(async () => ({}) as AdminApiContext),
    getProduct: vi.fn(async () => product) as unknown as WorkerDeps["getProduct"],
    generate: vi.fn(async () => ({ result, generationId: "g1" })) as unknown as WorkerDeps["generate"],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  db.bulkJobItem.findFirst.mockResolvedValue(item);
  db.bulkJobItem.updateMany.mockResolvedValue({ count: 1 });
  db.bulkJobItem.count.mockResolvedValue(3); // job still has open items
});

describe("processNextItem", () => {
  it("returns false when the queue is empty", async () => {
    db.bulkJobItem.findFirst.mockResolvedValue(null);
    expect(await processNextItem(deps({ ok: true }))).toBe(false);
  });

  it("stores a successful draft without touching Shopify products", async () => {
    const d = deps({ ok: true });
    await processNextItem(d);
    expect(d.generate).toHaveBeenCalledWith("shop-a", product, { source: "bulk", bulkJobId: "j1" });
    expect(db.bulkJobItem.update).toHaveBeenCalledWith({
      where: { id: "i1" },
      data: { status: "succeeded", errorCode: null, generationId: "g1", productTitle: "Linen shirt" },
    });
  });

  it("skips an item another loop already claimed", async () => {
    db.bulkJobItem.updateMany.mockResolvedValueOnce({ count: 0 });
    const d = deps({ ok: true });
    expect(await processNextItem(d)).toBe(true);
    expect(d.generate).not.toHaveBeenCalled();
  });

  it("stops the whole job at the daily limit", async () => {
    await processNextItem(deps({ ok: false, code: "daily_limit", message: "", durationMs: 0 }));
    expect(db.bulkJob.update).toHaveBeenCalledWith({
      where: { id: "j1" },
      data: { status: "limit_reached", stopReason: "daily_limit" },
    });
    expect(db.bulkJobItem.updateMany).toHaveBeenCalledWith({
      where: { jobId: "j1", status: "pending" },
      data: { status: "skipped", errorCode: "daily_limit" },
    });
  });

  it("stops on errors that would repeat for every product", async () => {
    await processNextItem(deps({ ok: false, code: "auth", message: "", durationMs: 0 }));
    expect(db.bulkJob.update).toHaveBeenCalledWith({
      where: { id: "j1" },
      data: { status: "failed", stopReason: "auth" },
    });
  });

  it("keeps going after a one-off failure and finalizes the last item", async () => {
    db.bulkJobItem.count.mockResolvedValue(0);
    db.bulkJob.findUnique.mockResolvedValue({ status: "running" });
    await processNextItem(deps({ ok: false, code: "timeout", message: "", durationMs: 0 }));
    expect(db.bulkJob.update).not.toHaveBeenCalled();
    expect(db.bulkJob.updateMany).toHaveBeenCalledWith({
      where: { id: "j1" },
      data: { status: "completed", finishedAt: expect.any(Date) },
    });
  });
});

describe("cancelBulkJob", () => {
  it("only cancels the shop's own active job", async () => {
    db.bulkJob.findFirst.mockResolvedValue(null);
    expect(await cancelBulkJob("shop-b", "j1")).toBe(false);
    expect(db.bulkJob.findFirst).toHaveBeenCalledWith({ where: { id: "j1", shop: "shop-b" }, select: { status: true } });
  });

  it("skips pending items and marks the job as stopping", async () => {
    db.bulkJob.findFirst.mockResolvedValue({ status: "running" });
    expect(await cancelBulkJob("shop-a", "j1")).toBe(true);
    expect(db.bulkJobItem.updateMany).toHaveBeenCalledWith({
      where: { jobId: "j1", status: "pending" },
      data: { status: "skipped", errorCode: "cancelled" },
    });
  });
});

describe("createBulkJob", () => {
  it("rejects a second active run and malformed IDs", async () => {
    const admin = { graphql: vi.fn() } as unknown as AdminApiContext;
    expect(await createBulkJob(admin, "shop-a", ["not-a-gid"])).toMatchObject({ ok: false });
    db.bulkJob.findFirst.mockResolvedValue({ id: "j0" });
    expect(await createBulkJob(admin, "shop-a", ["gid://shopify/Product/1"])).toMatchObject({ ok: false });
    expect(admin.graphql).not.toHaveBeenCalled();
  });
});
