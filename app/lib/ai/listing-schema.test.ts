import { describe, expect, it } from "vitest";
import {
  SEO_DESCRIPTION_MAX,
  SEO_TITLE_MAX,
  normalizeListing,
  sanitizeDescriptionHtml,
  truncateAtWord,
  type ListingOutput,
} from "./listing-schema";

const base: ListingOutput = {
  description_html: "<p>Soft cotton tee.</p><ul><li>100% cotton</li></ul>",
  seo_title: "Soft cotton tee",
  seo_description: "A soft everyday tee.",
  image_alts: [
    { image_number: 1, alt: "Front of a white tee" },
    { image_number: 2, alt: "Back of a white tee" },
  ],
  tags: ["t-shirt", "cotton"],
};
const opts = { mediaIds: ["m1", "m2"], bannedWords: [] as string[] };

describe("sanitizeDescriptionHtml", () => {
  it("keeps allowed tags and strips attributes", () => {
    expect(sanitizeDescriptionHtml('<p class="x" style="color:red">Hi <strong>there</strong></p>')).toBe(
      "<p>Hi <strong>there</strong></p>",
    );
  });

  it("removes scripts, links and images with their content where dangerous", () => {
    const out = sanitizeDescriptionHtml(
      '<p>ok</p><script>alert(1)</script><a href="https://x">link</a><img src=x onerror=alert(1)>',
    );
    expect(out).toBe("<p>ok</p>link");
  });
});

describe("truncateAtWord", () => {
  it("leaves short text alone and collapses whitespace", () => {
    expect(truncateAtWord("  a   b ", 10)).toBe("a b");
  });

  it("cuts at a word boundary within the limit", () => {
    const out = truncateAtWord("Organic cotton crew neck t-shirt for everyday wear in white", 30);
    expect(out.length).toBeLessThanOrEqual(30);
    expect(out).toBe("Organic cotton crew neck");
  });
});

describe("normalizeListing", () => {
  it("passes a clean answer through without warnings", () => {
    const { draft, warnings } = normalizeListing(base, opts);
    expect(warnings).toEqual([]);
    expect(draft.imageAlts).toEqual([
      { mediaId: "m1", alt: "Front of a white tee" },
      { mediaId: "m2", alt: "Back of a white tee" },
    ]);
  });

  it("does not warn about harmless HTML formatting", () => {
    const { warnings } = normalizeListing({ ...base, description_html: "<p>a<br/>b</p>" }, opts);
    expect(warnings).toEqual([]);
  });

  it("enforces SEO limits and warns", () => {
    const { draft, warnings } = normalizeListing(
      { ...base, seo_title: "word ".repeat(30), seo_description: "word ".repeat(60) },
      opts,
    );
    expect(draft.seoTitle.length).toBeLessThanOrEqual(SEO_TITLE_MAX);
    expect(draft.seoDescription.length).toBeLessThanOrEqual(SEO_DESCRIPTION_MAX);
    expect(warnings).toHaveLength(2);
  });

  it("maps alts by image number and reports missing ones", () => {
    const { draft, warnings } = normalizeListing(
      { ...base, image_alts: [{ image_number: 2, alt: "Back" }, { image_number: 7, alt: "??" }] },
      opts,
    );
    expect(draft.imageAlts).toEqual([{ mediaId: "m2", alt: "Back" }]);
    expect(warnings).toContain("Alt text was generated for 1 of 2 images.");
  });

  it("normalizes tags: lowercase, no commas, deduped, length-capped", () => {
    const { draft } = normalizeListing(
      { ...base, tags: ["Cotton", "cotton", "summer, beach", "", "x".repeat(41)] },
      opts,
    );
    expect(draft.tags).toEqual(["cotton", "summer beach"]);
  });

  it("flags banned words", () => {
    const { warnings } = normalizeListing(base, { ...opts, bannedWords: ["Cotton", "cheap"] });
    expect(warnings).toContain("Contains words from your blocked list: Cotton.");
  });
});
