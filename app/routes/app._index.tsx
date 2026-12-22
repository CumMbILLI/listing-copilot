import { useEffect, useState } from "react";
import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import {
  Form,
  useFetcher,
  useLoaderData,
  useNavigation,
  useSearchParams,
} from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";

import { authenticate } from "../shopify.server";
import { listProductsWithGaps } from "../lib/products.server";
import { parseGapFilter, type GapFilter } from "../lib/content-gaps";
import { productGidToId } from "../lib/shopify-ids";
import { BULK_MAX_PRODUCTS } from "../lib/bulk";
import { getDailyUsage } from "../lib/usage.server";
import type { action as bulkAction } from "./app.bulk._index";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const url = new URL(request.url);

  const filter = parseGapFilter(url.searchParams.get("filter"));
  const search = url.searchParams.get("q") ?? "";
  const page = await listProductsWithGaps(admin, {
    filter,
    search,
    after: url.searchParams.get("after"),
    before: url.searchParams.get("before"),
  });

  return { filter, search, ...page, usage: await getDailyUsage(session.shop) };
};

const FILTER_LABELS: Record<GapFilter, string> = {
  all: "All products",
  description: "No description",
  alt: "Missing alt text",
  seo: "No SEO",
};

export default function ProductsIndex() {
  const { filter, search, rows, nextCursor, prevCursor, scanned, scanLimitReached, usage } =
    useLoaderData<typeof loader>();
  const bulk = useFetcher<typeof bulkAction>();

  // Selection lives in React state: it drives the count, the payload and "select all".
  const [selected, setSelected] = useState<string[]>([]);
  const pageIds = rows.map((r) => r.id);
  const pageKey = pageIds.join(",");
  useEffect(() => setSelected([]), [pageKey]);
  const allSelected = rows.length > 0 && selected.length === rows.length;
  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const toggleAll = () => setSelected(allSelected ? [] : pageIds);
  const startBulk = () =>
    bulk.submit(
      { intent: "create", productIds: JSON.stringify(selected) },
      { method: "post", action: "/app/bulk" },
    );
  const bulkError = bulk.state === "idle" && bulk.data && !bulk.data.ok ? bulk.data.message : null;
  const overLimit = selected.length > usage.remaining;
  const [searchParams, setSearchParams] = useSearchParams();
  const navigation = useNavigation();
  const isLoading = navigation.state === "loading";

  // Changing filter or search resets pagination.
  const setFilter = (next: GapFilter) => {
    const params = new URLSearchParams(searchParams);
    params.delete("after");
    params.delete("before");
    if (next === "all") params.delete("filter");
    else params.set("filter", next);
    setSearchParams(params);
  };

  const goToCursor = (key: "after" | "before", cursor: string | null) => {
    if (!cursor) return;
    const params = new URLSearchParams(searchParams);
    params.delete("after");
    params.delete("before");
    params.set(key, cursor);
    setSearchParams(params);
  };

  return (
    <s-page heading="Listing Copilot" inlineSize="large">
      {bulkError && (
        <s-banner tone="critical" heading="Couldn't start the bulk run">
          {bulkError}
        </s-banner>
      )}
      <s-section padding="none" accessibilityLabel="Products">
        <s-table
          paginate
          hasNextPage={Boolean(nextCursor)}
          hasPreviousPage={Boolean(prevCursor)}
          loading={isLoading}
          onNextPage={() => goToCursor("after", nextCursor)}
          onPreviousPage={() => goToCursor("before", prevCursor)}
        >
          {selected.length > 0 ? (
            <s-box slot="filters" padding="small" background="strong" borderRadius="base">
              <s-stack direction="inline" gap="base" alignItems="center" justifyContent="space-between">
                <s-stack direction="block" gap="small-400">
                  <s-text type="strong">
                    {selected.length} of {rows.length} selected
                  </s-text>
                  <s-text color="subdued">
                    {usage.remaining} of {usage.limit} generations left today
                    {overLimit ? " — the run stops when the limit is reached" : ""}
                  </s-text>
                </s-stack>
                <s-stack direction="inline" gap="small">
                  <s-button variant="tertiary" onClick={() => setSelected([])}>
                    Clear
                  </s-button>
                  <s-button
                    variant="primary"
                    icon="wand"
                    loading={bulk.state !== "idle"}
                    disabled={selected.length > BULK_MAX_PRODUCTS || usage.remaining === 0}
                    onClick={startBulk}
                  >
                    Generate drafts
                  </s-button>
                </s-stack>
              </s-stack>
            </s-box>
          ) : (
          <s-stack slot="filters" direction="block" gap="small-200">
            <Form method="get">
              {filter !== "all" && (
                <input type="hidden" name="filter" value={filter} />
              )}
              <s-grid gridTemplateColumns="1fr auto" gap="small-200">
                <s-search-field
                  label="Search products"
                  labelAccessibilityVisibility="exclusive"
                  name="q"
                  placeholder="Search by title, vendor, type…"
                  defaultValue={search}
                ></s-search-field>
                <s-button type="submit" variant="secondary">
                  Search
                </s-button>
              </s-grid>
            </Form>
            <s-stack direction="inline" gap="small-200">
              {(Object.keys(FILTER_LABELS) as GapFilter[]).map((key) => (
                <s-clickable-chip
                  key={key}
                  color={key === filter ? "strong" : "base"}
                  accessibilityLabel={`Show: ${FILTER_LABELS[key]}${key === filter ? " (selected)" : ""}`}
                  onClick={() => setFilter(key)}
                >
                  {FILTER_LABELS[key]}
                </s-clickable-chip>
              ))}
            </s-stack>
          </s-stack>
          )}

          <s-table-header-row>
            <s-table-header listSlot="primary">
              <s-stack direction="inline" gap="small" alignItems="center">
                <s-checkbox
                  checked={allSelected}
                  indeterminate={selected.length > 0 && !allSelected}
                  onChange={toggleAll}
                  accessibilityLabel="Select all products on this page"
                ></s-checkbox>
                <s-text>Product</s-text>
              </s-stack>
            </s-table-header>
            <s-table-header listSlot="inline">Status</s-table-header>
            <s-table-header listSlot="labeled" format="numeric">
              Images
            </s-table-header>
            <s-table-header listSlot="secondary">Missing</s-table-header>
          </s-table-header-row>

          <s-table-body>
            {rows.map((row) => {
              const missing = (
                ["description", "alt", "seo"] as const
              ).filter((key) => row.gaps[key]);
              return (
                <s-table-row key={row.id}>
                  <s-table-cell>
                    <s-stack direction="inline" gap="small" alignItems="center">
                      <s-checkbox
                        checked={selected.includes(row.id)}
                        onChange={() => toggle(row.id)}
                        accessibilityLabel={`Select ${row.title}`}
                      ></s-checkbox>
                      <s-thumbnail
                        src={row.thumbnailUrl ?? undefined}
                        alt=""
                        size="small"
                      ></s-thumbnail>
                      <s-link href={`/app/products/${productGidToId(row.id)}`}>
                        {row.title}
                      </s-link>
                    </s-stack>
                  </s-table-cell>
                  <s-table-cell>
                    <s-badge tone={row.status === "ACTIVE" ? "success" : "neutral"}>
                      {row.status.toLowerCase()}
                    </s-badge>
                  </s-table-cell>
                  <s-table-cell>{row.imageCount}</s-table-cell>
                  <s-table-cell>
                    {missing.length === 0 ? (
                      <s-badge tone="success">Complete</s-badge>
                    ) : (
                      <s-stack direction="inline" gap="small-300">
                        {missing.map((key) => (
                          <s-badge key={key} tone="warning">
                            {FILTER_LABELS[key]}
                          </s-badge>
                        ))}
                      </s-stack>
                    )}
                  </s-table-cell>
                </s-table-row>
              );
            })}
          </s-table-body>
        </s-table>
      </s-section>

      {rows.length === 0 && (
        <s-section>
          <s-paragraph>
            {filter === "all"
              ? "No products found."
              : `No products matching “${FILTER_LABELS[filter]}” on this page.`}
          </s-paragraph>
        </s-section>
      )}

      <s-paragraph color="subdued">
        Checked {scanned} products for this page
        {scanLimitReached ? " (scan limit reached — use “Next” to keep looking)" : ""}.
      </s-paragraph>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
