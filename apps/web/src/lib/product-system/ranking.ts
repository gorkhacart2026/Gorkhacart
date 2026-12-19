import type { Product, ProductDeliveryMetrics } from "@gorkhacart/shared";
import { getAllOrders } from "@/app/api/orders/orders-store";
import { getProductEventEngagementMap } from "./events";

/**
 * Calculates real product sales & delivery-rate metrics from persisted orders
 * and engagement telemetry. Uses SKU + productId matching cleanly without
 * fabricating synthetic figures.
 */
export function calculateProductDeliveryMetricsMap(
  products: Product[]
): Map<string, ProductDeliveryMetrics> {
  const result = new Map<string, ProductDeliveryMetrics>();

  // Index product lookup by ID, base SKU, and variant SKUs
  const keyToProductId = new Map<string, string>();
  for (const p of products) {
    if (p.id) keyToProductId.set(p.id.trim().toLowerCase(), p.id);
    if (p.sku) keyToProductId.set(p.sku.trim().toLowerCase(), p.id);
    if (Array.isArray(p.variants)) {
      for (const v of p.variants) {
        if (v.id) keyToProductId.set(v.id.trim().toLowerCase(), p.id);
        if (v.sku) keyToProductId.set(v.sku.trim().toLowerCase(), p.id);
      }
    }
  }

  const orderTotals = new Map<
    string,
    {
      deliveredUnits: number;
      deliveredOrders: Set<string>;
      activeOrderUnits: number;
      nonCancelledOrders: Set<string>;
    }
  >();

  try {
    const orders = getAllOrders();
    for (const order of orders) {
      if (order.status === "cancelled" || order.status === "refunded") {
        continue;
      }
      const isDelivered = order.status === "delivered";
      for (const item of order.items || []) {
        const candidates = [item.id, (item as { productId?: string }).productId, item.sku]
          .filter(Boolean)
          .map((x) => String(x).trim().toLowerCase());
        let matchedProductId: string | undefined;
        for (const key of candidates) {
          const hit = keyToProductId.get(key);
          if (hit) {
            matchedProductId = hit;
            break;
          }
        }
        if (!matchedProductId) continue;

        const agg = orderTotals.get(matchedProductId) || {
          deliveredUnits: 0,
          deliveredOrders: new Set<string>(),
          activeOrderUnits: 0,
          nonCancelledOrders: new Set<string>(),
        };

        const qty = Math.max(1, Number(item.quantity) || 1);
        agg.activeOrderUnits += qty;
        agg.nonCancelledOrders.add(order.id);
        if (isDelivered) {
          agg.deliveredUnits += qty;
          agg.deliveredOrders.add(order.id);
        }
        orderTotals.set(matchedProductId, agg);
      }
    }
  } catch {
    // Orders unavailable -> rely cleanly on telemetry + catalog state
  }

  const engagementMap = getProductEventEngagementMap();

  for (const product of products) {
    const agg = orderTotals.get(product.id);
    const ev = engagementMap.get(product.id);
    const deliveredUnits = agg?.deliveredUnits ?? 0;
    const deliveredOrders = agg?.deliveredOrders.size ?? 0;
    const activeOrderUnits = agg?.activeOrderUnits ?? 0;
    const totalOrders = agg?.nonCancelledOrders.size ?? 0;
    const deliverySuccessRatePct =
      totalOrders > 0 ? Math.round((deliveredOrders / totalOrders) * 100) : 0;

    const viewsScore = ev ? Math.min(20, ev.views * 0.25) : 0;
    const addsScore = ev ? Math.min(30, ev.adds * 3) : 0;
    const eventOrderScore = ev ? ev.orders * 15 : 0;

    const deliveryRankScore =
      Math.round(
        (deliveredUnits * 100 +
          deliveredOrders * 60 +
          deliverySuccessRatePct * 0.5 +
          activeOrderUnits * 25 +
          eventOrderScore +
          addsScore +
          viewsScore) *
          100
      ) / 100;

    result.set(product.id, {
      deliveredUnits,
      deliveredOrders,
      activeOrderUnits,
      deliverySuccessRatePct,
      deliveryRankScore,
    });
  }

  return result;
}

/**
 * Ranks products by real delivery & top-selling velocity first, while keeping
 * deterministic ordering when metrics tie (in-stock first, newest createdAt).
 */
export function rankProductsByDeliveryRate(products: Product[]): Product[] {
  if (!products.length) return [];
  const metricsMap = calculateProductDeliveryMetricsMap(products);

  const enriched = products.map((product) => ({
    ...product,
    deliveryMetrics: metricsMap.get(product.id) ?? {
      deliveredUnits: 0,
      deliveredOrders: 0,
      activeOrderUnits: 0,
      deliverySuccessRatePct: 0,
      deliveryRankScore: 0,
    },
  }));

  enriched.sort((a, b) => {
    const scoreDiff =
      (b.deliveryMetrics?.deliveryRankScore ?? 0) -
      (a.deliveryMetrics?.deliveryRankScore ?? 0);
    if (scoreDiff !== 0) return scoreDiff;

    const stockA = (a.totalStock ?? 0) > 0 ? 1 : 0;
    const stockB = (b.totalStock ?? 0) > 0 ? 1 : 0;
    if (stockB !== stockA) return stockB - stockA;

    const dateDiff = (b.createdAt || "").localeCompare(a.createdAt || "");
    if (dateDiff !== 0) return dateDiff;

    return a.id.localeCompare(b.id);
  });

  return enriched.map((product, idx) => ({
    ...product,
    deliveryMetrics: {
      ...product.deliveryMetrics!,
      rankPosition: idx + 1,
    },
  }));
}

/**
 * Builds an ordered sequential list of alternative option products for a given target product,
 * combining category/brand proximity with delivery-rate rank so options display one after another.
 */
export function getSequentialOptionsForProduct(
  targetProduct: Product,
  rankedPool: Product[],
  maxOptions = 4
): Product[] {
  const blocked = new Set(
    (targetProduct.blockedRelatedIds || []).map((id) => id.trim().toLowerCase())
  );

  const candidates = rankedPool.filter((candidate) => {
    if (candidate.id === targetProduct.id) return false;
    if (
      candidate.sku &&
      targetProduct.sku &&
      candidate.sku.toLowerCase() === targetProduct.sku.toLowerCase()
    ) {
      return false;
    }
    if ((candidate.totalStock ?? 0) <= 0) return false;
    if (
      blocked.has(candidate.id.toLowerCase()) ||
      (candidate.sku && blocked.has(candidate.sku.toLowerCase()))
    ) {
      return false;
    }
    return true;
  });

  const scored = candidates.map((candidate) => {
    let affinity = 0;
    if (
      candidate.category &&
      targetProduct.category &&
      candidate.category.trim().toLowerCase() ===
        targetProduct.category.trim().toLowerCase()
    ) {
      affinity += 50;
    }
    if (
      candidate.subcategory &&
      targetProduct.subcategory &&
      candidate.subcategory.trim().toLowerCase() ===
        targetProduct.subcategory.trim().toLowerCase()
    ) {
      affinity += 25;
    }
    if (
      candidate.brand &&
      targetProduct.brand &&
      candidate.brand.trim().toLowerCase() === targetProduct.brand.trim().toLowerCase()
    ) {
      affinity += 15;
    }
    const totalScore = affinity + (candidate.deliveryMetrics?.deliveryRankScore ?? 0);
    return { candidate, totalScore };
  });

  scored.sort((a, b) => {
    if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
    return (b.candidate.createdAt || "").localeCompare(a.candidate.createdAt || "");
  });

  return scored.slice(0, Math.max(1, maxOptions)).map((entry) => entry.candidate);
}
