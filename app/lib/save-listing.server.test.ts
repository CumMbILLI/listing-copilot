import { describe, expect, it, vi } from "vitest";
import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import { prepareSave, saveListing } from "./save-listing.server";
import type { ProductDetail } from "./products.server";

const product: ProductDetail = {
  id: "gid://shopify/Product/1",
  title: "Linen shirt",
  handle: "linen-shirt",
  status: "ACTIVE",
  productType: "Shirts",
  vendor: "Acme",
  tags: ["old"],
  description: "Old text",
  descriptionHtml: "<p>Old text</p>",
  seo: { title: "Old SEO title", description: "Old SEO description" },
  options: [],
  variants: [],
  images: [
    { id: "gid://shopify/MediaImage/10", alt: null, url: null, aiUrl: null, width: null, height: null },
    { id: "gid://shopify/MediaImage/11", alt: "old alt", url: null, aiUrl: null, width: null, height: null },
  ],
  gaps: { description: false, alt: true, seo: false },
};

function fakeAdmin(responses: Record<string, unknown>) {
  // Second param is typed so tests can read the variables from mock.calls.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const graphql = vi.fn(async (query: string, _opts: { variables: Record<string, unknown> }) => {
    const key = query.includes("productUpdate") ? "productUpdate" : "fileUpdate";
    const value = responses[key];
    if (value instanceof Error) throw value;
    return new Response(JSON.stringify({ data: { [key]: value } }));
  });
  return { admin: { graphql } as unknown as AdminApiContext, graphql };
}

describe("prepareSave", () => {
  it("re-sanitizes HTML coming from the browser", () => {
    const { clean } = prepareSave({ descriptionHtml: '<p onclick="x()">Hi</p><script>bad()</script>' }, product);
    expect(clean.descriptionHtml).toBe("<p>Hi</p>");
  });

  it("enforces SEO limits", () => {
    const { errors } = prepareSave({ seoTitle: "x".repeat(71), seoDescription: "  " }, product);
    expect(errors.map((e) => e.field)).toEqual(["seoTitle", "seoDescription"]);
  });

  it("rejects alt text for images of another product", () => {
    const { errors } = prepareSave(
      { imageAlts: [{ mediaId: "gid://shopify/MediaImage/999", alt: "x" }] },
      product,
    );
    expect(errors).toEqual([{ field: "imageAlts", message: "Some images don't belong to this product." }]);
  });

  it("dedupes tags case-insensitively and drops commas", () => {
    const { clean } = prepareSave({ tags: ["Linen", "linen", "a, b", " "] }, product);
    expect(clean.tags).toEqual(["Linen", "a b"]);
  });
});

describe("saveListing", () => {
  it("saves only the selected fields and keeps the other SEO value", async () => {
    const { admin, graphql } = fakeAdmin({ productUpdate: { product: {}, userErrors: [] } });
    const result = await saveListing(admin, product, { seoTitle: "New title" });

    expect(result).toMatchObject({ ok: true, saved: ["seoTitle"], before: { seoTitle: "Old SEO title" } });
    expect(graphql).toHaveBeenCalledTimes(1);
    const variables = graphql.mock.calls[0][1].variables as { product: Record<string, unknown> };
    expect(variables.product).toEqual({
      id: product.id,
      seo: { title: "New title", description: "Old SEO description" },
    });
  });

  it("does not call Shopify when validation fails", async () => {
    const { admin, graphql } = fakeAdmin({});
    const result = await saveListing(admin, product, { seoTitle: "" });
    expect(result.ok).toBe(false);
    expect(graphql).not.toHaveBeenCalled();
  });

  it("reports partial success when alt text fails", async () => {
    const { admin } = fakeAdmin({
      productUpdate: { product: {}, userErrors: [] },
      fileUpdate: { files: [], userErrors: [{ field: ["files"], message: "File is not ready", code: "X" }] },
    });
    const result = await saveListing(admin, product, {
      descriptionHtml: "<p>New</p>",
      imageAlts: [{ mediaId: "gid://shopify/MediaImage/10", alt: "Front view" }],
    });

    expect(result.ok).toBe(false);
    expect(result.saved).toEqual(["description"]);
    if (!result.ok) expect(result.errors).toEqual([{ field: "imageAlts", message: "File is not ready" }]);
    // History must only contain what actually reached Shopify.
    expect(result.before).toEqual({ descriptionHtml: "<p>Old text</p>" });
    expect(result.after).toEqual({ descriptionHtml: "<p>New</p>" });
  });

  it("turns a network failure into a field error", async () => {
    const { admin } = fakeAdmin({ productUpdate: new Error("boom") });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await saveListing(admin, product, { tags: ["a"] });
    spy.mockRestore();
    expect(result).toMatchObject({ ok: false, saved: [], errors: [{ field: "tags" }] });
  });
});
