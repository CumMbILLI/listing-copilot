import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";

import { authenticate } from "../shopify.server";
import { createBulkJob, listBulkJobs } from "../lib/bulk.server";
import { JOB_STATUS_LABELS, statusTone, summarize } from "../lib/bulk";
import { LocalTime } from "../components/LocalTime";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  return { jobs: await listBulkJobs(session.shop) };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, session, redirect } = await authenticate.admin(request);
  const form = await request.formData();
  if (form.get("intent") !== "create") throw new Response("Unknown action", { status: 400 });

  let productIds: unknown;
  try {
    productIds = JSON.parse(String(form.get("productIds") ?? "[]"));
  } catch {
    throw new Response("Invalid payload", { status: 400 });
  }
  if (!Array.isArray(productIds) || !productIds.every((id) => typeof id === "string")) {
    throw new Response("Invalid payload", { status: 400 });
  }

  const result = await createBulkJob(admin, session.shop, productIds);
  if (!result.ok) return { ok: false as const, message: result.message };
  throw redirect(`/app/bulk/${result.jobId}`);
};

export default function BulkRuns() {
  const { jobs } = useLoaderData<typeof loader>();

  return (
    <s-page heading="Bulk runs" inlineSize="large">
      {jobs.length === 0 ? (
        <s-section>
          <s-paragraph>
            No bulk runs yet. On the Products page, select products and click “Generate drafts”.
            Drafts are generated in the background; you review and save each one yourself.
          </s-paragraph>
        </s-section>
      ) : (
        <s-section padding="none" accessibilityLabel="Bulk runs">
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Started</s-table-header>
              <s-table-header listSlot="secondary">Status</s-table-header>
              <s-table-header listSlot="labeled">Progress</s-table-header>
              <s-table-header listSlot="labeled" format="numeric">
                Drafts ready
              </s-table-header>
            </s-table-header-row>
            <s-table-body>
              {jobs.map((job) => {
                const p = summarize(job.items);
                return (
                  <s-table-row key={job.id}>
                    <s-table-cell>
                      <s-link href={`/app/bulk/${job.id}`}>
                        <LocalTime iso={job.createdAt} />
                      </s-link>
                    </s-table-cell>
                    <s-table-cell>
                      <s-badge tone={statusTone(job.status)}>{JOB_STATUS_LABELS[job.status]}</s-badge>
                    </s-table-cell>
                    <s-table-cell>
                      {p.done} of {p.total}
                    </s-table-cell>
                    <s-table-cell>{p.succeeded}</s-table-cell>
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
