import type { LoaderFunctionArgs } from "react-router";
import { redirect } from "react-router";

import styles from "./styles.module.css";

// Public landing page. There is deliberately no "enter your shop domain" form:
// App Store apps are installed and opened only from Shopify (App Store or admin).
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);

  // Shopify opens the app with ?shop=…; send it straight to the authenticated app.
  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }
  return null;
};

export default function Landing() {
  return (
    <main className={styles.index}>
      <div className={styles.content}>
        <h1 className={styles.heading}>Listing Copilot</h1>
        <p className={styles.text}>
          Product descriptions, SEO titles and descriptions, image alt text and tags, drafted from
          your product photos. You review every change before it is saved.
        </p>
        <ul className={styles.list}>
          <li>
            <strong>Find gaps</strong>. See which products have no description, alt text or SEO.
          </li>
          <li>
            <strong>Review before saving</strong>. Compare current and generated content field by
            field, edit it, and save only what you choose.
          </li>
          <li>
            <strong>Undo</strong>. Every save is recorded in History and can be reverted.
          </li>
        </ul>
        <p className={styles.text}>Open Listing Copilot from the Apps section of your Shopify admin.</p>
      </div>
    </main>
  );
}
