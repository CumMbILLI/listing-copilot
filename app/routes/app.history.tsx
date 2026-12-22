import { useEffect } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useNavigation, useSearchParams } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";

import { authenticate } from "../shopify.server";
import { listHistory, revertChange } from "../lib/history.server";
import { productGidToId } from "../lib/shopify-ids";
import type { SaveField } from "../lib/save-listing.server";
import { LocalTime } from "../components/LocalTime";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const page = Math.max(1, Number(new URL(request.url).searchParams.get("page")) || 1);
  return listHistory(session.shop, page);
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const form = await request.formData();
  if (form.get("intent") !== "revert") throw new Response("Unknown action", { status: 400 });

  const changeId = String(form.get("changeId") ?? "");
  const result = await revertChange(admin, session.shop, changeId, {
    force: form.get("force") === "true",
  });
  return { changeId, result };
};

const FIELD_LABELS: Record<SaveField, string> = {
  description: "description",
  seoTitle: "SEO title",
  seoDescription: "SEO description",
  tags: "tags",
  imageAlts: "alt text",
};
const fieldList = (fields: SaveField[]) => fields.map((f) => FIELD_LABELS[f]).join(", ");

export default function HistoryPage() {
  const { rows, page, hasNext, total } = useLoaderData<typeof loader>();
  const [, setSearchParams] = useSearchParams();
  const navigation = useNavigation();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const reverting = fetcher.state !== "idle";
  const revert = fetcher.data?.result;

  useEffect(() => {
    if (fetcher.state === "idle" && revert?.ok) shopify.toast.show("Change reverted");
  }, [fetcher.state, revert, shopify]);

  const submitRevert = (changeId: string, force = false) =>
    fetcher.submit({ intent: "revert", changeId, force: String(force) }, { method: "post" });

  return (
    <s-page heading="History" inlineSize="large">
      {revert && !revert.ok && revert.reason === "conflict" && fetcher.data && (
        <s-banner tone="warning" heading="This product changed after the save">
          <s-stack direction="block" gap="small">
            <s-text>
              Changed since: {fieldList(revert.conflicts)}. Reverting will overwrite those edits
              with the values from before the save.
            </s-text>
            <s-stack direction="inline" gap="small">
              <s-button
                variant="primary"
                tone="critical"
                loading={reverting}
                onClick={() => submitRevert(fetcher.data!.changeId, true)}
              >
                Revert anyway
              </s-button>
            </s-stack>
          </s-stack>
        </s-banner>
      )}

      {revert && !revert.ok && revert.reason === "write_failed" && (
        <s-banner tone="critical" heading={revert.message}>
          <s-unordered-list>
            {revert.reverted.length > 0 && <s-list-item>Reverted: {fieldList(revert.reverted)}.</s-list-item>}
            {revert.errors.map((e) => (
              <s-list-item key={e.field}>
                {FIELD_LABELS[e.field]}: {e.message}
              </s-list-item>
            ))}
          </s-unordered-list>
        </s-banner>
      )}

      {revert && !revert.ok && revert.reason !== "conflict" && revert.reason !== "write_failed" && (
        <s-banner tone="critical">{revert.message}</s-banner>
      )}

      {total === 0 ? (
        <s-section>
          <s-paragraph>
            No generations yet. Open a product and click “Generate” to get started.
          </s-paragraph>
        </s-section>
      ) : (
        <s-section padding="none" accessibilityLabel="Generation history">
          <s-table
            paginate
            hasPreviousPage={page > 1}
            hasNextPage={hasNext}
            loading={navigation.state === "loading"}
            onPreviousPage={() => setSearchParams({ page: String(page - 1) })}
            onNextPage={() => setSearchParams({ page: String(page + 1) })}
          >
            <s-table-header-row>
              <s-table-header listSlot="primary">Product</s-table-header>
              <s-table-header listSlot="secondary">Result</s-table-header>
              <s-table-header listSlot="labeled">When</s-table-header>
              <s-table-header listSlot="labeled" format="numeric">
                Tokens
              </s-table-header>
              <s-table-header>Action</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {rows.map((row) => {
                const save = row.changes[0];
                return (
                  <s-table-row key={row.id}>
                    <s-table-cell>
                      <s-link href={`/app/products/${productGidToId(row.productId)}`}>{row.productTitle}</s-link>
                    </s-table-cell>
                    <s-table-cell>
                      {row.status === "failed" ? (
                        <s-badge tone="critical">Failed{row.errorCode ? `: ${row.errorCode}` : ""}</s-badge>
                      ) : !save ? (
                        <s-badge tone="neutral">Not saved</s-badge>
                      ) : save.revertedAt ? (
                        <s-badge tone="warning">Reverted</s-badge>
                      ) : (
                        <s-badge tone="success">Saved: {fieldList(save.fields)}</s-badge>
                      )}
                    </s-table-cell>
                    <s-table-cell>
                      <LocalTime iso={row.createdAt} />
                    </s-table-cell>
                    <s-table-cell>{(row.inputTokens + row.outputTokens).toLocaleString()}</s-table-cell>
                    <s-table-cell>
                      {save && !save.revertedAt ? (
                        <s-button
                          variant="tertiary"
                          icon="undo"
                          accessibilityLabel={`Revert saved changes for ${row.productTitle}`}
                          loading={reverting && fetcher.formData?.get("changeId") === save.id}
                          disabled={reverting}
                          onClick={() => submitRevert(save.id)}
                        >
                          Revert
                        </s-button>
                      ) : (
                        <s-text color="subdued">—</s-text>
                      )}
                    </s-table-cell>
                  </s-table-row>
                );
              })}
            </s-table-body>
          </s-table>
        </s-section>
      )}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
