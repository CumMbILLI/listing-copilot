// Deletes everything the app stores about a shop. Used on app/uninstalled and shop/redact.
//
// What we store: OAuth sessions, settings, generation history (product titles,
// generated drafts, token counts), listing changes (before/after product content)
// and bulk runs. No customer or order data is stored anywhere.

import db from "../db.server";

export async function deleteShopData(shop: string) {
  // One transaction: either the shop is fully removed or nothing changes and Shopify retries.
  const [items, jobs, changes, generations, settings, sessions] = await db.$transaction([
    db.bulkJobItem.deleteMany({ where: { job: { shop } } }),
    db.bulkJob.deleteMany({ where: { shop } }),
    db.listingChange.deleteMany({ where: { shop } }),
    db.generation.deleteMany({ where: { shop } }),
    db.shopSettings.deleteMany({ where: { shop } }),
    db.session.deleteMany({ where: { shop } }),
  ]);
  return {
    bulkItems: items.count,
    bulkJobs: jobs.count,
    changes: changes.count,
    generations: generations.count,
    settings: settings.count,
    sessions: sessions.count,
  };
}
