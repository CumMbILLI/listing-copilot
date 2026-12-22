// One place that turns a product into a Claude draft: limit check, settings,
// the API call and the history record. Used by the product page and the bulk worker.

import { generateListing, type GenerationResult } from "./ai/generate.server";
import { recordGeneration } from "./history.server";
import type { ProductDetail } from "./products.server";
import { getShopSettings } from "./settings.server";
import { getDailyUsage } from "./usage.server";

export interface GenerateOptions {
  source: "single" | "bulk";
  bulkJobId?: string;
}

export async function generateForProduct(
  shop: string,
  product: ProductDetail,
  options: GenerateOptions,
): Promise<{ result: GenerationResult; generationId: string | null }> {
  const usage = await getDailyUsage(shop);
  if (usage.remaining <= 0) {
    // Not recorded: no request was sent, so nothing was spent.
    return {
      generationId: null,
      result: {
        ok: false,
        code: "daily_limit",
        message: `This shop has used its ${usage.limit} generations for today. The limit resets at 00:00 UTC.`,
        durationMs: 0,
      },
    };
  }

  const images = product.images.filter((i) => i.aiUrl);
  const result = await generateListing(
    {
      title: product.title,
      productType: product.productType,
      vendor: product.vendor,
      options: product.options,
      variants: product.variants,
      tags: product.tags,
      imageUrls: images.map((i) => i.aiUrl!),
      mediaIds: images.map((i) => i.id),
    },
    await getShopSettings(shop),
  );
  const generationId = await recordGeneration(shop, product, result, options);
  return { result, generationId };
}
