// Test mode: a placeholder draft built from the product's own data, so the whole
// app can be tried without calling (or paying for) the Claude API.

import type { ListingOutput } from "./listing-schema";
import type { ProductInput } from "./prompt";

export function mockListingOutput(product: ProductInput): ListingOutput {
  const facts = [product.productType, product.vendor && `by ${product.vendor}`].filter(Boolean).join(" ");
  const options = product.options
    .filter((o) => o.name !== "Title" && o.values.length > 0)
    .map((o) => `<li><strong>${o.name}:</strong> ${o.values.join(", ")}</li>`)
    .join("");

  return {
    description_html:
      `<p>[Test mode] ${product.title}${facts ? ` — ${facts}` : ""}. ` +
      `This placeholder text was generated without Claude so you can try the editor, saving and undo for free.</p>` +
      (options ? `<ul>${options}</ul>` : ""),
    seo_title: `${product.title}${product.vendor ? ` | ${product.vendor}` : ""}`,
    seo_description: `[Test mode] ${product.title}${facts ? `, ${facts}` : ""}. Placeholder SEO description.`,
    image_alts: product.imageUrls.map((_, i) => ({
      image_number: i + 1,
      alt: `${product.title}, photo ${i + 1}`,
    })),
    tags: [product.productType, product.vendor, "test-mode"].filter((t): t is string => Boolean(t)),
  };
}
