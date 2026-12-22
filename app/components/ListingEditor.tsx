// "Before / after" editor for generated content. Nothing is written to Shopify
// until the merchant clicks "Save selected".

import { useState } from "react";
import { estimateCostUsd, formatUsd, type TokenCounts } from "../lib/ai/pricing";
import { modelLabel } from "../lib/ai/models";

import type { ListingDraft } from "../lib/ai/listing-schema";
import { SEO_DESCRIPTION_MAX, SEO_TITLE_MAX } from "../lib/ai/listing-limits";
import {
  ALT_SOFT_MAX,
  buildSaveRequest,
  countSelected,
  hasErrors,
  initialEditorState,
  validateEditor,
  type EditorState,
} from "../lib/editor-state";
import { SafeHtmlPreview } from "./SafeHtmlPreview";

export interface CurrentListing {
  descriptionHtml: string;
  seo: { title: string | null; description: string | null };
  tags: string[];
  images: Array<{ id: string; url: string | null; alt: string | null }>;
}

interface Props {
  draft: ListingDraft;
  warnings: string[];
  current: CurrentListing;
  meta: TokenCounts & { model: string; durationMs: number };
  saving: boolean;
  onSave: (request: ReturnType<typeof buildSaveRequest>) => void;
  onDiscard: () => void;
}

function Current({ children }: { children: React.ReactNode }) {
  return (
    <s-stack direction="block" gap="small-300">
      <s-text color="subdued">Current</s-text>
      <s-box padding="small" background="subdued" borderRadius="base">
        {children}
      </s-box>
    </s-stack>
  );
}

const NotSet = () => <s-text color="subdued">Not set</s-text>;

export function ListingEditor({ draft, warnings, current, meta, saving, onSave, onDiscard }: Props) {
  const [state, setState] = useState<EditorState>(() => initialEditorState(draft));
  const errors = validateEditor(state);
  const selected = countSelected(state);
  const imageById = new Map(current.images.map((i) => [i.id, i]));

  const update = <K extends Exclude<keyof EditorState, "imageAlts">>(key: K, patch: Partial<EditorState[K]>) =>
    setState((s) => ({ ...s, [key]: { ...s[key], ...patch } }));
  const updateAlt = (mediaId: string, patch: Partial<EditorState["imageAlts"][number]>) =>
    setState((s) => ({
      ...s,
      imageAlts: s.imageAlts.map((a) => (a.mediaId === mediaId ? { ...a, ...patch } : a)),
    }));

  return (
    <>
      <s-banner tone="info" heading="Review before saving">
        Edit anything you like and untick fields you want to keep as they are.
        Nothing is saved until you click “Save selected”.
      </s-banner>

      {warnings.length > 0 && (
        <s-banner tone="warning" heading="Check these points">
          <s-unordered-list>
            {warnings.map((w) => (
              <s-list-item key={w}>{w}</s-list-item>
            ))}
          </s-unordered-list>
        </s-banner>
      )}

      <s-section heading="Description">
        <s-stack direction="block" gap="base">
          <s-checkbox
            label="Update description"
            checked={state.description.apply}
            onChange={(e) => update("description", { apply: e.currentTarget.checked })}
          ></s-checkbox>
          <s-grid gridTemplateColumns="1fr 1fr" gap="base">
            <Current>
              {current.descriptionHtml ? <SafeHtmlPreview html={current.descriptionHtml} /> : <NotSet />}
            </Current>
            <s-stack direction="block" gap="small">
              <s-text-area
                label="New description (HTML)"
                rows={10}
                value={state.description.value}
                disabled={!state.description.apply}
                error={errors.description}
                details="Allowed tags: p, ul, ol, li, strong, em, br, h3. Other HTML is removed when saving."
                onInput={(e) => update("description", { value: e.currentTarget.value })}
              ></s-text-area>
              <s-text color="subdued">Preview</s-text>
              <s-box padding="small" border="base" borderRadius="base">
                <SafeHtmlPreview html={state.description.value} />
              </s-box>
            </s-stack>
          </s-grid>
        </s-stack>
      </s-section>

      <s-section heading="Search engine listing">
        <s-stack direction="block" gap="large">
          <s-stack direction="block" gap="base">
            <s-checkbox
              label="Update SEO title"
              checked={state.seoTitle.apply}
              onChange={(e) => update("seoTitle", { apply: e.currentTarget.checked })}
            ></s-checkbox>
            <s-grid gridTemplateColumns="1fr 1fr" gap="base">
              <Current>{current.seo.title ? <s-text>{current.seo.title}</s-text> : <NotSet />}</Current>
              <s-text-field
                label="New SEO title"
                value={state.seoTitle.value}
                disabled={!state.seoTitle.apply}
                error={errors.seoTitle}
                details={`${state.seoTitle.value.trim().length}/${SEO_TITLE_MAX} characters`}
                onInput={(e) => update("seoTitle", { value: e.currentTarget.value })}
              ></s-text-field>
            </s-grid>
          </s-stack>

          <s-stack direction="block" gap="base">
            <s-checkbox
              label="Update SEO description"
              checked={state.seoDescription.apply}
              onChange={(e) => update("seoDescription", { apply: e.currentTarget.checked })}
            ></s-checkbox>
            <s-grid gridTemplateColumns="1fr 1fr" gap="base">
              <Current>
                {current.seo.description ? <s-text>{current.seo.description}</s-text> : <NotSet />}
              </Current>
              <s-text-area
                label="New SEO description"
                rows={3}
                value={state.seoDescription.value}
                disabled={!state.seoDescription.apply}
                error={errors.seoDescription}
                details={`${state.seoDescription.value.trim().length}/${SEO_DESCRIPTION_MAX} characters`}
                onInput={(e) => update("seoDescription", { value: e.currentTarget.value })}
              ></s-text-area>
            </s-grid>
          </s-stack>
        </s-stack>
      </s-section>

      <s-section heading="Image alt text">
        <s-stack direction="block" gap="large">
          {state.imageAlts.map((alt, index) => {
            const image = imageById.get(alt.mediaId);
            const length = alt.value.trim().length;
            return (
              <s-grid key={alt.mediaId} gridTemplateColumns="auto 1fr 1fr" gap="base" alignItems="start">
                <s-thumbnail src={image?.url ?? undefined} alt="" size="base"></s-thumbnail>
                <s-stack direction="block" gap="small">
                  <s-checkbox
                    label={`Update alt text for image ${index + 1}`}
                    checked={alt.apply}
                    onChange={(e) => updateAlt(alt.mediaId, { apply: e.currentTarget.checked })}
                  ></s-checkbox>
                  <Current>{image?.alt ? <s-text>{image.alt}</s-text> : <NotSet />}</Current>
                </s-stack>
                <s-text-field
                  label={`New alt text for image ${index + 1}`}
                  value={alt.value}
                  disabled={!alt.apply}
                  error={errors.imageAlts[alt.mediaId]}
                  details={
                    length > ALT_SOFT_MAX
                      ? `${length} characters: screen readers work best under ${ALT_SOFT_MAX}.`
                      : `${length}/${ALT_SOFT_MAX} characters`
                  }
                  onInput={(e) => updateAlt(alt.mediaId, { value: e.currentTarget.value })}
                ></s-text-field>
              </s-grid>
            );
          })}
        </s-stack>
      </s-section>

      <s-section heading="Tags">
        <s-stack direction="block" gap="base">
          <s-checkbox
            label="Replace tags"
            details="The product's tags will be replaced with the list below."
            checked={state.tags.apply}
            onChange={(e) => update("tags", { apply: e.currentTarget.checked })}
          ></s-checkbox>
          <s-grid gridTemplateColumns="1fr 1fr" gap="base">
            <Current>{current.tags.length ? <s-text>{current.tags.join(", ")}</s-text> : <NotSet />}</Current>
            <s-text-field
              label="New tags"
              value={state.tags.value}
              disabled={!state.tags.apply}
              details="Separate tags with commas."
              onInput={(e) => update("tags", { value: e.currentTarget.value })}
            ></s-text-field>
          </s-grid>
        </s-stack>
      </s-section>

      <s-section>
        <s-stack direction="inline" gap="base" alignItems="center" justifyContent="space-between">
          <s-text color="subdued">
            Generated by {modelLabel(meta.model)} in {(meta.durationMs / 1000).toFixed(1)} s ·{" "}
            {meta.inputTokens.toLocaleString()} in / {meta.outputTokens.toLocaleString()} out tokens ·
            about {formatUsd(estimateCostUsd(meta))}
          </s-text>
          <s-button-group>
            <s-button slot="secondary-actions" onClick={onDiscard} disabled={saving}>
              Discard
            </s-button>
            <s-button
              slot="primary-action"
              variant="primary"
              loading={saving}
              disabled={selected === 0 || hasErrors(errors) || saving}
              onClick={() => onSave(buildSaveRequest(state))}
            >
              {`Save selected (${selected})`}
            </s-button>
          </s-button-group>
        </s-stack>
      </s-section>
    </>
  );
}
