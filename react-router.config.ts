import type { Config } from "@react-router/dev/config";

// React Router (7.18.3+) rejects form submissions whose Origin header doesn't
// match request.url exactly, including the scheme. The app runs behind a TLS
// proxy (Cloudflare tunnel in dev, the host's load balancer in production):
// the browser sends `Origin: https://<app host>`, but the Node server sees
// plain http, so every action would fail with "400 Bad Request".
//
// Allow only the app's own host. Cross-site requests are still rejected.
// The value is read when the dev server starts or when the app is built, so
// SHOPIFY_APP_URL must be set at build time in production.
const appUrl = process.env.SHOPIFY_APP_URL || process.env.HOST;

function hostOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

const appHost = hostOf(appUrl);

export default {
  allowedActionOrigins: appHost ? [appHost] : [],
} satisfies Config;
