// Bulk job states and progress. Pure, client-safe.

export const BULK_MAX_PRODUCTS = 50;

export type BulkJobStatus =
  | "queued"
  | "running"
  | "cancelling"
  | "cancelled"
  | "completed"
  | "limit_reached"
  | "failed";

export type BulkItemStatus = "pending" | "running" | "succeeded" | "failed" | "skipped";

export const ACTIVE_JOB_STATUSES: BulkJobStatus[] = ["queued", "running", "cancelling"];

export function isActive(status: string): boolean {
  return (ACTIVE_JOB_STATUSES as string[]).includes(status);
}

/** Errors that will repeat for every remaining product, so the job stops early. */
export const FATAL_CODES = ["not_configured", "auth", "billing"];

export interface BulkProgress {
  total: number;
  done: number;
  pending: number;
  running: number;
  succeeded: number;
  failed: number;
  skipped: number;
}

export function summarize(items: Array<{ status: string }>): BulkProgress {
  const p: BulkProgress = { total: items.length, done: 0, pending: 0, running: 0, succeeded: 0, failed: 0, skipped: 0 };
  for (const item of items) {
    const s = item.status as BulkItemStatus;
    if (s in p) p[s] += 1;
  }
  p.done = p.succeeded + p.failed + p.skipped;
  return p;
}

/** Final status once no item is pending or running. */
export function finalStatus(current: BulkJobStatus): BulkJobStatus {
  if (current === "cancelling") return "cancelled";
  if (current === "queued" || current === "running") return "completed";
  return current;
}

export const JOB_STATUS_LABELS: Record<BulkJobStatus, string> = {
  queued: "Queued",
  running: "Running",
  cancelling: "Stopping",
  cancelled: "Stopped",
  completed: "Completed",
  limit_reached: "Daily limit reached",
  failed: "Failed",
};

export function statusTone(status: BulkJobStatus) {
  if (isActive(status)) return "info" as const;
  if (status === "completed") return "success" as const;
  if (status === "failed") return "critical" as const;
  return "warning" as const;
}
