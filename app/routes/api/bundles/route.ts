import { json } from "react-router";
import { authenticate } from "../../shopify.server";
import db from "../../db.server";

export async function loader({ request }: any) {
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

  const bundles = await db.bundle.findMany({
    where: { active: true, shopDomain },
    include: { items: true },
    orderBy: { createdAt: "desc" },
  });

  const result = bundles.map((b) => {
    const original = (b.items || []).reduce((s, it) => s + (it.price || 0), 0);
    const bundlePrice = b.bundlePrice ?? original;
    const totalDiscount = Math.max(0, original - bundlePrice);

    return {
      id: b.id,
      name: b.name,
      description: b.description,
      imageUrl: b.imageUrl,
      discountType: b.discountType,
      discountValue: b.discountValue,
      originalPrice: original,
      bundlePrice,
      totalDiscount,
      items: b.items.map((it) => ({
        productId: it.productId,
        variantId: it.variantId,
        price: it.price,
        title: it.productTitle,
        image: it.imageUrl,
      })),
    };
  });

  return json(result);
}
