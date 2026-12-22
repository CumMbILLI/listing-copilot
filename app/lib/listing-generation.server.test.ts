import { beforeEach, describe, expect, it, vi } from "vitest";

const getDailyUsage = vi.hoisted(() => vi.fn());
const generateListing = vi.hoisted(() => vi.fn());
const recordGeneration = vi.hoisted(() => vi.fn(async () => "g1"));
vi.mock("./usage.server", () => ({ getDailyUsage }));
vi.mock("./ai/generate.server", () => ({ generateListing }));
vi.mock("./history.server", () => ({ recordGeneration }));
vi.mock("./settings.server", () => ({ getShopSettings: vi.fn(async () => ({})) }));

import { generateForProduct } from "./listing-generation.server";
import type { ProductDetail } from "./products.server";

const product = { id: "gid://shopify/Product/1", title: "Shirt", images: [] } as unknown as ProductDetail;

beforeEach(() => vi.clearAllMocks());

describe("generateForProduct", () => {
  it("refuses without calling Claude once the daily limit is used up", async () => {
    getDailyUsage.mockResolvedValue({ used: 100, limit: 100, remaining: 0 });
    const { result, generationId } = await generateForProduct("shop-a", product, { source: "single" });
    expect(result).toMatchObject({ ok: false, code: "daily_limit" });
    expect(generationId).toBeNull();
    expect(generateListing).not.toHaveBeenCalled();
    expect(recordGeneration).not.toHaveBeenCalled();
  });

  it("records the generation with its source", async () => {
    getDailyUsage.mockResolvedValue({ used: 1, limit: 100, remaining: 99 });
    generateListing.mockResolvedValue({ ok: true });
    await generateForProduct("shop-a", product, { source: "bulk", bulkJobId: "j1" });
    expect(recordGeneration).toHaveBeenCalledWith("shop-a", product, { ok: true }, { source: "bulk", bulkJobId: "j1" });
  });
});
