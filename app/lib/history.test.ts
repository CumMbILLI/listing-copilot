import { describe, expect, it } from "vitest";
import { detectConflicts, dropMissingImages, snapshotOf } from "./history";

const current = {
  descriptionHtml: "<p>New</p>\n<ul>\n<li>a</li>\n</ul>",
  seo: { title: "New title", description: null },
  tags: ["b", "A"],
  images: [
    { id: "m1", alt: "Front" },
    { id: "m2", alt: null },
  ],
};

describe("snapshotOf", () => {
  it("reads only the fields the snapshot covers", () => {
    expect(snapshotOf(current, { seoTitle: "x", imageAlts: [{ mediaId: "m2", alt: "y" }] })).toEqual({
      seoTitle: "New title",
      imageAlts: [{ mediaId: "m2", alt: null }],
    });
  });
});

describe("detectConflicts", () => {
  it("ignores whitespace and tag-order differences Shopify may introduce", () => {
    const now = snapshotOf(current, { descriptionHtml: "", tags: [] });
    expect(
      detectConflicts(now, { descriptionHtml: "<p>New</p><ul><li>a</li></ul>", tags: ["a", "b"] }),
    ).toEqual([]);
  });

  it("reports fields that were edited after the save", () => {
    const written = {
      seoTitle: "Saved title",
      seoDescription: "",
      imageAlts: [{ mediaId: "m1", alt: "Front" }],
    };
    expect(detectConflicts(snapshotOf(current, written), written)).toEqual(["seoTitle"]);

    const alts = { imageAlts: [{ mediaId: "m2", alt: "Back" }] };
    expect(detectConflicts(snapshotOf(current, alts), alts)).toEqual(["imageAlts"]);
  });
});

describe("dropMissingImages", () => {
  it("skips images deleted since the save", () => {
    expect(
      dropMissingImages({ seoTitle: "t", imageAlts: [{ mediaId: "gone", alt: "x" }] }, new Set(["m1"])),
    ).toEqual({ seoTitle: "t" });
  });
});
