import { useEffect, useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";

import { authenticate } from "../shopify.server";
import { getProduct } from "../lib/products.server";
import { productGidToId, productIdToGid } from "../lib/shopify-ids";
import { generateForProduct } from "../lib/listing-generation.server";
import { recordChange } from "../lib/history.server";
import { getPendingBulkDraft } from "../lib/bulk.server";
import type { ListingDraft } from "../lib/ai/listing-schema";
import { LocalTime } from "../components/LocalTime";
import { getClaudeConfig } from "../lib/ai/config.server";
import { SaveRequestSchema, saveListing, type SaveField } from "../lib/save-listing.server";
import { ListingEditor } from "../components/ListingEditor";
import { SafeHtmlPreview } from "../components/SafeHtmlPreview";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);

  const gid = productIdToGid(params.id);
  if (!gid) throw new Response("Invalid product id", { status: 400 });

  const product = await getProduct(admin, gid);
  if (!product) throw new Response("Product not found", { status: 404 });

  // A draft from a bulk run that hasn't been saved yet.
  const bulkDraft = await getPendingBulkDraft(session.shop, product.id);
  return { product, bulkDraft, testMode: getClaudeConfig().mock };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = form.get("intent");

  const gid = productIdToGid(params.id);
  if (!gid) throw new Response("Invalid product id", { status: 400 });

  // Re-read the product on the server: never trust product data posted by the browser.
  const product = await getProduct(admin, gid);
  if (!product) throw new Response("Product not found", { status: 404 });

  if (intent === "generate") {
    const { result, generationId } = await generateForProduct(session.shop, product, {
      source: "single",
    });
    return { intent: "generate" as const, result, generationId: generationId ?? "" };
  }

  if (intent === "save") {
    let payload: unknown;
    try {
      payload = JSON.parse(String(form.get("payload") ?? ""));
    } catch {
      throw new Response("Invalid payload", { status: 400 });
    }
    const parsed = SaveRequestSchema.safeParse(payload);
    if (!parsed.success) throw new Response("Invalid payload", { status: 400 });

    const result = await saveListing(admin, product, parsed.data);
    if (result.saved.length > 0) {
      await recordChange({
        shop: session.shop,
        product,
        kind: "save",
        generationId: String(form.get("generationId") ?? "") || null,
        fields: result.saved,
        before: result.before,
        after: result.after,
      });
    }
    return { intent: "save" as const, result };
  }

  throw new Response("Unknown action", { status: 400 });
};

const FIELD_LABELS: Record<SaveField, string> = {
  description: "description",
  seoTitle: "SEO title",
  seoDescription: "SEO description",
  tags: "tags",
  imageAlts: "alt text",
};

const Empty = () => <s-text color="subdued">Not set</s-text>;

export default function ProductPage() {
  const { product, bulkDraft, testMode } = useLoaderData<typeof loader>();
  const shopify = useAppBridge();

  const generateFetcher = useFetcher<typeof action>();
  const saveFetcher = useFetcher<typeof action>();
  const generating = generateFetcher.state !== "idle";
  const saving = saveFetcher.state !== "idle";

  const generation =
    generateFetcher.data?.intent === "generate" ? generateFetcher.data.result : undefined;
  // Which draft the editor shows: a fresh generation or the stored bulk draft.
  const [draftSource, setDraftSource] = useState<"generated" | "bulk">("generated");
  const active =
    draftSource === "bulk" && bulkDraft
      ? {
          draft: bulkDraft.draft as ListingDraft,
          warnings: bulkDraft.warnings,
          meta: bulkDraft.meta,
          generationId: bulkDraft.generationId,
        }
      : generation?.ok
        ? {
            draft: generation.draft,
            warnings: generation.warnings,
            meta: { ...generation.usage, durationMs: generation.durationMs },
            generationId:
              generateFetcher.data?.intent === "generate" ? generateFetcher.data.generationId : "",
          }
        : null;
  const save = saveFetcher.data?.intent === "save" ? saveFetcher.data.result : undefined;

  // The editor stays open until the merchant saves successfully or discards.
  const [editorOpen, setEditorOpen] = useState(false);
  // Changes on every generation so the editor resets to the new draft.
  const [draftKey, setDraftKey] = useState(0);

  useEffect(() => {
    if (generateFetcher.state === "idle" && generation?.ok) {
      setDraftSource("generated");
      setEditorOpen(true);
      setDraftKey((k) => k + 1);
    }
  }, [generateFetcher.state, generation]);

  useEffect(() => {
    if (saveFetcher.state === "idle" && save?.ok) {
      setEditorOpen(false);
      shopify.toast.show("Saved to Shopify");
    }
  }, [saveFetcher.state, save, shopify]);

  const canGenerate = product.images.length > 0;
  const generate = () => generateFetcher.submit({ intent: "generate" }, { method: "post" });
  const missingAltCount = product.images.filter((i) => !i.alt?.trim()).length;

  return (
    <s-page heading={product.title}>
      <s-link slot="breadcrumb-actions" href="/app">
        Products
      </s-link>
      <s-button
        slot="primary-action"
        variant={editorOpen ? "secondary" : "primary"}
        onClick={generate}
        loading={generating}
        disabled={!canGenerate || generating || saving}
      >
        {editorOpen ? "Generate again" : "Generate"}
      </s-button>
      <s-button
        slot="secondary-actions"
        href={`shopify:admin/products/${productGidToId(product.id)}`}
        target="_top"
      >
        Open in Shopify admin
      </s-button>

      {testMode && (
        <s-banner tone="info">
          Test mode (CLAUDE_MOCK=1): “Generate” returns placeholder text without calling Claude.
        </s-banner>
      )}

      {generating && (
        <s-banner tone="info">
          <s-stack direction="inline" gap="small" alignItems="center">
            <s-spinner size="base" accessibilityLabel="Generating"></s-spinner>
            <s-text>Claude is looking at the photos. This usually takes 20–60 seconds.</s-text>
          </s-stack>
        </s-banner>
      )}

      {!generating && generation && !generation.ok && (
        <s-banner tone="critical" heading="Couldn't generate content">
          {generation.message}
        </s-banner>
      )}

      {!saving && save && !save.ok && (
        <s-banner tone="critical" heading="Some changes weren't saved">
          <s-unordered-list>
            {save.saved.length > 0 && (
              <s-list-item>
                Saved: {save.saved.map((f) => FIELD_LABELS[f]).join(", ")}.
              </s-list-item>
            )}
            {save.errors.map((e) => (
              <s-list-item key={e.field + e.message}>
                {FIELD_LABELS[e.field]}: {e.message}
              </s-list-item>
            ))}
          </s-unordered-list>
        </s-banner>
      )}

      {!saving && save?.ok && !editorOpen && (
        <s-banner tone="success" dismissible>
          Saved {save.saved.map((f) => FIELD_LABELS[f]).join(", ")} to Shopify. You can undo
          this in <s-link href="/app/history">History</s-link>.
        </s-banner>
      )}

      {!canGenerate && (
        <s-banner tone="warning">
          This product has no images. Add at least one photo in Shopify admin to
          generate content.
        </s-banner>
      )}

      {bulkDraft && !editorOpen && !generating && (
        <s-banner tone="info" heading="A draft from a bulk run is ready">
          <s-stack direction="block" gap="small">
            <s-text>
              Generated <LocalTime iso={bulkDraft.createdAt} />. Review it before anything is saved.
            </s-text>
            <s-stack direction="inline" gap="small">
              <s-button
                variant="primary"
                onClick={() => {
                  setDraftSource("bulk");
                  setDraftKey((k) => k + 1);
                  setEditorOpen(true);
                }}
              >
                Review draft
              </s-button>
            </s-stack>
          </s-stack>
        </s-banner>
      )}

      {editorOpen && active ? (
        <ListingEditor
          key={draftKey}
          draft={active.draft}
          warnings={active.warnings}
          current={product}
          meta={active.meta}
          saving={saving}
          onSave={(request) =>
            saveFetcher.submit(
              { intent: "save", payload: JSON.stringify(request), generationId: active.generationId },
              { method: "post" },
            )
          }
          onDiscard={() => setEditorOpen(false)}
        />
      ) : (
        <>
          <s-section heading="Description">
            {product.descriptionHtml.trim() ? (
              <SafeHtmlPreview html={product.descriptionHtml} />
            ) : (
              <Empty />
            )}
          </s-section>

          <s-section heading="Search engine listing">
            <s-stack direction="block" gap="small">
              <s-stack direction="block" gap="small-400">
                <s-text type="strong">SEO title</s-text>
                {product.seo.title ? <s-text>{product.seo.title}</s-text> : <Empty />}
              </s-stack>
              <s-stack direction="block" gap="small-400">
                <s-text type="strong">SEO description</s-text>
                {product.seo.description ? (
                  <s-text>{product.seo.description}</s-text>
                ) : (
                  <Empty />
                )}
              </s-stack>
            </s-stack>
          </s-section>

          <s-section heading={`Images (${product.images.length})`}>
            {product.images.length === 0 ? (
              <s-paragraph color="subdued">This product has no images.</s-paragraph>
            ) : (
              <s-stack direction="block" gap="base">
                {missingAltCount > 0 && (
                  <s-text tone="caution">
                    {missingAltCount} of {product.images.length} images have no alt text.
                  </s-text>
                )}
                <s-grid gridTemplateColumns="repeat(auto-fill, minmax(160px, 1fr))" gap="base">
                  {product.images.map((image, index) => (
                    <s-stack key={image.id} direction="block" gap="small-300">
                      <s-box border="base" borderRadius="base" overflow="hidden">
                        <s-image
                          src={image.url ?? undefined}
                          alt={image.alt ?? ""}
                          aspectRatio="1/1"
                          objectFit="cover"
                          loading="lazy"
                        ></s-image>
                      </s-box>
                      <s-text color={image.alt ? "base" : "subdued"}>
                        {image.alt || `Image ${index + 1}: no alt text`}
                      </s-text>
                    </s-stack>
                  ))}
                </s-grid>
              </s-stack>
            )}
          </s-section>

          <s-section heading="Tags">
            {product.tags.length === 0 ? (
              <Empty />
            ) : (
              <s-stack direction="inline" gap="small-300">
                {product.tags.map((tag) => (
                  <s-chip key={tag}>{tag}</s-chip>
                ))}
              </s-stack>
            )}
          </s-section>
        </>
      )}

      <s-section slot="aside" heading="Product data sent to AI">
        <s-stack direction="block" gap="small">
          <s-text>
            <s-text type="strong">Type: </s-text>
            {product.productType || "—"}
          </s-text>
          <s-text>
            <s-text type="strong">Vendor: </s-text>
            {product.vendor || "—"}
          </s-text>
          <s-text>
            <s-text type="strong">Status: </s-text>
            {product.status.toLowerCase()}
          </s-text>
        </s-stack>
      </s-section>

      <s-section slot="aside" heading={`Variants (${product.variants.length})`}>
        <s-unordered-list>
          {product.variants.map((variant) => (
            <s-list-item key={variant.id}>
              {variant.title} — {variant.price}
              {variant.sku ? ` (SKU ${variant.sku})` : ""}
            </s-list-item>
          ))}
        </s-unordered-list>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
