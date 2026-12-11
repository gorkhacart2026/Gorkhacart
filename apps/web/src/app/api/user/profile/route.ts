import { NextRequest, NextResponse } from "next/server";
import {
  createSession,
  customerSessionCookie,
  requireCustomerSession,
} from "@/lib/session";
import {
  getCustomerProfileAsync,
  updateCustomerProfileAsync,
} from "@/lib/customer-store";
import {
  normalizeEmail,
  updateCustomerEmailWithPassword,
  validateAvatarInput,
} from "@/lib/customer-account-security";
import { sanitizePhone, sanitizeText } from "@/lib/sanitize";
import { isSupabaseConfigured, getSupabaseConfig, sanitizeSupabaseUrl } from "@/lib/supabase/config";
import { createRouteClient } from "@/lib/supabase/server";
import { createClient } from "@supabase/supabase-js";

export async function GET(request: NextRequest) {
  try {
    const session = requireCustomerSession(request);
    if (!session) {
      return NextResponse.json(
        { error: "Customer sign-in required." },
        { status: 401 }
      );
    }

    const profile = await getCustomerProfileAsync(
      session.id,
      session.name,
      session.email
    );
    return NextResponse.json(
      { success: true, profile },
      { headers: { "Cache-Control": "no-store, private" } }
    );
  } catch {
    return NextResponse.json(
      { error: "Unable to load customer profile." },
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

    // Strict Field Allowlist: ONLY permitted profile fields are accepted.
    // Raw email changes without explicit password verification are ignored cleanly.
    const updates: {
      fullName?: string;
      phone?: string;
      preferredLanguage?: "ne" | "en";
      avatarUrl?: string | null;
      email?: string;
    } = {};

    if (body.fullName !== undefined) {
      const cleanName = sanitizeText(body.fullName);
      if (!cleanName || cleanName.length < 2 || cleanName.length > 100) {
        return NextResponse.json(
          { error: "Full name must be between 2 and 100 characters." },
          { status: 400 }
        );
      }
      updates.fullName = cleanName;
    }

    if (body.phone !== undefined) {
      const cleanPhone = sanitizePhone(body.phone);
      if (cleanPhone && cleanPhone.length > 0) {
        const normalized = cleanPhone.replace(/^\+?977/, "");
        if (!/^(?:98\d{8}|97\d{8}|01\d{7})$/.test(normalized)) {
          return NextResponse.json(
            {
              error:
                "Please provide a valid Nepal phone number (e.g. +977 98XXXXXXXX).",
            },
            { status: 400 }
          );
        }
      }
      updates.phone = cleanPhone;
    }

    if (body.preferredLanguage !== undefined) {
      updates.preferredLanguage = body.preferredLanguage === "ne" ? "ne" : "en";
    }

    if (body.avatarUrl !== undefined) {
      const avatarValidation = validateAvatarInput(body.avatarUrl);
      if (!avatarValidation.ok) {
        return NextResponse.json(
          { error: avatarValidation.error },
          { status: 400 }
        );
      }
      updates.avatarUrl = avatarValidation.value;
    }

    const currentProfile = await getCustomerProfileAsync(
      session.id,
      session.name,
      session.email
    );
    const currentEmail = normalizeEmail(currentProfile.email || session.email);
    const hasEmailConfirmationIntent =
      body.email !== undefined &&
      (typeof body.currentPassword === "string" || body.confirmEmailChange === true);

    if (hasEmailConfirmationIntent) {
      const requestedEmail = normalizeEmail(body.email);
      if (requestedEmail && requestedEmail !== currentEmail) {
        const passwordInput =
          typeof body.currentPassword === "string" ? body.currentPassword : "";

        const emailResult = await updateCustomerEmailWithPassword({
          customerId: session.id,
          currentEmail,
          newEmail: requestedEmail,
          currentPassword: passwordInput,
          verifyExternalPassword: async () => {
            if (!isSupabaseConfigured()) return false;
            const cfg = getSupabaseConfig();
            if (!cfg) return false;
            const client = createClient(
              sanitizeSupabaseUrl(cfg.url),
              cfg.anonKey
            );
            const { data, error } = await client.auth.signInWithPassword({
              email: currentEmail,
              password: passwordInput,
            });
            return !error && Boolean(data?.user);
          },
          syncExternal: async () => {
            if (!isSupabaseConfigured()) return { ok: true };
            const routeContext = createRouteClient(request);
            if (!routeContext) return { ok: true };
            const { data } = await routeContext.client.auth.getUser();
            if (!data?.user) return { ok: true };
            const { error } = await routeContext.client.auth.updateUser({
              email: requestedEmail,
            });
            if (error) {
              return { ok: false, error: error.message };
            }
            return { ok: true };
          },
        });

        if (!emailResult.ok) {
          return NextResponse.json(
            { error: emailResult.error },
            { status: emailResult.status }
          );
        }

        updates.email = emailResult.account.email;
      }
    }

    const updatedProfile = await updateCustomerProfileAsync(
      session.id,
      updates,
      updates.email || currentEmail
    );

    const response = NextResponse.json(
      { success: true, profile: updatedProfile },
      { headers: { "Cache-Control": "no-store, private" } }
    );

    // Keep session cookie synchronized if customer name or email changed
    if (
      updatedProfile.fullName !== session.name ||
      normalizeEmail(updatedProfile.email) !== normalizeEmail(session.email)
    ) {
      const { token } = createSession({
        id: session.id,
        name: updatedProfile.fullName,
        email: updatedProfile.email || session.email,
        role: "customer",
      });
      response.cookies.set(customerSessionCookie(token));
      response.cookies.set({
        name: "gk_session",
        value: token,
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: 8 * 60 * 60,
        path: "/",
      });
    }

    return response;
  } catch {
    return NextResponse.json(
      { error: "Failed to update profile." },
      { status: 500 }
    );
  }
}

export const PATCH = PUT;
