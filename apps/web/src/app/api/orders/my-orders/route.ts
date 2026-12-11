import { NextRequest, NextResponse } from "next/server";
import { publicApiError } from "@/lib/api-errors";
import { getAllOrders, getOrderById } from "../orders-store";
import { requireCustomerSession } from "@/lib/session";
import { prisma } from "@/lib/db";
import {
  canUsePostgres,
  findCustomerAccountById,
  markPostgresUnavailable,
} from "@/lib/customer-account-security";

// ============================================================
// Gorkhacart — Customer Orders History & Detail Endpoint
// Strictly enforces customer ownership (IDOR defense)
// ============================================================

async function loadDatabaseOrdersForCustomer(userId: string, email: string) {
  if (!(await canUsePostgres())) return [];
  const account = await findCustomerAccountById(userId, email).catch(() => null);
  if (!account || account.role !== "CUSTOMER") return [];

  try {
    const dbOrders = await prisma.order.findMany({
      where: { customer: { userId: account.id } },
      include: { items: true },
      orderBy: { createdAt: "desc" },
    });

    return dbOrders.map((o) => {
      const shipping = (o.shippingAddress as Record<string, any> | null) ?? {};
      const totalNpr = Number(o.totalCents) / 100;
      const shippingNpr = Number(o.shippingCents) / 100;
      const taxNpr = Number(o.taxCents) / 100;
      return {
        id: o.id,
        orderNumber: o.orderNumber,
        customerId: account.id,
        customerName: shipping.fullName || account.name,
        customerEmail: account.email,
        province: shipping.province || "Bagmati",
        city: shipping.city || "Kathmandu",
        status: o.status,
        totalCents: Number(o.totalCents),
        totalNpr,
        subtotalNpr: Math.max(0, totalNpr - shippingNpr - taxNpr),
        shippingCents: Number(o.shippingCents),
        shippingNpr,
        taxCents: Number(o.taxCents),
        taxNpr,
        vatNpr: taxNpr,
        exciseNpr: 0,
        paymentMethod: "cod",
        paymentStatus: o.status === "delivered" ? "PAID" : "PENDING_COD_CONFIRMATION",
        shippingAddress: {
          fullName: shipping.fullName || account.name,
          phone: shipping.phone || account.phone || "",
          province: shipping.province || "Bagmati",
          city: shipping.city || "Kathmandu",
          address: shipping.address || "",
        },
        trackingNumber: o.trackingNumber ?? undefined,
        cashbackAmountNpr: Number(o.cashbackAmountNpr ?? 0),
        cashbackStatus: o.cashbackStatus,
        items: o.items.map((item) => ({
          id: item.id,
          sku: item.sku,
          name: item.name,
          category: "",
          sellerId: "",
          quantity: item.quantity,
          unitPriceNpr: Number(item.unitPriceCents) / 100,
          unitPriceCents: Number(item.unitPriceCents),
          taxSnapshot: item.taxSnapshot,
          lineGrossNpr: (Number(item.unitPriceCents) / 100) * item.quantity,
          lineVatNpr: 0,
          lineExciseNpr: 0,
          lineTotalNpr: (Number(item.unitPriceCents) / 100) * item.quantity,
        })),
        createdAt: o.createdAt.toISOString(),
        updatedAt: o.updatedAt.toISOString(),
      };
    });
  } catch (err) {
    if (!markPostgresUnavailable(err)) {
      throw err;
    }
    return [];
  }
}

export async function GET(request: NextRequest) {
  try {
    const session = requireCustomerSession(request);
    if (!session) {
      return NextResponse.json(
        { success: false, error: "Sign in with a customer account to view orders." },
        { status: 401 }
      );
    }

    const url = new URL(request.url);
    const orderId = url.searchParams.get("orderId");

    // Single order detail lookup with strict ownership verification
    if (orderId) {
      const order = getOrderById(orderId);
      if (order && order.customerId === session.id) {
        return NextResponse.json(
          { success: true, order, data: order },
          { headers: { "Cache-Control": "no-store, private" } }
        );
      }

      const dbOrders = await loadDatabaseOrdersForCustomer(session.id, session.email);
      const dbMatch = dbOrders.find(
        (o) =>
          o.id === orderId ||
          o.orderNumber.toLowerCase() === orderId.toLowerCase()
      );
      if (dbMatch) {
        return NextResponse.json(
          { success: true, order: dbMatch, data: dbMatch },
          { headers: { "Cache-Control": "no-store, private" } }
        );
      }

      return NextResponse.json(
        { success: false, error: "Order not found or unauthorized." },
        { status: 404 }
      );
    }

    // List lookup: strictly filtered to authenticated customerId, merged without duplicates
    const storeOrders = getAllOrders().filter(
      (order) => order.customerId === session.id
    );
    const dbOrders = await loadDatabaseOrdersForCustomer(session.id, session.email);
    const seen = new Set(storeOrders.map((o) => o.orderNumber));
    const orders = [
      ...storeOrders,
      ...dbOrders.filter((o) => !seen.has(o.orderNumber)),
    ];

    return NextResponse.json(
      { success: true, data: orders, count: orders.length },
      { headers: { "Cache-Control": "no-store, private" } }
    );
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        error: publicApiError(error, "Failed to fetch customer orders"),
      },
      { status: 500 }
    );
  }
}
