import { NextRequest, NextResponse } from "next/server";
import {
  createSession,
  customerSessionCookie,
  revokeCustomerSession,
} from "./session";
import {
  isSupabaseConfigured,
  getSiteUrl,
} from "./supabase/config";
import {
  createRouteClient,
  applySupabaseCookies,
} from "./supabase/server";
import {
  CLIENT_LOCKOUT_MESSAGE,
  checkCustomerLoginLockout,
  clearCustomerLoginFailures,
  findCustomerAccountByEmail,
  isProtectedAdminEmail,
  recordFailedCustomerLogin,
  registerCustomerAccount,
  syncExternalCustomerToAccountStore,
  verifyCustomerAccountPassword,
  type CustomerAccountRecord,
} from "./customer-account-security";
import { sanitizePhone } from "./sanitize";

interface PublicCustomerUser {
  id: string;
  name: string;
  email: string;
  role: "customer";
  phone?: string | null;
  avatarUrl?: string | null;
  preferredLanguage?: string;
}

function toPublicUser(
  account: Pick<
    CustomerAccountRecord,
    "id" | "name" | "email" | "phone" | "avatarUrl" | "preferredLanguage"
  >
): PublicCustomerUser {
  return {
    id: account.id,
    name: account.name,
    email: account.email,
    role: "customer",
    phone: account.phone ?? null,
    avatarUrl: account.avatarUrl ?? null,
    preferredLanguage: account.preferredLanguage || "en",
  };
}

function buildLockoutResponse(lockout: {
  lockedUntil: string | null;
  remainingSeconds: number;
}) {
  return NextResponse.json(
    {
      error: CLIENT_LOCKOUT_MESSAGE,
      locked: true,
      lockedUntil: lockout.lockedUntil,
      remainingSeconds: lockout.remainingSeconds,
      attemptsRemaining: 0,
    },
    { status: 423, headers: { "Cache-Control": "no-store" } }
  );
}

function attachCustomerSessionCookies(
  response: NextResponse,
  token: string
): NextResponse {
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
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function customerAuth(
  request: NextRequest,
  action: "login" | "signup" | "register"
) {
  // 1. Origin verification (CSRF mitigation)
  if (request.headers.get("origin") !== request.nextUrl.origin) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }

  // 2. Request body parsing
  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  // 3. Strict payload validation
  const isSignup = action === "signup" || action === "register";

  if (
    typeof body?.email !== "string" ||
    typeof body?.password !== "string" ||
    body.password.length > 128 ||
    (isSignup && typeof body?.name !== "string")
  ) {
    return NextResponse.json(
      { error: "Please provide valid account details." },
      { status: 400 }
    );
  }

  const cleanEmail = body.email.trim().toLowerCase();
  const cleanPassword = body.password;
  const cleanName = isSignup ? body.name.trim() : "";
  const cleanPhone =
    typeof body?.phone === "string" ? sanitizePhone(body.phone) : "";

  // Email format validation
  if (
    !cleanEmail ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) ||
    cleanEmail.length > 254
  ) {
    return NextResponse.json(
      { error: "Please provide a valid email address." },
      { status: 400 }
    );
  }

  // Password length enforcement
  if (isSignup && cleanPassword.length < 8) {
    return NextResponse.json(
      { error: "Password must be at least 8 characters" },
      { status: 400 }
    );
  }
  if (!cleanPassword) {
    return NextResponse.json(
      { error: "Password is required." },
      { status: 400 }
    );
  }

  // Name length enforcement for signup
  if (isSignup && (cleanName.length < 2 || cleanName.length > 100)) {
    return NextResponse.json(
      { error: "Name must be between 2 and 100 characters." },
      { status: 400 }
    );
  }

  // 4. Enforce Client Panel 3-attempt lockout before attempting login verification
  if (!isSignup) {
    const existingLockout = await checkCustomerLoginLockout(cleanEmail);
    if (existingLockout.locked) {
      return buildLockoutResponse(existingLockout);
    }
  }

  // 5. Supabase Auth Path (synced into PostgreSQL / private store)
  if (isSupabaseConfigured()) {
    try {
      const routeContext = createRouteClient(request);
      if (!routeContext) {
        return NextResponse.json(
          { error: "Authentication is temporarily unavailable. Please try again." },
          { status: 503 }
        );
      }
      const { client: supabase, outCookies } = routeContext;
      const siteUrl = getSiteUrl();

      if (isSignup) {
        if (isProtectedAdminEmail(cleanEmail)) {
          return NextResponse.json(
            {
              error:
                "An account with this email already exists. Please log in with your password.",
            },
            { status: 409 }
          );
        }

        const { data, error } = await supabase.auth.signUp({
          email: cleanEmail,
          password: cleanPassword,
          options: {
            data: {
              name: cleanName,
              role: "customer",
              ...(cleanPhone ? { phone: cleanPhone } : {}),
            },
            emailRedirectTo: `${siteUrl}/auth/callback`,
          },
        });

        if (error) {
          const msg = error.message || "";
          const status = (error as any).status || 400;
          if (
            msg.toLowerCase().includes("already registered") ||
            msg.toLowerCase().includes("already exists") ||
            (error as any).code === "user_already_exists" ||
            status === 422
          ) {
            return NextResponse.json(
              {
                error:
                  "An account with this email already exists. Please log in with your password.",
              },
              { status: 409 }
            );
          }
          if (status === 429) {
            return NextResponse.json(
              { error: "Too many authentication attempts. Please try again shortly." },
              { status: 429 }
            );
          }
          if (msg.toLowerCase().includes("password")) {
            return NextResponse.json(
              { error: "Please choose a stronger password (at least 8 characters)." },
              { status: 400 }
            );
          }
          if (msg.toLowerCase().includes("email")) {
            return NextResponse.json(
              { error: "Please provide a valid email address." },
              { status: 400 }
            );
          }
          console.warn("[CustomerAuth] Supabase signup rejected:", msg);
          return NextResponse.json(
            { error: "Unable to create account. Please check your details and try again." },
            { status: 400 }
          );
        }

        if (
          data.user &&
          Array.isArray(data.user.identities) &&
          data.user.identities.length === 0
        ) {
          return NextResponse.json(
            {
              error:
                "An account with this email already exists. Please log in with your password.",
            },
            { status: 409 }
          );
        }

        const user = data.user;
        if (!user?.id || !user.email) {
          return NextResponse.json(
            { error: "Account could not be created. Please try again." },
            { status: 400 }
          );
        }

        const synced = await syncExternalCustomerToAccountStore({
          id: user.id,
          supabaseUserId: user.id,
          email: user.email,
          name: cleanName,
          phone: cleanPhone || null,
          plainPassword: cleanPassword,
        });

        const safeSessionUser = {
          id: synced?.id ?? user.id,
          name: synced?.name ?? cleanName,
          email: synced?.email ?? user.email,
          role: "customer" as const,
        };
        const publicUser: PublicCustomerUser = synced
          ? toPublicUser(synced)
          : { ...safeSessionUser, phone: cleanPhone || null };

        if (!data.session) {
          const response = NextResponse.json(
            {
              success: true,
              user: publicUser,
              requiresConfirmation: true,
              message:
                "Account created! Please check your email to verify your account before logging in.",
            },
            { status: 201 }
          );
          applySupabaseCookies(response, outCookies);
          response.headers.set("Cache-Control", "no-store");
          return response;
        }

        revokeCustomerSession(request);
        const { token } = createSession(safeSessionUser);
        const response = NextResponse.json(
          { success: true, user: publicUser },
          { status: 201 }
        );
        applySupabaseCookies(response, outCookies);
        return attachCustomerSessionCookies(response, token);
      } else {
        // action === "login"
        if (isProtectedAdminEmail(cleanEmail)) {
          return NextResponse.json(
            { error: "Invalid email or password" },
            { status: 401 }
          );
        }

        const { data, error } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password: cleanPassword,
        });

        if (error) {
          const msg = error.message || "";
          if (msg.toLowerCase().includes("email not confirmed")) {
            return NextResponse.json(
              { error: "Please verify your email address before signing in." },
              { status: 401 }
            );
          }

          // Allow DB-only customer accounts created while offline (no supabaseUserId)
          const localFallback = await verifyCustomerAccountPassword(
            cleanEmail,
            cleanPassword
          );
          if (localFallback.ok && !localFallback.account.supabaseUserId) {
            await clearCustomerLoginFailures(cleanEmail);
            const publicUser = toPublicUser(localFallback.account);
            const sessionUser = {
              id: publicUser.id,
              name: publicUser.name,
              email: publicUser.email,
              role: "customer" as const,
            };
            revokeCustomerSession(request);
            const { token } = createSession(sessionUser);
            const response = NextResponse.json(
              { success: true, user: publicUser },
              { status: 200 }
            );
            return attachCustomerSessionCookies(response, token);
          }

          if (
            localFallback.ok === false &&
            localFallback.reason === "not_customer"
          ) {
            return NextResponse.json(
              { error: "Invalid email or password" },
              { status: 401 }
            );
          }

          const failStatus = await recordFailedCustomerLogin(cleanEmail);
          if (failStatus.locked) {
            return buildLockoutResponse(failStatus);
          }

          return NextResponse.json(
            {
              error: "Invalid email or password",
              attemptsRemaining: failStatus.attemptsRemaining,
              failedAttempts: failStatus.failedAttempts,
            },
            { status: 401, headers: { "Cache-Control": "no-store" } }
          );
        }

        const user = data.user;
        if (!user?.id || !user.email) {
          const failStatus = await recordFailedCustomerLogin(cleanEmail);
          if (failStatus.locked) {
            return buildLockoutResponse(failStatus);
          }
          return NextResponse.json(
            {
              error: "Invalid email or password",
              attemptsRemaining: failStatus.attemptsRemaining,
              failedAttempts: failStatus.failedAttempts,
            },
            { status: 401, headers: { "Cache-Control": "no-store" } }
          );
        }

        await clearCustomerLoginFailures(cleanEmail);

        const userName =
          user.user_metadata?.name ||
          user.user_metadata?.full_name ||
          user.email.split("@")[0];

        const synced = await syncExternalCustomerToAccountStore({
          id: user.id,
          supabaseUserId: user.id,
          email: user.email,
          name: userName,
        });

        const safeSessionUser = {
          id: synced?.id ?? user.id,
          name: synced?.name ?? userName,
          email: synced?.email ?? user.email,
          role: "customer" as const,
        };
        const publicUser: PublicCustomerUser = synced
          ? toPublicUser(synced)
          : safeSessionUser;

        revokeCustomerSession(request);
        const { token } = createSession(safeSessionUser);
        const response = NextResponse.json(
          { success: true, user: publicUser },
          { status: 200 }
        );
        applySupabaseCookies(response, outCookies);
        return attachCustomerSessionCookies(response, token);
      }
    } catch (err) {
      console.error(
        `[CustomerAuth] Supabase authentication error during ${action}:`,
        err instanceof Error ? err.message : String(err)
      );
      return NextResponse.json(
        { error: "Authentication is temporarily unavailable. Please try again." },
        { status: 503 }
      );
    }
  }

  // 6. Optional External API_URL Backend Path (when configured)
  if (process.env.API_URL) {
    try {
      const apiAction = action === "register" ? "signup" : action;
      const upstream = await fetch(
        `${process.env.API_URL}/api/auth/${apiAction}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: cleanEmail,
            password: cleanPassword,
            name: cleanName,
          }),
          cache: "no-store",
          signal: AbortSignal.timeout(10000),
        }
      );

      if (!upstream.ok) {
        let errJson: Record<string, any> = {};
        try {
          errJson = await upstream.json();
        } catch {
          // ignore parse error
        }
        const upstreamError = String(errJson.error || "");
        console.error(
          `[CustomerAuth] Upstream returned status ${upstream.status} during ${action}: ${
            upstreamError || "(no error payload)"
          }`
        );

        if (upstream.status === 423) {
          return NextResponse.json(
            {
              error: upstreamError || CLIENT_LOCKOUT_MESSAGE,
              locked: true,
              lockedUntil: errJson.lockedUntil ?? null,
              remainingSeconds:
                typeof errJson.remainingSeconds === "number"
                  ? errJson.remainingSeconds
                  : 1800,
              attemptsRemaining: 0,
            },
            { status: 423, headers: { "Cache-Control": "no-store" } }
          );
        }

        if (!isSignup && upstream.status === 401) {
          const failStatus = await recordFailedCustomerLogin(cleanEmail);
          if (failStatus.locked) {
            return buildLockoutResponse(failStatus);
          }
          return NextResponse.json(
            {
              error: upstreamError || "Invalid email or password",
              attemptsRemaining: failStatus.attemptsRemaining,
              failedAttempts: failStatus.failedAttempts,
            },
            { status: 401, headers: { "Cache-Control": "no-store" } }
          );
        }

        const isClientError = upstream.status >= 400 && upstream.status < 500;
        const status = isClientError ? upstream.status : 503;
        let error: string;
        if (status === 503) {
          error = "Authentication is temporarily unavailable. Please try again.";
        } else if (status === 409) {
          error =
            upstreamError ||
            "An account with this email already exists. Please log in with your password.";
        } else if (status === 404) {
          error = upstreamError || "Authentication endpoint not found.";
        } else {
          error = upstreamError || "Invalid email or password";
        }
        return NextResponse.json({ error }, { status });
      }

      let upstreamPayload: { user?: any } | null = null;
      try {
        upstreamPayload = (await upstream.json()) as { user?: any };
      } catch {
        console.error(
          `[CustomerAuth] Upstream returned non-JSON success body during ${action}.`
        );
        return NextResponse.json(
          { error: "Authentication is temporarily unavailable. Please try again." },
          { status: 503 }
        );
      }
      const user = upstreamPayload?.user;
      if (!user?.id || !user.email || !user.name || user.role !== "customer") {
        return NextResponse.json(
          { error: "Customer account required." },
          { status: 403 }
        );
      }

      if (!isSignup) {
        await clearCustomerLoginFailures(cleanEmail);
      }

      const synced = await syncExternalCustomerToAccountStore({
        id: user.id,
        email: user.email,
        name: user.name,
        phone: user.phone ?? (cleanPhone || null),
        avatarUrl: user.avatarUrl ?? null,
        preferredLanguage: user.preferredLanguage,
        plainPassword: cleanPassword,
      }).catch(() => null);

      const safeSessionUser = {
        id: synced?.id ?? user.id,
        name: synced?.name ?? user.name,
        email: synced?.email ?? user.email,
        role: "customer" as const,
      };
      const publicUser: PublicCustomerUser = synced
        ? toPublicUser(synced)
        : safeSessionUser;

      revokeCustomerSession(request);
      const { token } = createSession(safeSessionUser);
      const response = NextResponse.json({ success: true, user: publicUser });
      return attachCustomerSessionCookies(response, token);
    } catch (err) {
      console.error(
        `[CustomerAuth] Network or internal error during ${action}: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
      return NextResponse.json(
        { error: "Authentication is temporarily unavailable. Please try again." },
        { status: 503 }
      );
    }
  }

  // 7. Native PostgreSQL / Atomic Private-Store Auth Path (self-contained local/Vercel mode)
  try {
    if (isSignup) {
      const created = await registerCustomerAccount({
        email: cleanEmail,
        password: cleanPassword,
        name: cleanName,
        phone: cleanPhone || undefined,
      });

      if (!created.ok) {
        return NextResponse.json(
          { error: created.error },
          { status: created.status }
        );
      }

      const publicUser = toPublicUser(created.account);
      const safeSessionUser = {
        id: publicUser.id,
        name: publicUser.name,
        email: publicUser.email,
        role: "customer" as const,
      };

      revokeCustomerSession(request);
      const { token } = createSession(safeSessionUser);
      const response = NextResponse.json(
        {
          success: true,
          message: "Account created successfully.",
          user: publicUser,
        },
        { status: 200 }
      );
      return attachCustomerSessionCookies(response, token);
    } else {
      const verified = await verifyCustomerAccountPassword(
        cleanEmail,
        cleanPassword
      );
      if (!verified.ok) {
        if (verified.reason === "not_customer") {
          return NextResponse.json(
            { error: "Invalid email or password" },
            { status: 401, headers: { "Cache-Control": "no-store" } }
          );
        }
        const failStatus = await recordFailedCustomerLogin(cleanEmail);
        if (failStatus.locked) {
          return buildLockoutResponse(failStatus);
        }
        return NextResponse.json(
          {
            error: "Invalid email or password",
            attemptsRemaining: failStatus.attemptsRemaining,
            failedAttempts: failStatus.failedAttempts,
          },
          { status: 401, headers: { "Cache-Control": "no-store" } }
        );
      }

      await clearCustomerLoginFailures(cleanEmail);

      const publicUser = toPublicUser(verified.account);
      const safeSessionUser = {
        id: publicUser.id,
        name: publicUser.name,
        email: publicUser.email,
        role: "customer" as const,
      };

      revokeCustomerSession(request);
      const { token } = createSession(safeSessionUser);
      const response = NextResponse.json(
        { success: true, user: publicUser },
        { status: 200 }
      );
      return attachCustomerSessionCookies(response, token);
    }
  } catch (err) {
    console.error(
      `[CustomerAuth] Local database error during ${action}:`,
      err instanceof Error ? err.message : String(err)
    );
    return NextResponse.json(
      { error: "Authentication is temporarily unavailable. Please try again." },
      { status: 503 }
    );
  }
}
