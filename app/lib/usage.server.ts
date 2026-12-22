import db from "../db.server";
import { loadDotEnvOnce } from "./ai/config.server";
import { NOT_BILLED_CODES, aggregateByDay, parseDailyLimit, startOfUtcDay, totals } from "./usage";

export function getDailyLimit(): number {
  loadDotEnvOnce();
  return parseDailyLimit(process.env.DAILY_GENERATION_LIMIT);
}

const billedToday = (shop: string, now: Date) => ({
  shop,
  createdAt: { gte: startOfUtcDay(now) },
  OR: [{ errorCode: null }, { errorCode: { notIn: [...NOT_BILLED_CODES] } }],
});

export async function getDailyUsage(shop: string, now = new Date()) {
  const limit = getDailyLimit();
  const used = await db.generation.count({ where: billedToday(shop, now) });
  return { used, limit, remaining: Math.max(0, limit - used) };
}

export async function getUsageReport(shop: string, days = 30, now = new Date()) {
  const since = new Date(startOfUtcDay(now).getTime() - (days - 1) * 86_400_000);
  const rows = await db.generation.findMany({
    where: {
      shop,
      createdAt: { gte: since },
      OR: [{ errorCode: null }, { errorCode: { notIn: [...NOT_BILLED_CODES] } }],
    },
    select: {
      createdAt: true,
      status: true,
      model: true,
      inputTokens: true,
      outputTokens: true,
      cacheReadInputTokens: true,
      cacheCreationInputTokens: true,
    },
  });
  const byDay = aggregateByDay(rows);
  return { days, byDay, totals: totals(byDay), today: await getDailyUsage(shop, now) };
}
