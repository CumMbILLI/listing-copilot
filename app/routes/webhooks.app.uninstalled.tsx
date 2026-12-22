import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { deleteShopData } from "../lib/shop-data.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  // Verifies the HMAC; an invalid signature gets a 401 before this code runs.
  const { shop, topic } = await authenticate.webhook(request);
  console.log(`Received ${topic} webhook for ${shop}`);

  // Webhooks can arrive more than once; deleting is idempotent.
  // Stopping here also ends any bulk run: its rows are gone and it has no session.
  await deleteShopData(shop);
  return new Response();
};
