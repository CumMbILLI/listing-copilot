import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";

import { authenticate } from "../shopify.server";
import { getUsageReport } from "../lib/usage.server";
import { getClaudeConfig } from "../lib/ai/config.server";
import { modelLabel } from "../lib/ai/models";
import { getShopSettings } from "../lib/settings.server";
import { formatUsd } from "../lib/ai/pricing";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const report = await getUsageReport(session.shop, 30);
  const config = getClaudeConfig();
  const settings = await getShopSettings(session.shop);
  const model = config.mock ? "mock" : settings.model === "default" ? config.model : settings.model;
  return { ...report, model: modelLabel(model) };
};

const fmt = (n: number) => n.toLocaleString();

export default function UsagePage() {
  const { today, totals, byDay, days, model } = useLoaderData<typeof loader>();
  const cost = (value: number, incomplete: boolean) => `${formatUsd(value)}${incomplete ? "+" : ""}`;

  return (
    <s-page heading="Usage" inlineSize="base">
      {today.remaining === 0 && (
        <s-banner tone="warning" heading="Daily limit reached">
          New generations are paused until 00:00 UTC.
        </s-banner>
      )}

      <s-section heading="Today (UTC)">
        <s-grid gridTemplateColumns="repeat(auto-fit, minmax(160px, 1fr))" gap="base">
          <s-stack direction="block" gap="small-400">
            <s-text color="subdued">Generations used</s-text>
            <s-heading>
              {today.used} / {today.limit}
            </s-heading>
          </s-stack>
          <s-stack direction="block" gap="small-400">
            <s-text color="subdued">Left today</s-text>
            <s-heading>{today.remaining}</s-heading>
          </s-stack>
          <s-stack direction="block" gap="small-400">
            <s-text color="subdued">Model</s-text>
            <s-heading>{model}</s-heading>
          </s-stack>
        </s-grid>
      </s-section>

      <s-section heading={`Last ${days} days`}>
        <s-stack direction="block" gap="base">
          <s-grid gridTemplateColumns="repeat(auto-fit, minmax(160px, 1fr))" gap="base">
            <s-stack direction="block" gap="small-400">
              <s-text color="subdued">Requests</s-text>
              <s-heading>{fmt(totals.requests)}</s-heading>
              <s-text color="subdued">{fmt(totals.failed)} failed</s-text>
            </s-stack>
            <s-stack direction="block" gap="small-400">
              <s-text color="subdued">Tokens</s-text>
              <s-heading>{fmt(totals.inputTokens + totals.outputTokens)}</s-heading>
              <s-text color="subdued">
                {fmt(totals.inputTokens)} in / {fmt(totals.outputTokens)} out
              </s-text>
            </s-stack>
            <s-stack direction="block" gap="small-400">
              <s-text color="subdued">Estimated cost</s-text>
              <s-heading>{cost(totals.costUsd, totals.costIncomplete)}</s-heading>
              <s-text color="subdued">at list prices</s-text>
            </s-stack>
          </s-grid>
          <s-paragraph color="subdued">
            Estimates use Anthropic&apos;s published per-token prices. Your Anthropic invoice is the
            exact figure. A “+” means some calls used a model without a known price.
          </s-paragraph>
        </s-stack>
      </s-section>

      {byDay.length > 0 && (
        <s-section padding="none" accessibilityLabel="Usage by day">
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Day (UTC)</s-table-header>
              <s-table-header listSlot="labeled" format="numeric">
                Requests
              </s-table-header>
              <s-table-header listSlot="labeled" format="numeric">
                Tokens in
              </s-table-header>
              <s-table-header listSlot="labeled" format="numeric">
                Tokens out
              </s-table-header>
              <s-table-header listSlot="secondary" format="currency">
                Cost
              </s-table-header>
            </s-table-header-row>
            <s-table-body>
              {byDay.map((d) => (
                <s-table-row key={d.day}>
                  <s-table-cell>{d.day}</s-table-cell>
                  <s-table-cell>{fmt(d.requests)}</s-table-cell>
                  <s-table-cell>{fmt(d.inputTokens)}</s-table-cell>
                  <s-table-cell>{fmt(d.outputTokens)}</s-table-cell>
                  <s-table-cell>{cost(d.costUsd, d.costIncomplete)}</s-table-cell>
                </s-table-row>
              ))}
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
