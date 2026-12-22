import db from "../db.server";
import type { GenerationSettings } from "./ai/prompt";
import { settingsFromRow } from "./settings";

export async function getShopSettings(shop: string): Promise<GenerationSettings> {
  const row = await db.shopSettings.findUnique({ where: { shop } });
  return settingsFromRow(row);
}

export async function saveShopSettings(shop: string, settings: GenerationSettings) {
  const data = {
    language: settings.language,
    tone: settings.tone,
    length: settings.length,
    bannedWords: JSON.stringify(settings.bannedWords),
    model: settings.model,
  };
  await db.shopSettings.upsert({ where: { shop }, create: { shop, ...data }, update: data });
}
