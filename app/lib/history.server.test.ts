import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";

// Mock the database and the product reader; revertChange's own logic stays real.
const db = vi.hoisted(() => ({
  listingChange: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
  $transaction: vi.fn(async (ops: unknown[]) => ops),
}));
vi.mock("../db.server", () => ({ default: db }));

const getProduct = vi.hoisted(() => vi.fn());
vi.mock("./products.server", () => ({ getProduct }));

import { revertChange } from "./history.server";

const product = {
  id: "gid://shopify/Product/1",
  title: "Linen shirt",
  descriptionHtml: "<p>AI text</p>",
  seo: { title: "AI title", description: "Old SEO description" },
  tags: ["linen"],
  images: [{ id: "gid://shopify/MediaImage/10", alt: "AI alt" }],
};

const change = {
  id: "c1",
  shop: "shop-a",
  kind: "save",
  productId: product.id,
  revertedAt: null,
  before: JSON.stringify({ descriptionHtml: "<p>Old</p>", seoTitle: null }),
  after: JSON.stringify({ descriptionHtml: "<p>AI text</p>", seoTitle: "AI title" }),
};

function fakeAdmin() {
  const graphql = vi.fn(
    async () => new Response(JSON.stringify({ data: { productUpdate: { product: {}, userErrors: [] } } })),
  );
  return { admin: { graphql } as unknown as AdminApiContext, graphql };
}

beforeEach(() => {
  vi.clearAllMocks();
  getProduct.mockResolvedValue(product);
});

describe("revertChange", () => {
  it("restores the previous values and records the revert", async () => {
    db.listingChange.findFirst.mockResolvedValue(change);
    const { admin, graphql } = fakeAdmin();

    const result = await revertChange(admin, "shop-a", "c1");

    expect(result).toEqual({ ok: true, reverted: ["description", "seoTitle"] });
    const variables = (graphql.mock.calls[0] as unknown as [string, { variables: { product: unknown } }])[1]
      .variables;
    expect(variables.product).toEqual({
      id: product.id,
      descriptionHtml: "<p>Old</p>",
      seo: { title: null, description: "Old SEO description" },
    });
    expect(db.listingChange.update).toHaveBeenCalledWith({
      where: { id: "c1" },
      data: { revertedAt: expect.any(Date) },
    });
    expect(db.listingChange.create.mock.calls[0][0].data).toMatchObject({ kind: "revert", revertOfId: "c1" });
  });

  it("looks the change up within the shop only", async () => {
    db.listingChange.findFirst.mockResolvedValue(null);
    const { admin } = fakeAdmin();
    const result = await revertChange(admin, "shop-b", "c1");
    expect(result).toMatchObject({ ok: false, reason: "not_found" });
    expect(db.listingChange.findFirst).toHaveBeenCalledWith({ where: { id: "c1", shop: "shop-b", kind: "save" } });
  });

  it("stops on conflicts unless forced", async () => {
    db.listingChange.findFirst.mockResolvedValue(change);
    getProduct.mockResolvedValue({ ...product, seo: { ...product.seo, title: "Edited by hand" } });
    const { admin, graphql } = fakeAdmin();

    const result = await revertChange(admin, "shop-a", "c1");
    expect(result).toMatchObject({ ok: false, reason: "conflict", conflicts: ["seoTitle"] });
    expect(graphql).not.toHaveBeenCalled();

    const forced = await revertChange(admin, "shop-a", "c1", { force: true });
    expect(forced.ok).toBe(true);
    expect(graphql).toHaveBeenCalledTimes(1);
  });

  it("refuses to revert twice", async () => {
    db.listingChange.findFirst.mockResolvedValue({ ...change, revertedAt: new Date() });
    const { admin } = fakeAdmin();
    expect(await revertChange(admin, "shop-a", "c1")).toMatchObject({ ok: false, reason: "already_reverted" });
  });
});
