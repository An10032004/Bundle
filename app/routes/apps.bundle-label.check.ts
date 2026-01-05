import type { LoaderFunctionArgs, ActionFunctionArgs } from "react-router";
import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";

interface BundleItemLite {
  productId: string;
  variantId: string | null;
  price: number;
  title: string | null;
  image: string | null;
}

interface BundleMetaLite {
  bundleId: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  discountType: "percentage" | "fixed" | null;
  discountValue: number | null;
  active: boolean;
  startDate: string | null;
  endDate: string | null;
  items: BundleItemLite[];
}

export async function loader({ request }: LoaderFunctionArgs) {
  const { admin } = await authenticate.public.appProxy(request);

  try {
    const bundledProductGids = await getBundledProductGidsFromShopMetafield(
      admin as unknown as AdminApiContext,
    );

    const bundledProductHandles = await getHandlesForGids(
        admin as unknown as AdminApiContext,
        bundledProductGids
    );

    return jsonResponse({ bundledProductGids, bundledProductHandles });
  } catch (error) {
    console.error("[BundleLabel] /apps/bundle-label/check loader error:", error);
    return jsonResponse(
      {
        bundledProductGids: [],
        bundledProductHandles: [],
        error:
          error instanceof Error ? error.message : "Unknown error in bundle check (loader)",
      },
      500,
    );
  }
}

export async function action({ request }: ActionFunctionArgs) {
  const { admin } = await authenticate.public.appProxy(request);

  try {
    const body = await request.json().catch(() => null);
    
    const bundledProductGids = await getBundledProductGidsFromShopMetafield(
      admin as unknown as AdminApiContext,
    );

    const bundledProductHandles = await getHandlesForGids(
        admin as unknown as AdminApiContext,
        bundledProductGids
    );

    return jsonResponse({ bundledProductGids, bundledProductHandles });
  } catch (error) {
    console.error("[BundleLabel] /apps/bundle-label/check action error:", error);
    return jsonResponse(
      {
        bundledProductGids: [],
        bundledProductHandles: [],
        error:
          error instanceof Error ? error.message : "Unknown error in bundle check (action)",
      },
      500,
    );
  }
}

async function getHandlesForGids(admin: AdminApiContext, gids: string[]): Promise<string[]> {
    if (!gids || gids.length === 0) return [];

    try {
        // Query nodes to get handles. 
        // Note: Shopify limits nodes query complexity/count. 
        // If gids.length > 50 or so, we might need chunking.
        // Assuming reasonably small bundles for now.
        const response = await admin.graphql(
            `#graphql
            query GetProductHandles($ids: [ID!]!) {
                nodes(ids: $ids) {
                    ... on Product {
                        handle
                    }
                }
            }`,
            {
                variables: { ids: gids }
            }
        );
        
        const data = await response.json();
        const nodes = data?.data?.nodes || [];
        
        return nodes
            .map((node: any) => node?.handle)
            .filter((h: any) => typeof h === 'string');
            
    } catch (e) {
        console.error("[BundleLabel] Failed to fetch handles:", e);
        return [];
    }
}

async function getBundledProductGidsFromShopMetafield(
  admin: AdminApiContext,
): Promise<string[]> {
  const response = await admin.graphql(
    `#graphql
    query GetBundlesMeta {
      shop {
        metafield(namespace: "custom", key: "bundles") {
          value
        }
      }
    }
  `,
  );

  const data = await response.json();
  const rawValue = data?.data?.shop?.metafield?.value;

  if (!rawValue) {
    // console.log("[BundleLabel] No custom.bundles metafield");
    return [];
  }

  let bundles: BundleMetaLite[] = [];
  try {
    const parsed = JSON.parse(rawValue);
    if (Array.isArray(parsed)) {
      bundles = parsed;
    } else {
      console.warn("[BundleLabel] custom.bundles not an array:", parsed);
      return [];
    }
  } catch (e) {
    console.error("[BundleLabel] Failed to parse custom.bundles:", e);
    return [];
  }

  if (!bundles.length) return [];

  const activeBundles = bundles.filter(
    (b) => b && (b.active === undefined || b.active === null || b.active === true),
  );

  if (!activeBundles.length) return [];

  const bundledGidsSet = new Set<string>();

  for (const bundle of activeBundles) {
    for (const item of bundle.items || []) {
      const pid = normalizeProductGid(item.productId);
      if (pid) bundledGidsSet.add(pid);
    }
  }

  return Array.from(bundledGidsSet);
}

function normalizeProductGid(id: string | null | undefined): string | null {
  if (!id) return null;
  const s = String(id);
  if (s.startsWith("gid://shopify/Product/")) return s;
  if (/^\d+$/.test(s)) return "gid://shopify/Product/" + s;
  return null;
}

function jsonResponse(data: any, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}