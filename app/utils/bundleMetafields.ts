import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import type { ProductItem } from "../type";
export interface BundleMetafieldData {
  bundleId: string;
  name: string;
  description: string | null;
  imageUrl: string | null;

  discountType: "percentage" | "fixed" | null;
  discountValue: number | null;

  active: boolean;

  items: {
    productId: string;
    variantId: string | null;
    quantity: number;
    price: number;
    title?: string;
    variantTitle?: string;
    handle?: string;
    image?: string;
  }[];

  originalPrice: number;
  bundlePrice: number;
  totalDiscount: number;

  startDate: string | null;
  endDate: string | null;
}

export async function createOrUpdateBundleProduct(
  admin: AdminApiContext,
  bundleData: {
    bundleId: string;
    name: string;
    description: string;
    imageUrl?: string | null;
    items: ProductItem[];
    discountType: "percentage" | "fixed" | null;
    discountValue: number | null;
    active: boolean;
    startDate: string | null;
    endDate: string | null;
    existingProductGid?: string | null;
  },
  options?: {
    createProduct?: boolean;
    syncToShopMetafield?: boolean;
    syncToVariants?: boolean;
  },
): Promise<{ success: boolean; productGid?: string; error?: string }> {
  const createProduct = options?.createProduct === true;
  const syncToShopMetafield = options?.syncToShopMetafield !== false; // default true
  const syncToVariants = options?.syncToVariants !== false; // default true

  try {
    // 1. TÍNH GIÁ GỐC & DISCOUNT
    const originalPrice = bundleData.items.reduce(
      (sum, item) => sum + item.price,
      0,
    );

    let bundlePrice = originalPrice;
    let totalDiscount = 0;

    if (
      bundleData.discountType &&
      bundleData.discountValue &&
      bundleData.discountValue > 0
    ) {
      if (bundleData.discountType === "percentage") {
        bundlePrice = originalPrice * (1 - bundleData.discountValue / 100);
        totalDiscount = originalPrice - bundlePrice;
      } else if (bundleData.discountType === "fixed") {
        const totalFixedDiscount =
          bundleData.discountValue * bundleData.items.length;
        bundlePrice = Math.max(0, originalPrice - totalFixedDiscount);
        totalDiscount = originalPrice - bundlePrice;
      }
    }

    // 2. DANH SÁCH ITEM (KHÔNG DISCOUNT PER ITEM)
    const items = bundleData.items.map((item) => ({
      productId: item.productId,
      variantId: item.variantId || null,
      quantity: 1,
      price: item.price,
      title: item.title,
      variantTitle: item.variant,
      handle: item.handle,
      image: item.image,
    }));

    // 3. METAFIELD DATA CHO PRODUCT BUNDLE PARENT
    const metafieldData: BundleMetafieldData = {
      bundleId: bundleData.bundleId,
      name: bundleData.name,
      description: bundleData.description,
      imageUrl: bundleData.imageUrl || null,

      discountType: bundleData.discountType,
      discountValue: bundleData.discountValue,

      active: bundleData.active,
      items,

      originalPrice: Math.round(originalPrice * 100) / 100,
      bundlePrice: Math.round(bundlePrice * 100) / 100,
      totalDiscount: Math.round(totalDiscount * 100) / 100,

      startDate: bundleData.startDate,
      endDate: bundleData.endDate,
    };

    // 4. UPDATE PRODUCT BUNDLE (nếu đã có productGid)
    if (createProduct && bundleData.existingProductGid) {
      const response = await admin.graphql(
        `#graphql
        mutation productUpdate($id: ID!, $input: ProductUpdateInput!) {
          productUpdate(id: $id, input: $input) {
            product { id }
            userErrors { field message }
          }
        }`,
        {
          variables: {
            id: bundleData.existingProductGid,
            input: {
              title: bundleData.name,
              descriptionHtml: bundleData.description,
              status: bundleData.active ? "ACTIVE" : "DRAFT",
              metafields: [
                {
                  namespace: "custom",
                  key: "bundle_data",
                  type: "json",
                  value: JSON.stringify(metafieldData),
                },
              ],
            },
          },
        },
      );

      const data = await response.json();
      if (data.data?.productUpdate?.userErrors?.length) {
        return {
          success: false,
          error: data.data.productUpdate.userErrors[0].message,
        };
      }

      return { success: true, productGid: bundleData.existingProductGid };
    }

    let productGid: string | undefined = undefined;

    // 5. CREATE PRODUCT BUNDLE (createProduct === true)
    if (createProduct) {
      const response = await admin.graphql(
        `#graphql
        mutation productCreate($input: ProductInput!) {
          productCreate(input: $input) {
            product { id }
            userErrors { field message }
          }
        }`,
        {
          variables: {
            input: {
              title: `[Bundle] ${bundleData.name}`,
              descriptionHtml: bundleData.description || "",
              status: bundleData.active ? "ACTIVE" : "DRAFT",
              productType: "Bundle",
              vendor: "Bundle App",
              metafields: [
                {
                  namespace: "custom",
                  key: "bundle_data",
                  type: "json",
                  value: JSON.stringify(metafieldData),
                },
              ],
            },
          },
        },
      );

      const data = await response.json();
      if (data.data?.productCreate?.userErrors?.length) {
        return {
          success: false,
          error: data.data.productCreate.userErrors[0].message,
        };
      }

      productGid = data.data?.productCreate?.product?.id;
      if (!productGid) {
        return { success: false, error: "Failed to create bundle product" };
      }
    }

    // 6. SYNC METAFIELDS (SHOP + VARIANTS + PRODUCT has_bundle)
    if (syncToShopMetafield || syncToVariants) {
      // 6.0 bundleMeta nhẹ
      const bundleMeta = {
        bundleId: bundleData.bundleId,
        name: bundleData.name,
        description: bundleData.description,
        imageUrl: bundleData.imageUrl || null,
        discountType: bundleData.discountType,
        discountValue: bundleData.discountValue,
        active: bundleData.active,
        startDate: bundleData.startDate || null,
        endDate: bundleData.endDate || null,
        items: bundleData.items.map((it) => ({
          productId: it.productId,
          variantId: it.variantId || null,
          price: it.price,
          title: it.title || null,
          image: it.image || null,
        })),
      };

      // 6.1 Sync shop-level metafield custom.bundles
      if (syncToShopMetafield) {
        try {
          const shopResp = await admin.graphql(`#graphql
            query GetShopId {
              shop {
                id
              }
            }
          `);
          const shopData = await shopResp.json();
          const shopId = shopData?.data?.shop?.id;

          if (!shopId) {
            console.error("❌ No shopId, skip syncing shop metafield");
          } else {
            const existingResp = await admin.graphql(
              `#graphql
              query GetBundlesMeta($key: String!, $namespace: String!) {
                shop {
                  id
                  metafield(namespace: $namespace, key: $key) {
                    value
                  }
                }
              }`,
              {
                variables: {
                  key: "bundles",
                  namespace: "custom",
                },
              },
            );

            const existingJson = await existingResp.json();
            let existing: any[] = [];

            const raw = existingJson?.data?.shop?.metafield?.value;

            if (raw) {
              try {
                existing = JSON.parse(raw);
              } catch (_e) {
                existing = [];
              }
            }

            const idx = existing.findIndex(
              (b) => b.bundleId === bundleMeta.bundleId,
            );
            if (idx >= 0) existing[idx] = bundleMeta;
            else existing.push(bundleMeta);

            const setResp = await admin.graphql(
              `#graphql
              mutation SetBundlesMetafield($metafields: [MetafieldsSetInput!]!) {
                metafieldsSet(metafields: $metafields) {
                  metafields {
                    id
                    key
                    namespace
                  }
                  userErrors {
                    field
                    message
                  }
                }
              }`,
              {
                variables: {
                  metafields: [
                    {
                      ownerId: shopId,
                      namespace: "custom",
                      key: "bundles",
                      type: "json",
                      value: JSON.stringify(existing),
                    },
                  ],
                },
              },
            );

            const setJson = await setResp.json();
            const userErrors =
              setJson?.data?.metafieldsSet?.userErrors ?? [];
            if (userErrors.length) {
              console.error("❌ Sync Error:", userErrors);
            }
          }
        } catch (err) {
          console.error("❌ Shop metafield sync error:", err);
        }
      }

      // 6.2 Sync variant-level bundle_info + product-level has_bundle
      if (syncToVariants) {
        const metafieldsOps: any[] = [];       // cho variant.bundle_info
        const productMetafieldsOps: any[] = []; // cho product.has_bundle

        const normalizeVariantId = (id: string | null | undefined) => {
          if (!id) return null;
          const s = String(id);
          if (s.startsWith("gid://")) return s;
          if (/^\d+$/.test(s))
            return `gid://shopify/ProductVariant/${s}`;
          return s;
        };

        const normalizeProductId = (id: string | null | undefined) => {
          if (!id) return null;
          const s = String(id);
          if (s.startsWith("gid://")) return s;
          if (/^\d+$/.test(s))
            return `gid://shopify/Product/${s}`;
          return s;
        };

        const productIdsSet = new Set<string>();

        for (const it of bundleData.items) {
          const variantOwnerId = normalizeVariantId(it.variantId);
          const productOwnerId = normalizeProductId(it.productId);

          // Variant-level bundle_info
          if (variantOwnerId) {
            metafieldsOps.push({
              ownerId: variantOwnerId,
              namespace: "custom",
              key: "bundle_info",
              type: "json",
              value: JSON.stringify({
                bundleId: bundleMeta.bundleId,
                name: bundleMeta.name,
                discountType: bundleMeta.discountType,
                discountValue: bundleMeta.discountValue,
              }),
            });
          }

          // Product-level has_bundle = true
          if (productOwnerId) {
            productIdsSet.add(productOwnerId);
          }
        }

        productIdsSet.forEach((ownerId) => {
          productMetafieldsOps.push({
            ownerId,
            namespace: "custom",
            key: "has_bundle",
            type: "boolean",
            value: "true",
          });
        });

        const allOps = [...metafieldsOps, ...productMetafieldsOps];

        if (allOps.length > 0) {
          try {
            const resp = await admin.graphql(
              `#graphql
              mutation metafieldsSet($metafields: [MetafieldsSetInput!]!) {
                metafieldsSet(metafields: $metafields) {
                  metafields { id }
                  userErrors { field message }
                }
              }`,
              { variables: { metafields: allOps } },
            );

            const respJson = await resp.json();
            const userErrors =
              respJson?.data?.metafieldsSet?.userErrors ?? [];
            if (userErrors.length) {
              console.warn("❌ Variant/product metafield sync error:", userErrors);
            }
          } catch (err) {
            console.error("❌ Variant/product metafield sync error:", err);
          }
        }
      }
    }

    return { success: true, productGid };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}



// DELETE BUNDLE PRODUCT

export async function deleteBundleProduct(
  admin: AdminApiContext,
  productGid: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    const response = await admin.graphql(
      `#graphql
      mutation productDelete($id: ID!) {
        productDelete(input: { id: $id }) {
          deletedProductId
          userErrors { field message }
        }
      }`,
      { variables: { id: productGid } },
    );

    const data = await response.json();
    if (data.data?.productDelete?.userErrors?.length) {
      return {
        success: false,
        error: data.data.productDelete.userErrors[0].message,
      };
    }

    return { success: true };
  } catch (error) {
    console.error("Error deleting bundle product:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}