import { describe, expect, it } from "vitest";
import { productGidToId, productIdToGid } from "./shopify-ids";

describe("product id helpers", () => {
  it("round-trips numeric ids", () => {
    const gid = productIdToGid("108828309");
    expect(gid).toBe("gid://shopify/Product/108828309");
    expect(productGidToId(gid!)).toBe("108828309");
  });

  it("rejects non-numeric ids", () => {
    expect(productIdToGid(undefined)).toBeNull();
    expect(productIdToGid("")).toBeNull();
    expect(productIdToGid("0")).toBeNull();
    expect(productIdToGid("12abc")).toBeNull();
    expect(productIdToGid("../1")).toBeNull();
  });

  it("throws on non-product gids", () => {
    expect(() => productGidToId("gid://shopify/Order/1")).toThrow();
  });
});
