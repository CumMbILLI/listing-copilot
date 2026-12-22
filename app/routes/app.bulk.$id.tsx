import { useEffect } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useRevalidator } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";

import { authenticate } from "../shopify.server";
import { cancelBulkJob, getBulkJob } from "../lib/bulk.server";
import { JOB_STATUS_LABELS, isActive, statusTone, summarize } from "../lib/bulk";
import { estimateCostUsd, formatUsd } from "../lib/ai/pricing";
import { productGidToId } from "../lib/shopify-ids";
import { LocalTime } from "../components/LocalTime";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const job = await getBulkJob(session.shop, String(params.id));
  if (!job) throw new Response("Bulk run not found", { status: 404 });
  return { job };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  if (form.get("intent") !== "cancel") throw new Response("Unknown action", { status: 400 });
  return { cancelled: await cancelBulkJob(session.shop, String(params.id)) };
};

const ERROR_LABELS: Record<string, string> = {
  cancelled: "Stopped",
  daily_limit: "Daily limit reached",
  product_missing: "Product deleted",
  no_images: "No images",
  not_configured: "API key not set",
  auth: "API key rejected",
  billing: "Anthropic billing issue",
  timeout: "Timed out",
  rate_limited: "Rate limited",
  overloaded: "Claude overloaded",
  refused: "Declined by Claude",
  truncated: "Answer too long",
  invalid_output: "Invalid answer",
};

const STOP_REASONS: Record<string, string> = {
  daily_limit: "The shop reached its daily generation limit. Remaining products were skipped.",
  not_configured: "The Claude API key isn't set on the server, so the run was stopped.",
  auth: "The Anthropic API rejected the API key, so the run was stopped.",
  billing: "The Anthropic account has a billing problem, so the run was stopped.",
};

export default function BulkRun() {
  const { job } = useLoaderData<typeof loader>();
  const cancel = useFetcher<typeof action>();
  const revalidator = useRevalidator();
  const active = isActive(job.status);
  const p = summarize(job.items);

  // Poll while the run is active.
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      if (revalidator.state === "idle") revalidator.revalidate();
    }, 3000);
    return () => clearInterval(timer);
  }, [active, revalidator]);

  const cost = job.items.reduce<number | null>((sum, i) => {
    if (!i.usage) return sum;
    const c = estimateCostUsd(i.usage);
    return sum === null || c === null ? null : sum + c;
  }, 0);

  return (
    <s-page heading="Bulk run" inlineSize="large">
      <s-link slot="breadcrumb-actions" href="/app/bulk">
        Bulk runs
      </s-link>
      {active && job.status !== "cancelling" && (
        <s-button
          slot="primary-action"
          tone="critical"
          icon="stop-circle"
          loading={cancel.state !== "idle"}
          onClick={() => cancel.submit({ intent: "cancel" }, { method: "post" })}
        >
          Stop
        </s-button>
      )}

      {job.stopReason && STOP_REASONS[job.stopReason] && (
        <s-banner tone="warning">{STOP_REASONS[job.stopReason]}</s-banner>
      )}

      <s-section heading="Progress">
        <s-stack direction="block" gap="small">
          <s-stack direction="inline" gap="small" alignItems="center">
            <s-badge tone={statusTone(job.status)}>{JOB_STATUS_LABELS[job.status]}</s-badge>
            {active && <s-spinner size="base" accessibilityLabel="Bulk run in progress"></s-spinner>}
            <s-text type="strong">
              {p.done} of {p.total} products processed
            </s-text>
          </s-stack>
          <s-text>
            {p.succeeded} drafts ready · {p.failed} failed · {p.skipped} skipped · estimated cost{" "}
            {formatUsd(cost)}
          </s-text>
          <s-text color="subdued">
            Started <LocalTime iso={job.createdAt} />
            {job.finishedAt ? (
              <>
                {" "}
                · finished <LocalTime iso={job.finishedAt} />
              </>
            ) : null}
            . Nothing is saved to Shopify until you review a draft and click Save.
          </s-text>
        </s-stack>
      </s-section>

      <s-section padding="none" accessibilityLabel="Products in this run">
        <s-table>
          <s-table-header-row>
            <s-table-header listSlot="primary">Product</s-table-header>
            <s-table-header listSlot="secondary">Status</s-table-header>
            <s-table-header>Next step</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {job.items.map((item) => (
              <s-table-row key={item.id}>
                <s-table-cell>{item.productTitle}</s-table-cell>
                <s-table-cell>
                  {item.status === "succeeded" ? (
                    <s-badge tone="success">{item.saved ? "Saved" : "Draft ready"}</s-badge>
                  ) : item.status === "failed" ? (
                    <s-badge tone="critical">{ERROR_LABELS[item.errorCode ?? ""] ?? "Failed"}</s-badge>
                  ) : item.status === "skipped" ? (
                    <s-badge tone="neutral">{ERROR_LABELS[item.errorCode ?? ""] ?? "Skipped"}</s-badge>
                  ) : item.status === "running" ? (
                    <s-badge tone="info">Generating…</s-badge>
                  ) : (
                    <s-badge>Waiting</s-badge>
                  )}
                </s-table-cell>
                <s-table-cell>
                  {item.status === "succeeded" && !item.saved ? (
                    <s-link href={`/app/products/${productGidToId(item.productId)}`}>Review draft</s-link>
                  ) : (
                    <s-text color="subdued">—</s-text>
                  )}
                </s-table-cell>
              </s-table-row>
            ))}
          </s-table-body>
        </s-table>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
