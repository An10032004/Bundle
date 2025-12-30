import { json } from "react-router";
import { authenticate } from "../../../shopify.server";
import db from "../../../db.server";

export async function loader({ request, params }: any) {
  // Support App Proxy requests from storefront: Shopify sets x-shopify-shop-domain header
  let shopDomain: string | null = request.headers.get("x-shopify-shop-domain");

  // If not an app proxy request, require admin auth to identify shop
  if (!shopDomain) {
    try {
      const { session } = await authenticate.admin(request);
      shopDomain = session?.shop ?? null;
    } catch (err) {
      return json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  const { bundleId } = params;
  if (!bundleId) return json({ error: "bundleId required" }, { status: 400 });

  const bundle = await db.bundle.findFirst({
    where: { id: bundleId, shopDomain },
    include: { items: true },
  });

  if (!bundle) return json({ error: "not found" }, { status: 404 });

  const original = (bundle.items || []).reduce((s, it) => s + (it.price || 0), 0);
  const bundlePrice = bundle.bundlePrice ?? original;
  const totalDiscount = Math.max(0, original - bundlePrice);

  return json({
    id: bundle.id,
    name: bundle.name,
    description: bundle.description,
    imageUrl: bundle.imageUrl,
    discountType: bundle.discountType,
    discountValue: bundle.discountValue,
    originalPrice: original,
    bundlePrice,
    totalDiscount,
    items: bundle.items.map((it) => ({
      productId: it.productId,
      variantId: it.variantId,
      price: it.price,
      title: it.productTitle,
      image: it.imageUrl,
    })),
  });
}
