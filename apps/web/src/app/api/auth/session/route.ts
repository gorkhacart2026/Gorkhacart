import { NextRequest, NextResponse } from "next/server";
import { getCustomerSession } from "@/lib/session";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createRouteClient } from "@/lib/supabase/server";
import {
  findCustomerAccountById,
  syncExternalCustomerToAccountStore,
} from "@/lib/customer-account-security";

export async function GET(request: NextRequest) {
  // 1. First check local sealed customer session cookie and enrich from DB/store
  const session = getCustomerSession(request);
  if (session) {
    const dbAccount = await findCustomerAccountById(
      session.id,
      session.email
    ).catch(() => null);

    const user = {
      id: dbAccount?.id ?? session.id,
      name: dbAccount?.name ?? session.name,
      email: dbAccount?.email ?? session.email,
      role: session.role,
      phone: dbAccount?.phone ?? null,
      avatarUrl: dbAccount?.avatarUrl ?? null,
      preferredLanguage: dbAccount?.preferredLanguage ?? "en",
    };
    return NextResponse.json({ user }, { headers: { "Cache-Control": "no-store" } });
  }

  // 2. If Supabase is configured and local cookie expired, check Supabase SSR session
  if (isSupabaseConfigured()) {
    try {
      const routeContext = createRouteClient(request);
      if (routeContext) {
        const {
          data: { user },
        } = await routeContext.client.auth.getUser();
        if (user?.id && user.email) {
          const fallbackName =
            user.user_metadata?.name ||
            user.user_metadata?.full_name ||
            user.email.split("@")[0];
          const dbAccount = await syncExternalCustomerToAccountStore({
            id: user.id,
            supabaseUserId: user.id,
            email: user.email,
            name: fallbackName,
          }).catch(() => null);

          const safeUser = {
            id: dbAccount?.id ?? user.id,
            name: dbAccount?.name ?? fallbackName,
            email: dbAccount?.email ?? user.email,
            role: "customer" as const,
            phone: dbAccount?.phone ?? null,
            avatarUrl: dbAccount?.avatarUrl ?? null,
            preferredLanguage: dbAccount?.preferredLanguage ?? "en",
          };
          return NextResponse.json(
            { user: safeUser },
            { headers: { "Cache-Control": "no-store" } }
          );
        }
      }
    } catch {
      // Fall through to null session
    }
  }

  return NextResponse.json({ user: null }, { headers: { "Cache-Control": "no-store" } });
}
