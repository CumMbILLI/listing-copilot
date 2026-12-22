import { describe, expect, it } from "vitest";
import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import { listProductsWithGaps, PAGE_SIZE } from "./products.server";

// In-memory fake of the `products` connection with cursor pagination.
function fakeAdmin(total: number, hasDescription: (i: number) => boolean) {
  const products = Array.from({ length: total }, (_, i) => ({
    cursor: `c${i}`,
    node: {
      id: `gid://shopify/Product/${i + 1}`,
      title: `P${i}`,
      status: "ACTIVE",
      description: hasDescription(i) ? "text" : "",
      seo: { title: "t", description: "d" },
      featuredMedia: null,
      mediaCount: { count: 0 },
      media: { nodes: [] },
    },
  }));
  let calls = 0;

  const admin = {
    graphql: async (
      _query: string,
      { variables }: { variables: Record<string, unknown> },
    ) => {
      calls += 1;
      const idx = (c: unknown) => products.findIndex((p) => p.cursor === c);
      let start = 0;
      let end = products.length;
      if (variables.after) start = idx(variables.after) + 1;
      if (variables.before) end = idx(variables.before);
      if (typeof variables.first === "number") end = Math.min(end, start + variables.first);
      if (typeof variables.last === "number") start = Math.max(start, end - variables.last);
      const edges = products.slice(start, end);
      return new Response(
        JSON.stringify({
          data: {
            products: {
              edges,
              pageInfo: { hasNextPage: end < products.length, hasPreviousPage: start > 0 },
            },
          },
        }),
      );
    },
  } as unknown as AdminApiContext;

  return { admin, calls: () => calls };
}

const ids = (rows: Array<{ id: string }>) =>
  rows.map((r) => Number(r.id.split("/").pop()));

describe("listProductsWithGaps", () => {
  it("returns a full first page and a next cursor", async () => {
    const { admin } = fakeAdmin(60, () => true);
    const page = await listProductsWithGaps(admin, { filter: "all", search: "" });
    expect(page.rows).toHaveLength(PAGE_SIZE);
    expect(page.prevCursor).toBeNull();
    expect(page.nextCursor).toBe(`c${PAGE_SIZE - 1}`);
  });

  it("pages forward and back to the same rows", async () => {
    // Every third product has no description.
    const { admin } = fakeAdmin(300, (i) => i % 3 !== 0);
    const first = await listProductsWithGaps(admin, { filter: "description", search: "" });
    const second = await listProductsWithGaps(admin, {
      filter: "description",
      search: "",
      after: first.nextCursor,
    });
    expect(ids(second.rows)[0]).toBe(ids(first.rows).at(-1)! + 3);

    const back = await listProductsWithGaps(admin, {
      filter: "description",
      search: "",
      before: second.prevCursor,
    });
    expect(ids(back.rows)).toEqual(ids(first.rows));
  });

  it("stops at the scan limit when matches are rare", async () => {
    const { admin, calls } = fakeAdmin(1000, () => true);
    const page = await listProductsWithGaps(admin, { filter: "description", search: "" });
    expect(page.rows).toHaveLength(0);
    expect(page.scanLimitReached).toBe(true);
    expect(page.nextCursor).not.toBeNull();
    expect(calls()).toBe(5);
  });

  it("handles an empty store without looping", async () => {
    const { admin, calls } = fakeAdmin(0, () => true);
    const page = await listProductsWithGaps(admin, { filter: "all", search: "" });
    expect(page.rows).toEqual([]);
    expect(page.nextCursor).toBeNull();
    expect(calls()).toBe(1);
  });
});
