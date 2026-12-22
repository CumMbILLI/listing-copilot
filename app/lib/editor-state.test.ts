import { describe, expect, it } from "vitest";
import {
  buildSaveRequest,
  countSelected,
  hasErrors,
  initialEditorState,
  splitTags,
  validateEditor,
} from "./editor-state";

const draft = {
  descriptionHtml: "<p>New</p>",
  seoTitle: "Title",
  seoDescription: "Description",
  imageAlts: [
    { mediaId: "m1", alt: "Front" },
    { mediaId: "m2", alt: "Back" },
  ],
  tags: ["linen", "shirt"],
};

describe("editor state", () => {
  it("starts with every field selected", () => {
    const state = initialEditorState(draft);
    expect(countSelected(state)).toBe(6);
    expect(state.tags.value).toBe("linen, shirt");
  });

  it("only sends ticked fields", () => {
    const state = initialEditorState(draft);
    state.description.apply = false;
    state.tags.apply = false;
    state.imageAlts[1].apply = false;
    expect(buildSaveRequest(state)).toEqual({
      seoTitle: "Title",
      seoDescription: "Description",
      imageAlts: [{ mediaId: "m1", alt: "Front" }],
    });
  });

  it("validates only applied fields", () => {
    const state = initialEditorState(draft);
    state.seoTitle.value = "x".repeat(71);
    state.imageAlts[0].value = "";
    const errors = validateEditor(state);
    expect(errors.seoTitle).toBeDefined();
    expect(errors.imageAlts.m1).toBeDefined();
    expect(hasErrors(errors)).toBe(true);

    state.seoTitle.apply = false;
    state.imageAlts[0].apply = false;
    expect(hasErrors(validateEditor(state))).toBe(false);
  });

  it("splits comma-separated tags", () => {
    expect(splitTags(" a, b ,, c ")).toEqual(["a", "b", "c"]);
  });
});
