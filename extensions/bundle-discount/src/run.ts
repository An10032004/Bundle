import type { RunInput, FunctionRunResult } from "../generated/api";
import { DiscountApplicationStrategy } from "../generated/api";

type Line = RunInput["cart"]["lines"][number];

interface BundleGroup {
  bundleId: string;
  discountAmount: number;
  discountType: "fixed" | "percentage";
  unitSize?: number;
  lines: Line[];
}

const EMPTY: FunctionRunResult = {
  discounts: [],
  discountApplicationStrategy: DiscountApplicationStrategy.All,
};

export function run(input: RunInput): FunctionRunResult {
  if (!input.cart?.lines?.length) return EMPTY;

  const discounts: FunctionRunResult["discounts"] = [];
  const bundleGroups = new Map<string, BundleGroup>();

// STEP 1: Gom line theo _bundle_id + _bundle_instance_id (nếu có)


for (const line of input.cart.lines) {
  if (!isBundleLine(line)) continue;

  let bundleId =
    getAttribute(line, "_bundle_id") ?? getAttribute(line, "bundle_id");

  if (!bundleId) {
    const meta = getMerchBundleMeta(line);
    bundleId =
      getAttribute(line, "bundle_name") ??
      getAttribute(line, "_bundle_name") ??
      meta?.bundleId ??
      meta?.bundle_id ??
      meta?.bundleName ??
      meta?.bundle_name ??
      null;
  }
  if (!bundleId) continue;

  // Lấy instanceId (mỗi lần add bundle khác nhau)
  const instanceId =
    getAttribute(line, "_bundle_instance_id") ??
    getAttribute(line, "bundle_instance_id") ??
    "";

  // Dùng bundleId + instanceId làm key group
  const groupKey = instanceId ? `${bundleId}::${instanceId}` : bundleId;

  const perLineDiscountAmount = Number(
    getAttribute(line, "_bundle_discount_value") ?? 0,
  );
  const perLineDiscountType =
    getAttribute(line, "_bundle_discount_type") === "fixed"
      ? "fixed"
      : "percentage";

  const metaForUnit = getMerchBundleMeta(line);
  const unitSizeFromAttr = Number(
    getAttribute(line, "_bundle_unit_size") ??
      getAttribute(line, "bundle_unit_size") ??
      (metaForUnit?.unitSize ?? metaForUnit?.bundleSize ?? null) ??
      NaN,
  );
  const unitSize =
    !isNaN(unitSizeFromAttr) && unitSizeFromAttr > 0
      ? unitSizeFromAttr
      : undefined;

  if (!bundleGroups.has(groupKey)) {
    bundleGroups.set(groupKey, {
      bundleId,
      discountAmount: perLineDiscountAmount,
      discountType: perLineDiscountType,
      unitSize,
      lines: [],
    });
  } else {
    const bg = bundleGroups.get(groupKey)!;
    if (bg.discountType === perLineDiscountType) {
      bg.discountAmount = Math.max(bg.discountAmount, perLineDiscountAmount);
    } else if (perLineDiscountType === "percentage") {
      bg.discountType = "percentage";
      bg.discountAmount = Math.max(bg.discountAmount, perLineDiscountAmount);
    }
    if (!bg.unitSize && unitSize) {
      bg.unitSize = unitSize;
    }
  }

  bundleGroups.get(groupKey)!.lines.push(line);
}

  // STEP 2: Áp discount

 // STEP 2: Áp discount cho TẤT CẢ quantity trong từng nhóm bundle

for (const bundle of bundleGroups.values()) {
  if (bundle.discountAmount <= 0) continue;

  for (const line of bundle.lines) {
    const lineQty = line.quantity ?? 1;
    if (lineQty <= 0) continue;

    // Giá 1 đơn vị, từ cost.amountPerQuantity.amount
    const unitPrice =
      parseFloat((line as any).cost?.amountPerQuantity?.amount ?? "0") || 0;

    if (bundle.discountType === "percentage") {
      // Giảm theo % cho toàn bộ line
      discounts.push({
        targets: [{ cartLine: { id: line.id } }],
        value: {
          percentage: { value: bundle.discountAmount },
        },
      });
    } else {
      // Giảm fixed per-unit * quantity
      const discountNum = lineQty * bundle.discountAmount;
      if (discountNum <= 0) continue;

      discounts.push({
        targets: [{ cartLine: { id: line.id } }],
        value: {
          fixedAmount: {
            amount: discountNum.toFixed(2),
          },
        },
      });
    }
  }
}

  return {
    discounts,
    discountApplicationStrategy: DiscountApplicationStrategy.All,
  };
}

/* ---------------- helpers ---------------- */

function isBundleLine(line: Line): boolean {
  // Check both underscored and plain properties set by Liquid (e.g., properties.is_bundle)
  const attr =
    getAttribute(line, "_is_bundle") ?? getAttribute(line, "_is_bundle_item") ?? getAttribute(line, "is_bundle");
  if (attr === "true") return true;

  // Also accept bundle_name marker on item properties
  const bundleNameAttr =
    getAttribute(line, "bundle_name") ?? getAttribute(line, "_bundle_name");
  if (bundleNameAttr) return true;

  // Also accept explicit bundle discount value present on line
  const bundleDiscountAttr =
    getAttribute(line, "_bundle_discount_value") ?? getAttribute(line, "bundle_discount_value");
  if (bundleDiscountAttr != null) return true;

  // Check if bundle_id attribute is present
  const bundleIdAttr =
    getAttribute(line, "bundle_id") ?? getAttribute(line, "_bundle_id");
  if (bundleIdAttr) return true;

  const meta = getMerchBundleMeta(line);
  return !!(
    meta &&
    (meta.bundleId || meta.bundle_id || meta.bundleName || meta.bundle_name)
  );
}

function getAttribute(line: Line, key: string): string | null {
  try {
    const asPlain = key.replace(/^_/, "");
    const camel = asPlain.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

    const tryKeys = [key, asPlain, camel];
    for (const k of tryKeys) {
      const v = (line as any)[k];
      if (v != null) {
        if (typeof v === "object" && v.value != null) return String(v.value);
        if (
          typeof v === "string" ||
          typeof v === "number" ||
          typeof v === "boolean"
        )
          return String(v);
      }
    }

    const attr = line.attribute?.(key)?.value ?? null;
    if (attr != null) return attr;

    // Check specific aliases from run.graphql
    if (key === "_bundle_name" || key === "bundle_name") {
      if ((line as any).bundleName?.value) return (line as any).bundleName.value;
    }
    if (key === "_bundle_discount_value" || key === "bundle_discount_value") {
      if ((line as any).bundleDiscountValue?.value) return (line as any).bundleDiscountValue.value;
    }
    if (key === "_bundle_discount_type" || key === "bundle_discount_type") {
      if ((line as any).bundleDiscountType?.value) return (line as any).bundleDiscountType.value;
    }

    const meta = getMerchBundleMeta(line);
    if (!meta) return null;

    switch (key) {
      case "_is_bundle":
      case "is_bundle":
        return meta.bundleId || meta.bundle_id ? "true" : null;
      case "_bundle_id":
      case "bundle_id":
        return meta.bundleId ?? meta.bundle_id ?? null;
      case "_bundle_name":
      case "bundle_name":
        return meta.bundleName ?? meta.bundle_name ?? null;
      case "_bundle_discount_value":
      case "bundle_discount_value":
        return meta.discountValue != null
          ? String(meta.discountValue)
          : meta.discount_value != null
            ? String(meta.discount_value)
            : null;
      case "_bundle_discount_type":
      case "bundle_discount_type":
        return meta.discountType ?? meta.discount_type ?? null;
      default:
        return null;
    }
  } catch {
    return null;
  }
}

function getMerchBundleMeta(line: Line): any | null {
  try {
    const raw = (line as any).merchandise?.metafield?.value;
    if (!raw) return null;
    return typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return null;
  }
}