// Client-side state of the "before / after" editor. Pure functions, no React.

import type { ListingDraft } from "./ai/listing-schema";
import { SEO_DESCRIPTION_MAX, SEO_TITLE_MAX } from "./ai/listing-limits";

export const ALT_SOFT_MAX = 125;
export const ALT_HARD_MAX = 512;

export interface EditorState {
  description: { apply: boolean; value: string };
  seoTitle: { apply: boolean; value: string };
  seoDescription: { apply: boolean; value: string };
  /** Comma-separated, as the merchant types it. */
  tags: { apply: boolean; value: string };
  imageAlts: Array<{ mediaId: string; apply: boolean; value: string }>;
}

export function initialEditorState(draft: ListingDraft): EditorState {
  return {
    description: { apply: true, value: draft.descriptionHtml },
    seoTitle: { apply: true, value: draft.seoTitle },
    seoDescription: { apply: true, value: draft.seoDescription },
    tags: { apply: true, value: draft.tags.join(", ") },
    imageAlts: draft.imageAlts.map((a) => ({ mediaId: a.mediaId, apply: true, value: a.alt })),
  };
}

export function splitTags(value: string): string[] {
  return value.split(",").map((t) => t.trim()).filter(Boolean);
}

export interface EditorErrors {
  seoTitle?: string;
  seoDescription?: string;
  description?: string;
  /** Keyed by media ID. */
  imageAlts: Record<string, string>;
}

/** Errors only for fields the merchant chose to apply. */
export function validateEditor(state: EditorState): EditorErrors {
  const errors: EditorErrors = { imageAlts: {} };
  const len = (s: string) => s.trim().length;

  if (state.description.apply && len(state.description.value) === 0)
    errors.description = "Description can't be empty.";

  if (state.seoTitle.apply) {
    if (len(state.seoTitle.value) === 0) errors.seoTitle = "SEO title can't be empty.";
    else if (len(state.seoTitle.value) > SEO_TITLE_MAX)
      errors.seoTitle = `Keep it to ${SEO_TITLE_MAX} characters or fewer.`;
  }
  if (state.seoDescription.apply) {
    if (len(state.seoDescription.value) === 0) errors.seoDescription = "SEO description can't be empty.";
    else if (len(state.seoDescription.value) > SEO_DESCRIPTION_MAX)
      errors.seoDescription = `Keep it to ${SEO_DESCRIPTION_MAX} characters or fewer.`;
  }
  for (const alt of state.imageAlts) {
    if (!alt.apply) continue;
    if (len(alt.value) === 0) errors.imageAlts[alt.mediaId] = "Alt text can't be empty.";
    else if (len(alt.value) > ALT_HARD_MAX)
      errors.imageAlts[alt.mediaId] = `Shopify allows up to ${ALT_HARD_MAX} characters.`;
  }
  return errors;
}

export function hasErrors(errors: EditorErrors): boolean {
  return Boolean(
    errors.description || errors.seoTitle || errors.seoDescription || Object.keys(errors.imageAlts).length,
  );
}

/** Builds the save request with only the ticked fields. */
export function buildSaveRequest(state: EditorState) {
  const request: {
    descriptionHtml?: string;
    seoTitle?: string;
    seoDescription?: string;
    tags?: string[];
    imageAlts?: Array<{ mediaId: string; alt: string }>;
  } = {};
  if (state.description.apply) request.descriptionHtml = state.description.value;
  if (state.seoTitle.apply) request.seoTitle = state.seoTitle.value;
  if (state.seoDescription.apply) request.seoDescription = state.seoDescription.value;
  if (state.tags.apply) request.tags = splitTags(state.tags.value);
  const alts = state.imageAlts.filter((a) => a.apply).map((a) => ({ mediaId: a.mediaId, alt: a.value }));
  if (alts.length > 0) request.imageAlts = alts;
  return request;
}

export function countSelected(state: EditorState): number {
  return (
    [state.description, state.seoTitle, state.seoDescription, state.tags].filter((f) => f.apply).length +
    state.imageAlts.filter((a) => a.apply).length
  );
}
