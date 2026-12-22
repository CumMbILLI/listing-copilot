import { describe, expect, it } from "vitest";
import { getContentGaps, matchesFilter, parseGapFilter } from "./content-gaps";

const complete = {
  description: "Soft cotton tee.",
  seo: { title: "Cotton tee", description: "A soft cotton tee." },
  imageAlts: ["Front view of a white tee"],
};

describe("getContentGaps", () => {
  it("reports no gaps for a complete product", () => {
    expect(getContentGaps(complete)).toEqual({
      description: false,
      alt: false,
      seo: false,
    });
  });

  it("treats whitespace-only description as missing", () => {
    expect(getContentGaps({ ...complete, description: "  \n" }).description).toBe(true);
  });

  it("flags alt when any image lacks alt text", () => {
    expect(getContentGaps({ ...complete, imageAlts: ["ok", null]}).alt).toBe(true);
    expect(getContentGaps({ ...complete, imageAlts: ["ok", ""]}).alt).toBe(true);
  });

  it("does not flag alt for products without images", () => {
    expect(getContentGaps({ ...complete, imageAlts: [] }).alt).toBe(false);
  });

  it("flags SEO when either field is empty", () => {
    expect(
      getContentGaps({ ...complete, seo: { title: null, description: "x" } }).seo,
    ).toBe(true);
    expect(
      getContentGaps({ ...complete, seo: { title: "x", description: "" } }).seo,
    ).toBe(true);
  });
});

describe("matchesFilter / parseGapFilter", () => {
  const gaps = { description: true, alt: false, seo: false };

  it("matches by selected gap", () => {
    expect(matchesFilter(gaps, "all")).toBe(true);
    expect(matchesFilter(gaps, "description")).toBe(true);
    expect(matchesFilter(gaps, "alt")).toBe(false);
  });

  it("falls back to 'all' for unknown values", () => {
    expect(parseGapFilter("seo")).toBe("seo");
    expect(parseGapFilter("nope")).toBe("all");
    expect(parseGapFilter(null)).toBe("all");
  });
});
