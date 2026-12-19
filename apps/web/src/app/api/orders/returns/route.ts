import { NextRequest, NextResponse } from "next/server";
import { requireCustomerSession } from "@/lib/session";
import { getCustomerReturns, createReturnRequest } from "@/lib/customer-store";
import { getOrderById } from "@/app/api/orders/orders-store";
import { sanitizeText } from "@/lib/sanitize";
import { webCatalogStore } from "@/lib/catalog-store";
import { resolveProductPolicies } from "@/lib/product-system/policies";

export async function GET(request: NextRequest) {
  try {
    const session = requireCustomerSession(request);
    if (!session) {
      return NextResponse.json({ error: "Customer sign-in required." }, { status: 401 });
    }

    const returns = getCustomerReturns(session.id);
    return NextResponse.json({ success: true, returns }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (err) {
    return NextResponse.json({ error: "Failed to fetch return requests." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    if (request.headers.get("origin") !== request.nextUrl.origin) {
      return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
    }

    const session = requireCustomerSession(request);
    if (!session) {
      return NextResponse.json({ error: "Customer sign-in required." }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const { orderId, orderNumber, itemId, quantity, reason, customerNotes } = body;
    const targetOrderId = orderId || orderNumber;

    if (!targetOrderId || !itemId || !reason) {
      return NextResponse.json({ error: "Order ID, Item ID, and Return Reason are required." }, { status: 400 });
    }

    // 1. Strict ownership verification on order
    const order = getOrderById(targetOrderId);
    if (!order || order.customerId !== session.id) {
      return NextResponse.json({ error: "Order not found or unauthorized." }, { status: 404 });
    }

    // 2. Verification of item within order
    const item = order.items.find((i) => i.id === itemId || i.sku === itemId || i.productId === itemId);
    if (!item) {
      return NextResponse.json({ error: "Item not found in specified order." }, { status: 404 });
    }

    // 3. Enforce this specific product's return policy & claim window
    const catalogProduct = webCatalogStore.getProductByIdOrSku(
      item.productId || item.sku || item.id,
      true
    );
    const { returnPolicy } = resolveProductPolicies(
      catalogProduct || {
        category: item.category,
        name: item.name,
        basePrice: item.unitPriceNpr,
      }
    );

    const normalizedReason = String(reason).trim().toLowerCase();
    const isDefectOrTransitIssue = /damage|broken|defect|wrong|missing|expired|transit/.test(
      normalizedReason
    );

    if (!returnPolicy.eligible && !isDefectOrTransitIssue) {
      return NextResponse.json(
        {
          error: `Return is not eligible for "${item.name}". Policy: ${returnPolicy.summary}`,
          returnPolicy,
        },
        { status: 400 }
      );
    }

    if (returnPolicy.policyType === "DEFECTIVE_ONLY" && !isDefectOrTransitIssue) {
      return NextResponse.json(
        {
          error: `"${item.name}" only accepts returns for transit damage, wrong item, or defects. Policy: ${returnPolicy.summary}`,
          returnPolicy,
        },
        { status: 400 }
      );
    }

    const referenceTs = Date.parse(order.updatedAt || order.createdAt || "");
    if (order.status === "delivered" && Number.isFinite(referenceTs)) {
      const daysElapsed = Math.floor((Date.now() - referenceTs) / (1000 * 60 * 60 * 24));
      const allowedDays = returnPolicy.eligible ? returnPolicy.windowDays : 1;
      if (daysElapsed > allowedDays) {
        return NextResponse.json(
          {
            error: `The ${allowedDays}-day return/claim window for "${item.name}" has closed. Policy: ${returnPolicy.summary}`,
            returnPolicy,
          },
          { status: 400 }
        );
      }
    }

    const qty = Math.max(1, Math.min(item.quantity, Number(quantity) || 1));
    const refundAmount = (item.unitPriceNpr || item.unitPriceCents / 100) * qty;

    const returnRecord = createReturnRequest(session.id, {
      orderId: order.id,
      orderNumber: order.orderNumber,
      itemId: item.id,
      itemName: item.name,
      quantity: qty,
      reason,
      customerNotes: sanitizeText(customerNotes) || "",
      refundAmountNpr: refundAmount,
    });

    return NextResponse.json({
      success: true,
      message: "Return request submitted successfully. You will receive an update once parcel inspection begins.",
      returnRequest: returnRecord,
      returnPolicy,
    }, { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: "Failed to submit return request." }, { status: 500 });
  }
}
