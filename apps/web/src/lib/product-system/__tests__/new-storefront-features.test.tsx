import fs from "node:fs";
import path from "node:path";
import React from "react";
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { NextRequest } from "next/server";
import type { Product } from "@gorkhacart/shared";
import { resolveDataDir } from "@/lib/data-dir";
import { CUSTOMER_SESSION_COOKIE, seal } from "@/lib/session";
import {
  getSequentialOptionsForProduct,
  rankProductsByDeliveryRate,
} from "@/lib/product-system/ranking";
import { resolveProductPolicies } from "@/lib/product-system/policies";
import {
  analyzeCommentSentiment,
  listProductReviews,
  submitQuickProductComment,
} from "@/lib/product-system/reviews";
import {
  GET as reviewsGet,
  POST as reviewsPost,
} from "@/app/api/catalog/products/[id]/reviews/route";
import { POST as returnsPost } from "@/app/api/orders/returns/route";
import { ProductCard } from "@/components/ProductCard";
import { SequentialProductShowcase } from "@/components/SequentialProductShowcase";
import { ProductDetailInteractive } from "@/components/ProductDetailInteractive";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
  }),
}));

vi.mock("@/store/cart-store", () => ({
  useCartStore: (selector?: (state: { addItem: () => void }) => unknown) => {
    const state = { addItem: vi.fn() };
    return typeof selector === "function" ? selector(state) : state;
  },
}));

const DATA_DIR = resolveDataDir();
const SNAPSHOT_FILES = [
  "products.json",
  "orders.json",
  "product_reviews.json",
  "product_events.json",
  "customer_returns.json",
];
const BACKUPS = new Map<string, string | null>();

function snapshotFiles() {
  for (const file of SNAPSHOT_FILES) {
    const full = path.join(DATA_DIR, file);
    BACKUPS.set(file, fs.existsSync(full) ? fs.readFileSync(full, "utf-8") : null);
  }
}

function restoreFiles() {
  for (const [file, content] of BACKUPS.entries()) {
    const full = path.join(DATA_DIR, file);
    if (content === null) {
      if (fs.existsSync(full)) fs.unlinkSync(full);
    } else {
      fs.writeFileSync(full, content, "utf-8");
    }
  }
}

const TEST_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function makeCustomerRequest(
  urlPath: string,
  method: string,
  body: unknown,
  customerId: string
): NextRequest {
  const token = seal({
    id: customerId,
    name: "Sita Gurung",
    email: `${customerId}@example.com`,
    role: "customer",
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
  });
  return new NextRequest(new URL(urlPath, "http://localhost:3000"), {
    method,
    headers: {
      "content-type": "application/json",
      origin: "http://localhost:3000",
      cookie: `${CUSTOMER_SESSION_COOKIE}=${token}`,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

function writeTestProducts(products: Product[]) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(DATA_DIR, "products.json"),
    JSON.stringify(products, null, 2),
    "utf-8"
  );
}

function writeTestOrders(orders: Record<string, unknown>[]) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(DATA_DIR, "orders.json"),
    JSON.stringify(orders, null, 2),
    "utf-8"
  );
}

describe("Storefront Upgrades: Delivery Ranking, Sequential Options, Pastel Cards, Emoji Comments & Return/Warranty Policies", () => {
  const origEnv = { ...process.env };
  snapshotFiles();

  beforeEach(() => {
    process.env = { ...origEnv, SESSION_SECRET: TEST_SECRET };
    for (const file of SNAPSHOT_FILES) {
      const full = path.join(DATA_DIR, file);
      if (fs.existsSync(full)) fs.unlinkSync(full);
    }
  });

  afterAll(() => {
    process.env = origEnv;
    restoreFiles();
  });

  it("ranks products by verified delivery rate first and builds sequential option sequences", () => {
    const prodA: Product = {
      id: "prod-a",
      name: "Standard Wooden Rack",
      sku: "GK-FUR-A",
      brand: "GorkhaKart Living",
      category: "Furniture",
      basePrice: 1800,
      totalStock: 10,
      isActive: true,
      images: ["/product-placeholder.svg"],
      createdAt: "2026-10-01T00:00:00.000Z",
    };
    const prodB: Product = {
      id: "prod-b",
      name: "Corner Stainless Bath Shelf",
      sku: "GK-FUR-B",
      brand: "Space Nepal",
      category: "Furniture",
      basePrice: 2500,
      totalStock: 12,
      isActive: true,
      images: ["/product-placeholder.svg"],
      createdAt: "2026-09-15T00:00:00.000Z",
    };
    const prodC: Product = {
      id: "prod-c",
      name: "Wall Mirror Organizer",
      sku: "GK-FUR-C",
      brand: "Space Nepal",
      category: "Furniture",
      basePrice: 2200,
      totalStock: 8,
      isActive: true,
      images: ["/product-placeholder.svg"],
      createdAt: "2026-10-05T00:00:00.000Z",
    };

    writeTestProducts([prodA, prodB, prodC]);
    writeTestOrders([
      {
        id: "ord-1",
        orderNumber: "ORD-1",
        customerId: "cust-1",
        customerName: "Sita",
        customerEmail: "sita@example.com",
        province: "Bagmati",
        city: "Kathmandu",
        status: "delivered",
        totalAmount: 10000,
        subtotalNpr: 10000,
        shippingNpr: 0,
        items: [
          {
            id: prodB.id,
            productId: prodB.id,
            sku: prodB.sku,
            name: prodB.name,
            category: "Furniture",
            sellerId: "sel-1",
            quantity: 4,
            unitPriceNpr: 2500,
            lineTotalNpr: 10000,
          },
        ],
        createdAt: "2026-10-10T00:00:00.000Z",
        updatedAt: "2026-10-12T00:00:00.000Z",
      },
      {
        id: "ord-2",
        orderNumber: "ORD-2",
        customerId: "cust-2",
        customerName: "Ram",
        customerEmail: "ram@example.com",
        province: "Bagmati",
        city: "Lalitpur",
        status: "delivered",
        totalAmount: 2200,
        subtotalNpr: 2200,
        shippingNpr: 0,
        items: [
          {
            id: prodC.id,
            productId: prodC.id,
            sku: prodC.sku,
            name: prodC.name,
            category: "Furniture",
            sellerId: "sel-1",
            quantity: 1,
            unitPriceNpr: 2200,
            lineTotalNpr: 2200,
          },
        ],
        createdAt: "2026-10-11T00:00:00.000Z",
        updatedAt: "2026-10-12T00:00:00.000Z",
      },
    ]);

    const ranked = rankProductsByDeliveryRate([prodA, prodB, prodC]);
    expect(ranked[0].id).toBe("prod-b");
    expect(ranked[0].deliveryMetrics?.deliveredUnits).toBe(4);
    expect(ranked[0].deliveryMetrics?.rankPosition).toBe(1);
    expect(ranked[1].id).toBe("prod-c");
    expect(ranked[2].id).toBe("prod-a");

    const options = getSequentialOptionsForProduct(ranked[0], ranked, 4);
    expect(options.map((o) => o.id)).toEqual(["prod-c", "prod-a"]);
  });

  it("derives distinct per-product return & warranty policies and enforces them on /api/orders/returns", async () => {
    const electronicsProduct: Product = {
      id: "elec-1",
      name: "Wireless Mechanical Keyboard",
      sku: "GK-ELC-KB1",
      brand: "TechNepal",
      category: "Electronics",
      basePrice: 6500,
      totalStock: 10,
      isActive: true,
      images: ["/product-placeholder.svg"],
    };
    const snackProduct: Product = {
      id: "food-1",
      name: "Ilam Orthodox Loose Tea 250g",
      sku: "GK-TEA-01",
      brand: "Himalayan Tea House",
      category: "Food & Groceries",
      basePrice: 650,
      totalStock: 25,
      isActive: true,
      images: ["/product-placeholder.svg"],
    };

    const elecPolicy = resolveProductPolicies(electronicsProduct);
    const snackPolicy = resolveProductPolicies(snackProduct);

    expect(elecPolicy.returnPolicy.policyType).toBe("FULL_RETURN_OR_REPLACE");
    expect(elecPolicy.returnPolicy.windowDays).toBeGreaterThanOrEqual(7);
    expect(elecPolicy.warrantyPolicy.hasWarranty).toBe(true);

    expect(snackPolicy.returnPolicy.policyType).toBe("NON_RETURNABLE");
    expect(snackPolicy.returnPolicy.eligible).toBe(false);
    expect(snackPolicy.warrantyPolicy.hasWarranty).toBe(false);

    writeTestProducts([electronicsProduct, snackProduct]);
    writeTestOrders([
      {
        id: "ord-policy-1",
        orderNumber: "ORD-POL-1",
        customerId: "cust-pol-1",
        customerName: "Sita Gurung",
        customerEmail: "sita@example.com",
        province: "Bagmati",
        city: "Kathmandu",
        status: "delivered",
        totalAmount: 7150,
        subtotalNpr: 7150,
        shippingNpr: 0,
        items: [
          {
            id: "line-snack",
            productId: snackProduct.id,
            sku: snackProduct.sku,
            name: snackProduct.name,
            category: snackProduct.category,
            sellerId: "sel-1",
            quantity: 1,
            unitPriceNpr: 650,
            unitPriceCents: 65000,
            lineTotalNpr: 650,
          },
          {
            id: "line-elec",
            productId: electronicsProduct.id,
            sku: electronicsProduct.sku,
            name: electronicsProduct.name,
            category: electronicsProduct.category,
            sellerId: "sel-1",
            quantity: 1,
            unitPriceNpr: 6500,
            unitPriceCents: 650000,
            lineTotalNpr: 6500,
          },
        ],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ]);

    // Mind-change return on non-returnable grocery/tea product must be rejected (400)
    const blockedRes = await returnsPost(
      makeCustomerRequest(
        "/api/orders/returns",
        "POST",
        {
          orderId: "ord-policy-1",
          itemId: "line-snack",
          reason: "size_not_fitting",
          customerNotes: "Changed my mind",
        },
        "cust-pol-1"
      )
    );
    expect(blockedRes.status).toBe(400);
    const blockedJson = await blockedRes.json();
    expect(blockedJson.returnPolicy.policyType).toBe("NON_RETURNABLE");

    // Valid defective/replacement return within Electronics 7-day window succeeds (201)
    const okRes = await returnsPost(
      makeCustomerRequest(
        "/api/orders/returns",
        "POST",
        {
          orderId: "ord-policy-1",
          itemId: "line-elec",
          reason: "defective",
          customerNotes: "Key switch unresponsive out of box",
        },
        "cust-pol-1"
      )
    );
    expect(okRes.status).toBe(201);
  });

  it("supports quick emoji comments, ranks positive comments at the top & negative last, while keeping formal non-buyer reviews blocked", async () => {
    const product: Product = {
      id: "prod-rev-1",
      name: "Handcrafted Dhakal Brass Lamp",
      sku: "GK-LAMP-1",
      brand: "Patan Brassworks",
      category: "Handicrafts",
      basePrice: 1500,
      totalStock: 10,
      isActive: true,
      images: ["/product-placeholder.svg"],
    };
    writeTestProducts([product]);
    writeTestOrders([
      {
        id: "ord-rev-buyer",
        orderNumber: "ORD-REV-1",
        customerId: "cust-verified-1",
        customerName: "Verified Buyer",
        customerEmail: "buyer@example.com",
        province: "Bagmati",
        city: "Bhaktapur",
        status: "delivered",
        totalAmount: 1500,
        subtotalNpr: 1500,
        shippingNpr: 0,
        items: [
          {
            id: product.id,
            productId: product.id,
            sku: product.sku,
            name: product.name,
            category: product.category,
            sellerId: "sel-1",
            quantity: 1,
            unitPriceNpr: 1500,
            lineTotalNpr: 1500,
          },
        ],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ]);

    const sentimentPos = analyzeCommentSentiment("Super sturdy & clean finish ❤️🔥", 5);
    const sentimentNeg = analyzeCommentSentiment("Damaged box and poor finish 😡👎", 1);
    expect(sentimentPos.sentimentLabel).toBe("positive");
    expect(sentimentPos.emojis).toEqual(["❤️", "🔥"]);
    expect(sentimentNeg.sentimentLabel).toBe("negative");

    // 1) Any signed-in shopper posts negative comment via API
    const negRes = await reviewsPost(
      makeCustomerRequest(
        `/api/catalog/products/${product.id}/reviews`,
        "POST",
        {
          mode: "comment",
          comment: "Package arrived late and damaged 😡👎",
          emojis: ["😡", "👎"],
          rating: 1,
        },
        "cust-guest-neg"
      ),
      { params: Promise.resolve({ id: product.id }) }
    );
    expect(negRes.status).toBe(201);
    const negJson = await negRes.json();
    expect(negJson.data.verifiedPurchase).toBe(false);
    expect(negJson.data.sentimentLabel).toBe("negative");

    // 2) Neutral comment
    const neutralRes = submitQuickProductComment({
      customerId: "cust-guest-neutral",
      authorName: "Bikash",
      productId: product.id,
      productSkus: [product.sku],
      comment: "Standard parcel delivery 🤔📦",
      rating: 3,
    });
    expect(neutralRes.success).toBe(true);

    // 3) Verified delivered buyer posts positive emoji comment -> gets Verified Buyer badge + top rank
    const posRes = await reviewsPost(
      makeCustomerRequest(
        `/api/catalog/products/${product.id}/reviews`,
        "POST",
        {
          mode: "comment",
          comment: "Absolutely love this brass lamp! Fast delivery 🔥😍",
          emojis: ["❤️", "😍"],
          rating: 5,
        },
        "cust-verified-1"
      ),
      { params: Promise.resolve({ id: product.id }) }
    );
    expect(posRes.status).toBe(201);
    const posJson = await posRes.json();
    expect(posJson.data.verifiedPurchase).toBe(true);
    expect(posJson.data.sentimentLabel).toBe("positive");

    // 4) Formal title-based review from unverified user MUST still return 403
    const strictBlocked = await reviewsPost(
      makeCustomerRequest(
        `/api/catalog/products/${product.id}/reviews`,
        "POST",
        {
          rating: 5,
          title: "Formal Review Without Order",
          body: "Must still require delivered order ownership.",
        },
        "cust-guest-neg"
      ),
      { params: Promise.resolve({ id: product.id }) }
    );
    expect(strictBlocked.status).toBe(403);

    // 5) Positive comments appear FIRST, neutral middle, negative LAST
    const getRes = await reviewsGet(
      new NextRequest(`http://localhost:3000/api/catalog/products/${product.id}/reviews`),
      { params: Promise.resolve({ id: product.id }) }
    );
    const getJson = await getRes.json();
    expect(getRes.status).toBe(200);
    const labels = getJson.data.items.map((r: { sentimentLabel: string }) => r.sentimentLabel);
    expect(labels).toEqual(["positive", "neutral", "negative"]);

    const directSorted = listProductReviews({ productId: product.id, sort: "positive-first" });
    expect(directSorted.items[0].verifiedPurchase).toBe(true);
    expect(directSorted.items[directSorted.items.length - 1].sentimentLabel).toBe("negative");
  });

  it("renders pastel frosted ProductCard, sequential options navigator, and emoji comment box on ProductDetailInteractive", () => {
    const product1: Product = {
      id: "ui-p1",
      name: "Himalayan Bamboo Organizer",
      sku: "GK-UI-1",
      brand: "Nepal Bamboo Co.",
      category: "Home & Living",
      basePrice: 1950,
      totalStock: 8,
      isActive: true,
      images: ["/product-placeholder.svg"],
      deliveryMetrics: {
        deliveredUnits: 7,
        deliveredOrders: 5,
        activeOrderUnits: 7,
        deliverySuccessRatePct: 100,
        deliveryRankScore: 1050,
        rankPosition: 1,
      },
      returnPolicyDetails: {
        eligible: true,
        windowDays: 10,
        policyType: "FULL_RETURN_OR_REPLACE",
        summary: "10-day easy pickup return if unused.",
      },
      warrantyDetails: {
        durationMonths: 6,
        provider: "Nepal Bamboo Co.",
        coverage: "6-month joinery replacement cover.",
      },
    };
    const product2: Product = {
      ...product1,
      id: "ui-p2",
      name: "Teak Corner Wall Shelf",
      sku: "GK-UI-2",
    };

    const { container } = render(
      <div>
        <ProductCard product={product1} accentIndex={2} />
        <SequentialProductShowcase primaryProduct={product1} options={[product1, product2]} />
      </div>
    );

    expect(container.querySelector(".gk-pastel-card-2")).not.toBeNull();
    expect(screen.getAllByText(/7 Delivered/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/10d Return/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/6m Warranty/i).length).toBeGreaterThanOrEqual(1);

    expect(screen.getByText(/Option 1 of 2/i)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: /Next option product/i }));
    expect(screen.getByText(/Option 2 of 2/i)).toBeDefined();

    render(<ProductDetailInteractive product={product1} siteUrl="https://gorkhakart.com" />);
    expect(screen.getByText(/Customer Comments & Reactions/i)).toBeDefined();
    expect(screen.getByLabelText("Write a product comment")).toBeDefined();
    expect(screen.getByRole("button", { name: "Post Comment" })).toBeDefined();
    expect(screen.getByRole("button", { name: "❤️" })).toBeDefined();
    expect(
      screen.getAllByText(/10-day easy pickup return if unused/i).length
    ).toBeGreaterThanOrEqual(2);
  });
});
