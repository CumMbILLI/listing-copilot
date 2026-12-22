// Server-only Admin GraphQL access for products.
// The `.server.ts` suffix keeps this module out of the client bundle.

import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import {
  getContentGaps,
  matchesFilter,
  type ContentGaps,
  type GapFilter,
} from "./content-gaps";

type Admin = AdminApiContext;

// Products fetched per GraphQL request while scanning for gaps.
const SCAN_BATCH = 50;
// Upper bound of products scanned per page view, to keep latency and query cost predictable.
const SCAN_LIMIT = 250;
export const PAGE_SIZE = 25;

const LIST_PRODUCTS_QUERY = `#graphql
  query ListProductsForGaps($first: Int, $last: Int, $after: String, $before: String, $query: String) {
    products(first: $first, last: $last, after: $after, before: $before, query: $query, sortKey: UPDATED_AT, reverse: true) {
      edges {
        cursor
        node {
          id
          title
          status
          description(truncateAt: 120)
          seo { title description }
          featuredMedia { preview { image { url(transform: { maxWidth: 80, maxHeight: 80 }) altText } } }
          mediaCount { count }
          media(first: 10, query: "media_type:IMAGE") { nodes { id alt } }
        }
      }
      pageInfo { hasNextPage hasPreviousPage }
    }
  }`;

const PRODUCT_QUERY = `#graphql
  query ProductForCopilot($id: ID!) {
    product(id: $id) {
      id
      title
      handle
      status
      productType
      vendor
      tags
      description
      descriptionHtml
      seo { title description }
      options { name values }
      variants(first: 50) { nodes { id title sku price } }
      media(first: 50, query: "media_type:IMAGE") {
        nodes {
          id
          alt
          ... on MediaImage {
            image {
              url(transform: { maxWidth: 400 })
              aiUrl: url(transform: { maxWidth: 1024, maxHeight: 1024 })
              width
              height
            }
          }
        }
      }
    }
  }`;

interface ListNode {
  id: string;
  title: string;
  status: string;
  description: string;
  seo: { title: string | null; description: string | null };
  featuredMedia: {
    preview: { image: { url: string; altText: string | null } | null } | null;
  } | null;
  mediaCount: { count: number } | null;
  media: { nodes: Array<{ id: string; alt: string | null }> };
}

interface ListResponse {
  products: {
    edges: Array<{ cursor: string; node: ListNode }>;
    pageInfo: { hasNextPage: boolean; hasPreviousPage: boolean };
  };
}

export interface ProductRow {
  id: string;
  title: string;
  status: string;
  thumbnailUrl: string | null;
  imageCount: number;
  gaps: ContentGaps;
}

export interface ProductPage {
  rows: ProductRow[];
  /** Cursor to continue forward from, or null if there is nothing after. */
  nextCursor: string | null;
  /** Cursor to continue backward from, or null if there is nothing before. */
  prevCursor: string | null;
  /** How many products were scanned to fill this page. */
  scanned: number;
  /** True if we stopped at SCAN_LIMIT before filling the page. */
  scanLimitReached: boolean;
}

async function graphqlJson<T>(
  admin: Admin,
  query: string,
  variables: Record<string, unknown>,
): Promise<T> {
  const response = await admin.graphql(query, { variables });
  const json = (await response.json()) as {
    data?: T;
    errors?: Array<{ message: string }>;
  };
  if (json.errors?.length || !json.data) {
    throw new Error(
      `Admin GraphQL error: ${json.errors?.map((e) => e.message).join("; ") ?? "no data"}`,
    );
  }
  return json.data;
}

/**
 * Admin search syntax cannot filter by "missing description / alt / SEO",
 * so we scan products in batches and filter on our side. We stop once the
 * page is full or SCAN_LIMIT products were checked, and return cursors so
 * the merchant can continue scanning in either direction.
 */
export async function listProductsWithGaps(
  admin: Admin,
  options: {
    filter: GapFilter;
    search: string;
    after?: string | null;
    before?: string | null;
  },
): Promise<ProductPage> {
  const backward = Boolean(options.before);
  const search = options.search.trim();
  let cursor = backward ? options.before! : (options.after ?? null);
  const matched: Array<{ cursor: string; row: ProductRow }> = [];
  let scanned = 0;
  let moreInScanDirection = true;
  let firstScannedCursor: string | null = null;
  let lastScannedCursor: string | null = null;

  while (
    matched.length < PAGE_SIZE &&
    scanned < SCAN_LIMIT &&
    moreInScanDirection
  ) {
    const data = await graphqlJson<ListResponse>(admin, LIST_PRODUCTS_QUERY, {
      ...(backward
        ? { last: SCAN_BATCH, before: cursor }
        : { first: SCAN_BATCH, after: cursor }),
      query: search || null,
    });

    // When paging backward, Shopify returns edges in normal order; walk them
    // from the end so "closest to the starting cursor" comes first.
    const edges = backward
      ? [...data.products.edges].reverse()
      : data.products.edges;

    for (const edge of edges) {
      scanned += 1;
      firstScannedCursor ??= edge.cursor;
      lastScannedCursor = edge.cursor;
      const row = toRow(edge.node);
      if (matchesFilter(row.gaps, options.filter)) {
        matched.push({ cursor: edge.cursor, row });
        if (matched.length === PAGE_SIZE) break;
      }
    }

    if (edges.length === 0) {
      moreInScanDirection = false;
      break;
    }

    const pageInfo = data.products.pageInfo;
    const stoppedEarly = lastScannedCursor !== edges[edges.length - 1].cursor;
    moreInScanDirection =
      stoppedEarly ||
      (backward ? pageInfo.hasPreviousPage : pageInfo.hasNextPage);
    cursor = lastScannedCursor;
  }

  if (backward) matched.reverse();

  // `lastScannedCursor` is the far edge of what we looked at in the scan
  // direction; `firstScannedCursor` is right next to where we started.
  const farCursor = moreInScanDirection ? lastScannedCursor : null;
  const nearCursor = (backward ? options.before : options.after)
    ? firstScannedCursor
    : null;

  return {
    rows: matched.map((m) => m.row),
    nextCursor: backward ? nearCursor : farCursor,
    prevCursor: backward ? farCursor : nearCursor,
    scanned,
    scanLimitReached: scanned >= SCAN_LIMIT && matched.length < PAGE_SIZE,
  };
}

function toRow(node: ListNode): ProductRow {
  return {
    id: node.id,
    title: node.title,
    status: node.status,
    thumbnailUrl: node.featuredMedia?.preview?.image?.url ?? null,
    imageCount: node.mediaCount?.count ?? 0,
    gaps: getContentGaps({
      description: node.description,
      seo: node.seo,
      imageAlts: node.media.nodes.map((m) => m.alt),
    }),
  };
}

export interface ProductDetail {
  id: string;
  title: string;
  handle: string;
  status: string;
  productType: string;
  vendor: string;
  tags: string[];
  description: string;
  descriptionHtml: string;
  seo: { title: string | null; description: string | null };
  options: Array<{ name: string; values: string[] }>;
  variants: Array<{ id: string; title: string; sku: string | null; price: string }>;
  images: Array<{
    id: string;
    alt: string | null;
    url: string | null;
    /** Downscaled copy sent to Claude (keeps image tokens low). */
    aiUrl: string | null;
    width: number | null;
    height: number | null;
  }>;
  gaps: ContentGaps;
}

interface ProductResponse {
  product:
    | (Omit<ProductDetail, "variants" | "images" | "gaps"> & {
        variants: { nodes: ProductDetail["variants"] };
        media: {
          nodes: Array<{
            id: string;
            alt: string | null;
            image?: {
              url: string;
              aiUrl: string;
              width: number | null;
              height: number | null;
            } | null;
          }>;
        };
      })
    | null;
}

export async function getProduct(
  admin: Admin,
  gid: string,
): Promise<ProductDetail | null> {
  const { product } = await graphqlJson<ProductResponse>(admin, PRODUCT_QUERY, {
    id: gid,
  });
  if (!product) return null;

  const images = product.media.nodes.map((m) => ({
    id: m.id,
    alt: m.alt,
    url: m.image?.url ?? null,
    aiUrl: m.image?.aiUrl ?? null,
    width: m.image?.width ?? null,
    height: m.image?.height ?? null,
  }));

  return {
    ...product,
    variants: product.variants.nodes,
    images,
    gaps: getContentGaps({
      description: product.description,
      seo: product.seo,
      imageAlts: images.map((i) => i.alt),
    }),
  };
}
