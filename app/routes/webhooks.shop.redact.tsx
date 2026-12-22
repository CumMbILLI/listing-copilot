import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { deleteShopData } from "../lib/shop-data.server";

// Sent 48 hours after a shop uninstalls the app. Erase everything for that shop.
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic } = await authenticate.webhook(request);
  const deleted = await deleteShopData(shop);
  console.log(`Handled ${topic} for ${shop}`, deleted);
  return new Response();
};
