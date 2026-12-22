import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";

// Listing Copilot stores no customer or order data, so there is nothing to erase.
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic } = await authenticate.webhook(request);
  console.log(`Handled ${topic} for ${shop}: no customer data stored`);
  return new Response();
};
