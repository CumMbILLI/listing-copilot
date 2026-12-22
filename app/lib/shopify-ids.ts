// Helpers for converting between Shopify global IDs (GIDs) and numeric IDs.
// URLs use the short numeric ID; the Admin GraphQL API needs the full GID.

const PRODUCT_GID_PREFIX = "gid://shopify/Product/";

export function productGidToId(gid: string): string {
  if (!gid.startsWith(PRODUCT_GID_PREFIX)) {
    throw new Error(`Not a product GID: ${gid}`);
  }
  return gid.slice(PRODUCT_GID_PREFIX.length);
}

/** Returns null for anything that is not a positive integer string. */
export function productIdToGid(id: string | undefined): string | null {
  if (!id || !/^[1-9]\d*$/.test(id)) return null;
  return `${PRODUCT_GID_PREFIX}${id}`;
}
