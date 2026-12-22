import { describe, expect, it, vi } from "vitest";

const model = () => ({ deleteMany: vi.fn((args: unknown) => ({ args, count: 1 })) });
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose fake of the Prisma client
const db = vi.hoisted(() => ({}) as Record<string, any>);
vi.mock("../db.server", () => ({ default: db }));

import { deleteShopData } from "./shop-data.server";

describe("deleteShopData", () => {
  it("deletes every table's rows for that shop only, in one transaction", async () => {
    for (const m of ["bulkJobItem", "bulkJob", "listingChange", "generation", "shopSettings", "session"]) {
      db[m] = model();
    }
    db.$transaction = vi.fn(async (ops: Array<{ count: number }>) => ops);

    const result = await deleteShopData("shop-a.myshopify.com");

    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.bulkJobItem.deleteMany).toHaveBeenCalledWith({ where: { job: { shop: "shop-a.myshopify.com" } } });
    for (const m of ["bulkJob", "listingChange", "generation", "shopSettings", "session"]) {
      expect(db[m].deleteMany).toHaveBeenCalledWith({ where: { shop: "shop-a.myshopify.com" } });
    }
    expect(Object.values(result)).toEqual([1, 1, 1, 1, 1, 1]);
  });
});
