import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";

// Listing Copilot stores no customer or order data: only products, generated
// drafts and usage. There is nothing to send to the merchant, so we acknowledge.
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic } = await authenticate.webhook(request);
  console.log(`Handled ${topic} for ${shop}: no customer data stored`);
  return new Response();
};
