import { NextRequest, NextResponse } from "next/server";
import { requireCustomerSession } from "@/lib/session";
import {
  getCustomerAddressesAsync,
  addCustomerAddressAsync,
  updateCustomerAddressAsync,
  deleteCustomerAddressAsync,
  setDefaultCustomerAddressAsync,
  NepalProvince,
} from "@/lib/customer-store";
import { sanitizeText, sanitizePhone } from "@/lib/sanitize";

const VALID_PROVINCES: NepalProvince[] = [
  "Koshi",
  "Madhesh",
  "Bagmati",
  "Gandaki",
  "Lumbini",
  "Karnali",
  "Sudurpashchim",
];

function isValidNepalPhone(phone: string): boolean {
  const normalized = phone.replace(/^\+?977/, "");
  return /^(?:98\d{8}|97\d{8}|01\d{7})$/.test(normalized);
}

export async function GET(request: NextRequest) {
  try {
    const session = requireCustomerSession(request);
    if (!session) {
      return NextResponse.json(
        { error: "Customer sign-in required." },
        { status: 401 }
      );
    }

    const addresses = await getCustomerAddressesAsync(session.id, session.email);
    return NextResponse.json(
      { success: true, addresses },
      { headers: { "Cache-Control": "no-store, private" } }
    );
  } catch {
    return NextResponse.json(
      { error: "Failed to load addresses." },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    if (request.headers.get("origin") !== request.nextUrl.origin) {
      return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
    }

    const session = requireCustomerSession(request);
    if (!session) {
      return NextResponse.json(
        { error: "Customer sign-in required." },
        { status: 401 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const recipientName = sanitizeText(body.recipientName);
    const phone = sanitizePhone(body.phone);
    const province = body.province as NepalProvince;
    const district = sanitizeText(body.district);
    const municipality = sanitizeText(body.municipality);
    const ward = Number(body.ward);
    const street = sanitizeText(body.street);
    const landmark = sanitizeText(body.landmark);
    const label = ["Home", "Work", "Other"].includes(body.label)
      ? body.label
      : "Home";
    const isDefault = !!body.isDefault;

    if (!recipientName || recipientName.length < 2) {
      return NextResponse.json(
        { error: "Recipient name is required." },
        { status: 400 }
      );
    }
    if (!phone || !isValidNepalPhone(phone)) {
      return NextResponse.json(
        { error: "Valid Nepal phone number required (e.g. 98XXXXXXXX)." },
        { status: 400 }
      );
    }
    if (!VALID_PROVINCES.includes(province)) {
      return NextResponse.json(
        { error: "Please select a valid Nepal province." },
        { status: 400 }
      );
    }
    if (!district || district.length < 2) {
      return NextResponse.json({ error: "District is required." }, { status: 400 });
    }
    if (!municipality || municipality.length < 2) {
      return NextResponse.json(
        { error: "Municipality or Rural Municipality is required." },
        { status: 400 }
      );
    }
    if (!Number.isSafeInteger(ward) || ward < 1 || ward > 35) {
      return NextResponse.json(
        { error: "Ward number must be between 1 and 35." },
        { status: 400 }
      );
    }
    if (!street || street.length < 2) {
      return NextResponse.json(
        { error: "Street, tole, or locality is required." },
        { status: 400 }
      );
    }

    const newAddress = await addCustomerAddressAsync(
      session.id,
      {
        label,
        recipientName,
        phone,
        province,
        district,
        municipality,
        ward,
        street,
        landmark: landmark || undefined,
        isDefault,
      },
      session.email
    );

    return NextResponse.json(
      { success: true, address: newAddress },
      { status: 201 }
    );
  } catch {
    return NextResponse.json(
      { error: "Failed to add delivery address." },
      { status: 500 }
    );
  }
}

export async function PUT(request: NextRequest) {
  try {
    if (request.headers.get("origin") !== request.nextUrl.origin) {
      return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
    }

    const session = requireCustomerSession(request);
    if (!session) {
      return NextResponse.json(
        { error: "Customer sign-in required." },
        { status: 401 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const addressId = typeof body.id === "string" ? body.id : "";
    if (!addressId) {
      return NextResponse.json(
        { error: "Address ID is required." },
        { status: 400 }
      );
    }

    if (body.action === "set_default") {
      const ok = await setDefaultCustomerAddressAsync(
        session.id,
        addressId,
        session.email
      );
      if (!ok) {
        return NextResponse.json(
          { error: "Address not found or unauthorized." },
          { status: 404 }
        );
      }
      return NextResponse.json({
        success: true,
        message: "Default address updated.",
      });
    }

    const updates: any = {};
    if (body.recipientName !== undefined) {
      const cleanName = sanitizeText(body.recipientName);
      if (cleanName.length < 2) {
        return NextResponse.json(
          { error: "Recipient name is required." },
          { status: 400 }
        );
      }
      updates.recipientName = cleanName;
    }
    if (body.phone !== undefined) {
      const cleanPhone = sanitizePhone(body.phone);
      if (!isValidNepalPhone(cleanPhone)) {
        return NextResponse.json(
          { error: "Valid Nepal phone number required." },
          { status: 400 }
        );
      }
      updates.phone = cleanPhone;
    }
    if (body.province !== undefined) {
      if (!VALID_PROVINCES.includes(body.province)) {
        return NextResponse.json(
          { error: "Invalid Nepal province." },
          { status: 400 }
        );
      }
      updates.province = body.province;
    }
    if (body.district !== undefined) updates.district = sanitizeText(body.district);
    if (body.municipality !== undefined)
      updates.municipality = sanitizeText(body.municipality);
    if (body.ward !== undefined) {
      const ward = Number(body.ward);
      if (!Number.isSafeInteger(ward) || ward < 1 || ward > 35) {
        return NextResponse.json(
          { error: "Ward number must be between 1 and 35." },
          { status: 400 }
        );
      }
      updates.ward = ward;
    }
    if (body.street !== undefined) updates.street = sanitizeText(body.street);
    if (body.landmark !== undefined) updates.landmark = sanitizeText(body.landmark);
    if (
      body.label !== undefined &&
      ["Home", "Work", "Other"].includes(body.label)
    ) {
      updates.label = body.label;
    }
    if (body.isDefault !== undefined) updates.isDefault = !!body.isDefault;

    const updated = await updateCustomerAddressAsync(
      session.id,
      addressId,
      updates,
      session.email
    );
    if (!updated) {
      return NextResponse.json(
        { error: "Address not found or unauthorized." },
        { status: 404 }
      );
    }

    return NextResponse.json({ success: true, address: updated });
  } catch {
    return NextResponse.json(
      { error: "Failed to update address." },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    if (request.headers.get("origin") !== request.nextUrl.origin) {
      return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
    }

    const session = requireCustomerSession(request);
    if (!session) {
      return NextResponse.json(
        { error: "Customer sign-in required." },
        { status: 401 }
      );
    }

    const url = new URL(request.url);
    const addressId = url.searchParams.get("id");
    if (!addressId) {
      return NextResponse.json(
        { error: "Address ID parameter required." },
        { status: 400 }
      );
    }

    const ok = await deleteCustomerAddressAsync(
      session.id,
      addressId,
      session.email
    );
    if (!ok) {
      return NextResponse.json(
        { error: "Address not found or unauthorized." },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "Address deleted successfully.",
    });
  } catch {
    return NextResponse.json(
      { error: "Failed to delete address." },
      { status: 500 }
    );
  }
}
