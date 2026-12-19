import type {
  Product,
  ProductReturnPolicyDetails,
  ProductReturnPolicyType,
} from "@gorkhacart/shared";

export interface ResolvedProductPolicies {
  returnPolicy: {
    eligible: boolean;
    windowDays: number;
    policyType: ProductReturnPolicyType;
    badgeText: string;
    summary: string;
    conditions: string;
  };
  warrantyPolicy: {
    hasWarranty: boolean;
    durationMonths: number;
    provider: string;
    badgeText: string;
    coverage: string;
    exclusions?: string;
    documentUrl?: string;
  };
}

function formatPolicyTypeBadge(
  policyType: ProductReturnPolicyType,
  windowDays: number
): string {
  if (policyType === "NON_RETURNABLE" || windowDays <= 0) {
    return windowDays === 1 ? "24h Damage Claim" : "Final Sale (No Return)";
  }
  if (policyType === "REPLACEMENT_ONLY") {
    return `${windowDays}d Replacement`;
  }
  if (policyType === "DEFECTIVE_ONLY") {
    return `${windowDays}d Defect Return`;
  }
  return `${windowDays}d Return`;
}

function parseMonthsFromString(text?: string): number {
  if (!text) return 0;
  const yearMatch = text.match(/(\d+)\s*(?:year|yr)/i);
  if (yearMatch) return Number(yearMatch[1]) * 12;
  const monthMatch = text.match(/(\d+)\s*(?:month|mo)/i);
  if (monthMatch) return Number(monthMatch[1]);
  return 0;
}

function parseDaysFromString(text?: string): number | null {
  if (!text) return null;
  const dayMatch = text.match(/(\d+)\s*(?:-|\s)?day/i);
  if (dayMatch) return Number(dayMatch[1]);
  return null;
}

/**
 * Resolves a product's tailored return and warranty policies.
 * Prioritizes explicit Admin-configured fields first, then derives distinct
 * category- and attribute-specific defaults so every product type displays accurate terms.
 */
export function resolveProductPolicies(
  product: Partial<Product>
): ResolvedProductPolicies {
  const catLower = `${product.category || ""} ${product.subcategory || ""}`.toLowerCase();
  const price = Number(product.basePrice || 0);

  // 1. Return Policy Resolution
  let returnPolicy: ResolvedProductPolicies["returnPolicy"];

  if (product.returnPolicyDetails) {
    const d = product.returnPolicyDetails;
    const windowDays = Math.max(0, Math.min(90, Number(d.windowDays) || 0));
    const eligible = d.policyType !== "NON_RETURNABLE" && Boolean(d.eligible);
    returnPolicy = {
      eligible,
      windowDays,
      policyType: d.policyType,
      badgeText: formatPolicyTypeBadge(d.policyType, windowDays),
      summary: d.summary,
      conditions:
        d.conditions ||
        (eligible
          ? `Report unused items in original packaging within ${windowDays} days of delivery.`
          : "Only physical transit damage or wrong item delivered can be claimed within 24 hours."),
    };
  } else if (product.returnPolicySummary && product.returnPolicySummary.trim()) {
    const raw = product.returnPolicySummary.trim();
    const isNonReturnable = /non[-\s]?returnable|no return|final sale/i.test(raw);
    const parsedDays = parseDaysFromString(raw);
    const policyType: ProductReturnPolicyType = isNonReturnable
      ? "NON_RETURNABLE"
      : /replace(?:ment)? only/i.test(raw)
        ? "REPLACEMENT_ONLY"
        : /defect|damaged/i.test(raw)
          ? "DEFECTIVE_ONLY"
          : "FULL_RETURN_OR_REPLACE";
    const windowDays = isNonReturnable ? 1 : parsedDays ?? 7;
    returnPolicy = {
      eligible: !isNonReturnable,
      windowDays,
      policyType,
      badgeText: formatPolicyTypeBadge(policyType, windowDays),
      summary: raw,
      conditions: !isNonReturnable
        ? `Keep packaging and invoice intact when requesting within ${windowDays} days.`
        : "Eligible only for transit breakage or wrong item delivered within 24 hours.",
    };
  } else if (/(food|grocery|snack|tea|coffee|spice|beauty|skin|cosmetic|care|health|perfume)/i.test(catLower)) {
    returnPolicy = {
      eligible: false,
      windowDays: 1,
      policyType: "NON_RETURNABLE",
      badgeText: "Hygiene / Seal Policy",
      summary: "Non-returnable once opened due to hygiene & freshness standards (24h damage/expiry claim).",
      conditions: "Contact support within 24 hours with a photo if sealed items arrive damaged, leaked, or expired.",
    };
  } else if (/(electronic|laptop|mobile|phone|audio|gadget|computer|camera|tv|appliance)/i.test(catLower)) {
    returnPolicy = {
      eligible: true,
      windowDays: 7,
      policyType: "FULL_RETURN_OR_REPLACE",
      badgeText: "7d Seal-Intact Return",
      summary: "7-day return or brand replacement for unopened units or verified hardware DOA.",
      conditions: "Requires original box, serial sticker, invoice, and all bundled accessories.",
    };
  } else if (/(furniture|home|living|kitchen|storage|bath|decor)/i.test(catLower)) {
    returnPolicy = {
      eligible: true,
      windowDays: 3,
      policyType: "REPLACEMENT_ONLY",
      badgeText: "3d Damage Replace",
      summary: "3-day free replacement for damaged parts, cracks, or missing fittings upon delivery.",
      conditions: "Please share an unboxing photo within 3 days of delivery for fast replacement parts.",
    };
  } else if (/(fashion|cloth|apparel|shoe|footwear|wear|bag|saree|dhaka)/i.test(catLower)) {
    returnPolicy = {
      eligible: true,
      windowDays: 10,
      policyType: "FULL_RETURN_OR_REPLACE",
      badgeText: "10d Size Exchange",
      summary: "10-day easy size exchange or return for unworn items with original tags.",
      conditions: "Items must be unwashed, unworn, and returned with original tags intact.",
    };
  } else if (/(handicraft|art|craft|brass|statue|gift|souvenir)/i.test(catLower)) {
    returnPolicy = {
      eligible: true,
      windowDays: 5,
      policyType: "DEFECTIVE_ONLY",
      badgeText: "5d Transit Claim",
      summary: "5-day replacement if handcrafted items are damaged during delivery.",
      conditions: "Minor natural artisan variations are normal; transit breakage is replaced immediately.",
    };
  } else {
    const windowDays = price >= 5000 ? 7 : 5;
    const policyType: ProductReturnPolicyType =
      product.fragile ? "REPLACEMENT_ONLY" : "FULL_RETURN_OR_REPLACE";
    returnPolicy = {
      eligible: true,
      windowDays,
      policyType,
      badgeText: formatPolicyTypeBadge(policyType, windowDays),
      summary: `${windowDays}-day ${product.fragile ? "breakage replacement" : "easy return or exchange"} after delivery.`,
      conditions: `Report unused item in original condition within ${windowDays} days of delivery.`,
    };
  }

  // 2. Warranty Policy Resolution
  let warrantyPolicy: ResolvedProductPolicies["warrantyPolicy"];

  if (product.warrantyDetails) {
    const w = product.warrantyDetails;
    const months = Math.max(0, Number(w.durationMonths) || 0);
    warrantyPolicy = {
      hasWarranty: months > 0,
      durationMonths: months,
      provider: w.provider || "Gorkhacart Seller",
      badgeText: months > 0 ? `${months}m Warranty` : "No Hardware Warranty",
      coverage: w.coverage || (months > 0 ? `${months}-month warranty coverage` : "Covered by delivery inspection check"),
      exclusions: w.exclusions,
      documentUrl: w.documentUrl,
    };
  } else if (product.warranty && product.warranty.trim()) {
    const rawW = product.warranty.trim();
    const months = parseMonthsFromString(rawW);
    const explicitNone = /no warranty|without warranty/i.test(rawW);
    warrantyPolicy = {
      hasWarranty: !explicitNone && months > 0,
      durationMonths: months,
      provider: product.brand || "Manufacturer / Seller",
      badgeText: explicitNone
        ? "No Warranty"
        : months > 0
          ? `${months}m Warranty`
          : "Covered Guarantee",
      coverage: rawW,
    };
  } else if (/(electronic|laptop|mobile|phone|audio|gadget|computer|camera|tv|appliance)/i.test(catLower)) {
    warrantyPolicy = {
      hasWarranty: true,
      durationMonths: 12,
      provider: `${product.brand || "Authorized Brand"} Service Center`,
      badgeText: "12m Brand Warranty",
      coverage: "12-month warranty covering factory hardware & circuit defects.",
      exclusions: "Excludes physical drops, liquid spills, or power-surge burns.",
    };
  } else if (/(furniture|home|living|kitchen|storage|bath)/i.test(catLower)) {
    warrantyPolicy = {
      hasWarranty: true,
      durationMonths: 6,
      provider: product.brand || "Merchant Quality Support",
      badgeText: "6m Structural Warranty",
      coverage: "6-month warranty against rusting, joint failure, or structural defects under normal home use.",
      exclusions: "Excludes overloading beyond rated capacity or intentional damage.",
    };
  } else if (/(food|grocery|snack|tea|coffee|beauty|skin|cosmetic|care|health)/i.test(catLower)) {
    warrantyPolicy = {
      hasWarranty: false,
      durationMonths: 0,
      provider: "Gorkhacart Freshness Check",
      badgeText: "Freshness Guarantee",
      coverage: "Guaranteed authentic, factory-sealed, and well within expiry date upon delivery (no mechanical warranty).",
    };
  } else if (/(fashion|cloth|apparel|shoe|footwear|wear|bag)/i.test(catLower)) {
    warrantyPolicy = {
      hasWarranty: false,
      durationMonths: 0,
      provider: product.brand || "Gorkhacart Quality Check",
      badgeText: "Craft & Stitch Check",
      coverage: "Inspected for fabric quality and stitching accuracy before dispatch (no post-wear mechanical warranty).",
    };
  } else if (/(handicraft|art|craft|brass|statue|gift|souvenir)/i.test(catLower)) {
    warrantyPolicy = {
      hasWarranty: true,
      durationMonths: 3,
      provider: "Nepali Artisan Authenticity Guarantee",
      badgeText: "3m Craft Guarantee",
      coverage: "3-month authenticity & craftsmanship finish guarantee from local Nepali makers.",
    };
  } else {
    const months = price >= 5000 ? 6 : 3;
    warrantyPolicy = {
      hasWarranty: true,
      durationMonths: months,
      provider: product.brand || "Gorkhacart Seller Support",
      badgeText: `${months}m Seller Warranty`,
      coverage: `${months}-month warranty covering verified manufacturing defects.`,
    };
  }

  return { returnPolicy, warrantyPolicy };
}
