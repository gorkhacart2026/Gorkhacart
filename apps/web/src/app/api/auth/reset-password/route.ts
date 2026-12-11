import { NextRequest, NextResponse } from "next/server";
import { requireCustomerSession } from "@/lib/session";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createRouteClient, applySupabaseCookies } from "@/lib/supabase/server";
import {
  updateCustomerPasswordByIdentity,
  verifyCustomerAccountPassword,
} from "@/lib/customer-account-security";

export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== request.nextUrl.origin) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400 });
  }

  const password = typeof body?.password === "string" ? body.password : "";
  const currentPassword =
    typeof body?.currentPassword === "string" ? body.currentPassword : "";

  if (!password || password.length < 8) {
    return NextResponse.json(
      { error: "New password must be at least 8 characters in length." },
      { status: 400 }
    );
  }
  if (password.length > 72) {
    return NextResponse.json(
      { error: "Password cannot exceed 72 characters." },
      { status: 400 }
    );
  }

  const session = requireCustomerSession(request);

  if (isSupabaseConfigured()) {
    try {
      const routeContext = createRouteClient(request);
      if (routeContext) {
        const { client, outCookies } = routeContext;
        const {
          data: { user },
          error: userError,
        } = await client.auth.getUser();

        if (!userError && user) {
          const { error: updateError } = await client.auth.updateUser({ password });
          if (updateError) {
            return NextResponse.json(
              { error: "Unable to update password. Please try again." },
              { status: 400 }
            );
          }

          await updateCustomerPasswordByIdentity({
            supabaseUserId: user.id,
            email: user.email ?? session?.email,
            customerId: session?.id,
            newPassword: password,
          }).catch(() => false);

          const response = NextResponse.json({
            success: true,
            message: "Your password has been successfully updated.",
          });
          applySupabaseCookies(response, outCookies);
          response.headers.set("Cache-Control", "no-store");
          return response;
        }
      }
    } catch (err) {
      if (!session) {
        console.error("[ResetPassword] Error updating password:", err);
        return NextResponse.json(
          { error: "An unexpected error occurred while resetting your password." },
          { status: 500 }
        );
      }
    }
  }

  // Signed-in Customer Security Tab flow for local PostgreSQL / fallback accounts
  if (session) {
    if (currentPassword) {
      const check = await verifyCustomerAccountPassword(
        session.email,
        currentPassword
      ).catch(() => ({ ok: false as const, reason: "invalid_password" as const }));
      if (!check.ok && check.reason !== "not_found") {
        return NextResponse.json(
          { error: "Current password is incorrect." },
          { status: 401 }
        );
      }
    }

    const updated = await updateCustomerPasswordByIdentity({
      customerId: session.id,
      email: session.email,
      newPassword: password,
    });

    if (!updated) {
      return NextResponse.json(
        { error: "Unable to update password for this account." },
        { status: 400 }
      );
    }

    const response = NextResponse.json({
      success: true,
      message: "Your password has been successfully updated.",
    });
    response.headers.set("Cache-Control", "no-store");
    return response;
  }

  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Password reset service is temporarily unavailable." },
      { status: 503 }
    );
  }

  return NextResponse.json(
    {
      error:
        "Your password reset session has expired or is invalid. Please request a new link.",
    },
    { status: 401 }
  );
}
