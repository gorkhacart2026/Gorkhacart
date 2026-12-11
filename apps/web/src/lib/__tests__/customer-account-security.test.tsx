import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes, scryptSync } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, fireEvent, screen, waitFor } from "@testing-library/react";

import { POST as registerPost } from "@/app/api/auth/register/route";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { GET as sessionGet } from "@/app/api/auth/session/route";
import { POST as resetPasswordPost } from "@/app/api/auth/reset-password/route";
import { POST as adminLoginPost } from "@/app/api/auth/admin/login/route";
import { GET as profileGet, PUT as profilePut } from "@/app/api/user/profile/route";
import {
  GET as addressesGet,
  POST as addressesPost,
  PUT as addressesPut,
  DELETE as addressesDelete,
} from "@/app/api/user/addresses/route";
import {
  CLIENT_LOCKOUT_MESSAGE,
  resetAccountSecurityCachesForTests,
} from "@/lib/customer-account-security";
import {
  CUSTOMER_SESSION_COOKIE,
  ADMIN_SESSION_COOKIE,
} from "@/lib/session";
import { CustomerAuthForm } from "@/components/CustomerAuthForm";
import ProfilePage from "@/app/profile/page";
import { useAuthStore } from "@/store/authStore";

const mockRouter = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  prefetch: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => mockRouter,
}));

function makeJsonRequest(
  url: string,
  method: string,
  body?: unknown,
  cookieHeader?: string
): NextRequest {
  const origin = "http://localhost:3000";
  const headers = new Headers({
    origin,
    "content-type": "application/json",
  });
  if (cookieHeader) {
    headers.set("cookie", cookieHeader);
  }
  return new NextRequest(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

function extractCustomerCookieHeader(res: Response): string {
  const anyRes = res as unknown as {
    cookies?: { get: (name: string) => { name: string; value: string } | undefined };
  };
  const cust = anyRes.cookies?.get(CUSTOMER_SESSION_COOKIE)?.value;
  const legacy = anyRes.cookies?.get("gk_session")?.value;
  const pairs: string[] = [];
  if (cust) pairs.push(`${CUSTOMER_SESSION_COOKIE}=${cust}`);
  if (legacy) pairs.push(`gk_session=${legacy}`);
  return pairs.join("; ");
}

describe("Customer Credential Persistence, Profile Management & 3-Attempt Lockout", () => {
  const originalEnv = { ...process.env };
  let tempDataDir = "";

  beforeEach(() => {
    tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gk-sec-test-"));
    process.env.PRIVATE_DATA_DIR = tempDataDir;
    process.env.SESSION_SECRET = "gorkhacart-vitest-session-secret-key-32-chars!!";
    process.env.DATABASE_URL = "";
    process.env.API_URL = "";
    process.env.NEXT_PUBLIC_SUPABASE_URL = "";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "";
    process.env.ADMIN_EMAIL = "admin@gorkhacart.internal";
    const salt = randomBytes(16).toString("hex");
    const derived = scryptSync("AdminStrongPass#2026", salt, 64).toString("hex");
    process.env.ADMIN_PASSWORD_HASH = `${salt}:${derived}`;
    resetAccountSecurityCachesForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
    resetAccountSecurityCachesForTests();
    if (tempDataDir && fs.existsSync(tempDataDir)) {
      fs.rmSync(tempDataDir, { recursive: true, force: true });
    }
  });

  it("saves hashed credentials on signup, prevents duplicates, and survives logout/re-login", async () => {
    const rawPassword = "StrongCustomer#99";
    const signupReq = makeJsonRequest("http://localhost:3000/api/auth/register", "POST", {
      name: "Asha Gurung",
      email: "asha@example.com",
      password: rawPassword,
    });
    const signupRes = await registerPost(signupReq);
    expect(signupRes.status).toBe(200);
    const signupData = await signupRes.json();
    expect(signupData.user.email).toBe("asha@example.com");
    expect(signupData.user.name).toBe("Asha Gurung");

    // Verify stored credential never contains plain-text password
    const accountsRaw = fs.readFileSync(
      path.join(tempDataDir, "customer_accounts.json"),
      "utf8"
    );
    expect(accountsRaw).not.toContain(rawPassword);
    const accounts = JSON.parse(accountsRaw);
    expect(accounts).toHaveLength(1);
    expect(accounts[0].passwordHash).toMatch(/^\$2[aby]\$/);

    // Duplicate registration rejected with 409
    const dupReq = makeJsonRequest("http://localhost:3000/api/auth/register", "POST", {
      name: "Asha Clone",
      email: "asha@example.com",
      password: rawPassword,
    });
    const dupRes = await registerPost(dupReq);
    expect(dupRes.status).toBe(409);

    // Subsequent login with saved credentials succeeds
    const loginReq = makeJsonRequest("http://localhost:3000/api/auth/login", "POST", {
      email: "asha@example.com",
      password: rawPassword,
    });
    const loginRes = await loginPost(loginReq);
    expect(loginRes.status).toBe(200);
    const loginData = await loginRes.json();
    expect(loginData.user.email).toBe("asha@example.com");
    expect(loginData.user.name).toBe("Asha Gurung");
  });

  it("persists full profile details, avatar, email change, password update, and multi-addresses across login sessions with IDOR isolation", async () => {
    // 1. Register Customer A & Customer B
    const regARes = await registerPost(
      makeJsonRequest("http://localhost:3000/api/auth/register", "POST", {
        name: "Bikash Tamang",
        email: "bikash@example.com",
        password: "PasswordOne#1",
      })
    );
    expect(regARes.status).toBe(200);
    const cookieA = extractCustomerCookieHeader(regARes);

    const regBRes = await registerPost(
      makeJsonRequest("http://localhost:3000/api/auth/register", "POST", {
        name: "Niruta Rai",
        email: "niruta@example.com",
        password: "PasswordTwo#2",
      })
    );
    expect(regBRes.status).toBe(200);
    const cookieB = extractCustomerCookieHeader(regBRes);

    // 2. Reject unsafe SVG / XSS avatar format
    const badAvatarRes = await profilePut(
      makeJsonRequest(
        "http://localhost:3000/api/user/profile",
        "PUT",
        { avatarUrl: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" },
        cookieA
      )
    );
    expect(badAvatarRes.status).toBe(400);

    // 3. Update profile with PNG data URL, phone, name, language (ignores unconfirmed raw email injection)
    const validPng =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const profRes = await profilePut(
      makeJsonRequest(
        "http://localhost:3000/api/user/profile",
        "PUT",
        {
          fullName: "Bikash K. Tamang",
          phone: "9841001122",
          preferredLanguage: "ne",
          avatarUrl: validPng,
          email: "injected@evil.com",
          role: "admin",
        },
        cookieA
      )
    );
    expect(profRes.status).toBe(200);
    const profData = await profRes.json();
    expect(profData.profile.fullName).toBe("Bikash K. Tamang");
    expect(profData.profile.phone).toBe("9841001122");
    expect(profData.profile.preferredLanguage).toBe("ne");
    expect(profData.profile.avatarUrl).toBe(validPng);
    expect(profData.profile.email).toBe("bikash@example.com");

    const updatedCookieAfterName = extractCustomerCookieHeader(profRes) || cookieA;

    // 4. Reject email change when currentPassword is wrong, allow when currentPassword matches
    const wrongEmailChangeRes = await profilePut(
      makeJsonRequest(
        "http://localhost:3000/api/user/profile",
        "PUT",
        {
          email: "bikash.new@example.com",
          currentPassword: "WrongPassword!",
          confirmEmailChange: true,
        },
        updatedCookieAfterName
      )
    );
    expect(wrongEmailChangeRes.status).toBe(401);

    const goodEmailChangeRes = await profilePut(
      makeJsonRequest(
        "http://localhost:3000/api/user/profile",
        "PUT",
        {
          email: "bikash.new@example.com",
          currentPassword: "PasswordOne#1",
          confirmEmailChange: true,
        },
        updatedCookieAfterName
      )
    );
    expect(goodEmailChangeRes.status).toBe(200);
    const goodEmailData = await goodEmailChangeRes.json();
    expect(goodEmailData.profile.email).toBe("bikash.new@example.com");

    // 5. Manage multiple addresses (add 2, edit 1, set default, delete 1, enforce isolation)
    const addr1Res = await addressesPost(
      makeJsonRequest(
        "http://localhost:3000/api/user/addresses",
        "POST",
        {
          label: "Home",
          recipientName: "Bikash K. Tamang",
          phone: "9841001122",
          province: "Bagmati",
          district: "Kathmandu",
          municipality: "Kathmandu Metropolitan City",
          ward: 10,
          street: "New Baneshwor",
        },
        updatedCookieAfterName
      )
    );
    expect(addr1Res.status).toBe(201);
    const addr1 = (await addr1Res.json()).address;
    expect(addr1.isDefault).toBe(true);

    const addr2Res = await addressesPost(
      makeJsonRequest(
        "http://localhost:3000/api/user/addresses",
        "POST",
        {
          label: "Work",
          recipientName: "Bikash Office",
          phone: "9801122334",
          province: "Gandaki",
          district: "Kaski",
          municipality: "Pokhara Metropolitan City",
          ward: 6,
          street: "Lakeside",
        },
        updatedCookieAfterName
      )
    );
    expect(addr2Res.status).toBe(201);
    const addr2 = (await addr2Res.json()).address;

    const editRes = await addressesPut(
      makeJsonRequest(
        "http://localhost:3000/api/user/addresses",
        "PUT",
        { id: addr2.id, street: "Lakeside Road 6" },
        updatedCookieAfterName
      )
    );
    expect(editRes.status).toBe(200);
    expect((await editRes.json()).address.street).toBe("Lakeside Road 6");

    // IDOR guard: Customer B cannot edit or view Customer A's address
    const idorRes = await addressesPut(
      makeJsonRequest(
        "http://localhost:3000/api/user/addresses",
        "PUT",
        { id: addr1.id, street: "Hijacked" },
        cookieB
      )
    );
    expect(idorRes.status).toBe(404);
    const listBRes = await addressesGet(
      makeJsonRequest("http://localhost:3000/api/user/addresses", "GET", undefined, cookieB)
    );
    expect((await listBRes.json()).addresses).toHaveLength(0);

    // Delete addr1 & verify addr2 automatically becomes default
    const delRes = await addressesDelete(
      makeJsonRequest(
        `http://localhost:3000/api/user/addresses?id=${addr1.id}`,
        "DELETE",
        undefined,
        updatedCookieAfterName
      )
    );
    expect(delRes.status).toBe(200);

    // 6. Update password via authenticated /api/auth/reset-password and log back in with new email & password
    const pwdUpdateRes = await resetPasswordPost(
      makeJsonRequest(
        "http://localhost:3000/api/auth/reset-password",
        "POST",
        {
          currentPassword: "PasswordOne#1",
          password: "UpdatedPassword#2026",
        },
        extractCustomerCookieHeader(goodEmailChangeRes) || updatedCookieAfterName
      )
    );
    expect(pwdUpdateRes.status).toBe(200);

    const reloginRes = await loginPost(
      makeJsonRequest("http://localhost:3000/api/auth/login", "POST", {
        email: "bikash.new@example.com",
        password: "UpdatedPassword#2026",
      })
    );
    expect(reloginRes.status).toBe(200);
    const reloginCookie = extractCustomerCookieHeader(reloginRes);

    const sessionRes = await sessionGet(
      makeJsonRequest("http://localhost:3000/api/auth/session", "GET", undefined, reloginCookie)
    );
    const sessionData = await sessionRes.json();
    expect(sessionData.user.name).toBe("Bikash K. Tamang");
    expect(sessionData.user.email).toBe("bikash.new@example.com");
    expect(sessionData.user.avatarUrl).toBe(validPng);

    const reloadedProfile = await (
      await profileGet(
        makeJsonRequest("http://localhost:3000/api/user/profile", "GET", undefined, reloginCookie)
      )
    ).json();
    expect(reloadedProfile.profile.phone).toBe("9841001122");

    const reloadedAddrs = await (
      await addressesGet(
        makeJsonRequest("http://localhost:3000/api/user/addresses", "GET", undefined, reloginCookie)
      )
    ).json();
    expect(reloadedAddrs.addresses).toHaveLength(1);
    expect(reloadedAddrs.addresses[0].street).toBe("Lakeside Road 6");
    expect(reloadedAddrs.addresses[0].isDefault).toBe(true);
  });

  it("enforces Client-only 3-attempt login lockout for 30 minutes, resets on success, prevents concurrency bypass, and leaves Admin login unaffected", async () => {
    const email = "locked-shopper@example.com";
    const rightPassword = "CorrectPassword#77";

    await registerPost(
      makeJsonRequest("http://localhost:3000/api/auth/register", "POST", {
        name: "Suman Shrestha",
        email,
        password: rightPassword,
      })
    );

    // 2 wrong attempts -> 401 with remaining count, then a valid login resets the counter
    const fail1 = await loginPost(
      makeJsonRequest("http://localhost:3000/api/auth/login", "POST", {
        email,
        password: "Wrong1",
      })
    );
    expect(fail1.status).toBe(401);
    expect((await fail1.json()).attemptsRemaining).toBe(2);

    const fail2 = await loginPost(
      makeJsonRequest("http://localhost:3000/api/auth/login", "POST", {
        email,
        password: "Wrong2",
      })
    );
    expect(fail2.status).toBe(401);
    expect((await fail2.json()).attemptsRemaining).toBe(1);

    const recoverySuccess = await loginPost(
      makeJsonRequest("http://localhost:3000/api/auth/login", "POST", {
        email,
        password: rightPassword,
      })
    );
    expect(recoverySuccess.status).toBe(200);

    // 3 consecutive failures after reset trigger 30-minute lock
    vi.useFakeTimers();
    const startNow = new Date("2026-12-11T10:00:00.000Z");
    vi.setSystemTime(startNow);

    const a1 = await loginPost(
      makeJsonRequest("http://localhost:3000/api/auth/login", "POST", { email, password: "Bad" })
    );
    expect(a1.status).toBe(401);
    const a2 = await loginPost(
      makeJsonRequest("http://localhost:3000/api/auth/login", "POST", { email, password: "Bad" })
    );
    expect(a2.status).toBe(401);

    const a3 = await loginPost(
      makeJsonRequest("http://localhost:3000/api/auth/login", "POST", { email, password: "Bad" })
    );
    expect(a3.status).toBe(423);
    const a3Data = await a3.json();
    expect(a3Data.error).toBe(CLIENT_LOCKOUT_MESSAGE);
    expect(a3Data.locked).toBe(true);
    expect(a3Data.remainingSeconds).toBe(1800);

    // Even the RIGHT password must be blocked during the 30-minute lockout window
    const blockedRight = await loginPost(
      makeJsonRequest("http://localhost:3000/api/auth/login", "POST", {
        email,
        password: rightPassword,
      })
    );
    expect(blockedRight.status).toBe(423);

    // Advance 30 minutes + 1 second -> automatically unlocked
    vi.setSystemTime(new Date(startNow.getTime() + 30 * 60 * 1000 + 1000));
    const unlockedSuccess = await loginPost(
      makeJsonRequest("http://localhost:3000/api/auth/login", "POST", {
        email,
        password: rightPassword,
      })
    );
    expect(unlockedSuccess.status).toBe(200);

    // Concurrency protection: 6 simultaneous wrong requests only count 3 before locking the remaining 3 with 423
    const concurrentEmail = "concurrent-shopper@example.com";
    await registerPost(
      makeJsonRequest("http://localhost:3000/api/auth/register", "POST", {
        name: "Concurrent Shopper",
        email: concurrentEmail,
        password: rightPassword,
      })
    );

    const stormResponses = await Promise.all(
      Array.from({ length: 6 }, () =>
        loginPost(
          makeJsonRequest("http://localhost:3000/api/auth/login", "POST", {
            email: concurrentEmail,
            password: "WrongConcurrent",
          })
        )
      )
    );
    const statuses = stormResponses.map((r) => r.status);
    expect(statuses.filter((s) => s === 401)).toHaveLength(2);
    expect(statuses.filter((s) => s === 423)).toHaveLength(4);

    // Admin Immunity: multiple bad client-login attempts against ADMIN_EMAIL never lock Admin Panel login
    const adminEmail = process.env.ADMIN_EMAIL!;
    for (let i = 0; i < 5; i++) {
      const clientAdminTry = await loginPost(
        makeJsonRequest("http://localhost:3000/api/auth/login", "POST", {
          email: adminEmail,
          password: "BadPasswordAttempt",
        })
      );
      expect(clientAdminTry.status).toBe(401);
    }

    const adminLoginRes = await adminLoginPost(
      makeJsonRequest("http://localhost:3000/api/auth/admin/login", "POST", {
        email: adminEmail,
        password: "AdminStrongPass#2026",
      })
    );
    expect(adminLoginRes.status).toBe(200);
    expect(
      (adminLoginRes as unknown as { cookies: { get: (n: string) => unknown } }).cookies.get(
        ADMIN_SESSION_COOKIE
      )
    ).toBeTruthy();
  }, 15000);

  it("renders lockout error message and live countdown in CustomerAuthForm on 423 response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            error: CLIENT_LOCKOUT_MESSAGE,
            locked: true,
            remainingSeconds: 1795,
          }),
          { status: 423, headers: { "Content-Type": "application/json" } }
        )
      )
    );

    render(<CustomerAuthForm initialMode="login" />);

    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: "shopper@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: "Wrong123" },
    });
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));

    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert.textContent).toContain(CLIENT_LOCKOUT_MESSAGE);
      expect(alert.textContent).toContain("Remaining lockout time: 29m 55s");
    });

    expect(
      screen.getByRole("button", { name: /account temporarily locked/i }).hasAttribute("disabled")
    ).toBe(true);
  });

  it("renders upgraded Client Panel cards, descriptions, and editable profile/email/avatar controls in ProfilePage", async () => {
    useAuthStore.setState({
      ready: true,
      user: {
        id: "cust-ui-1",
        name: "Prashant Rai",
        email: "prashant@example.com",
        role: "customer",
      },
      token: null,
      activeShop: null,
      sellerShops: [],
      isAuthPortalOpen: false,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/user/profile")) {
          return new Response(
            JSON.stringify({
              success: true,
              profile: {
                customerId: "cust-ui-1",
                email: "prashant@example.com",
                fullName: "Prashant Rai",
                phone: "9841223344",
                avatarUrl: null,
                preferredLanguage: "en",
                memberSince: "2026-01-01T00:00:00.000Z",
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (url.includes("/api/user/addresses")) {
          return new Response(JSON.stringify({ success: true, addresses: [] }), { status: 200 });
        }
        if (url.includes("/api/orders/my-orders")) {
          return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 });
        }
        if (url.includes("/api/orders/returns")) {
          return new Response(JSON.stringify({ success: true, returns: [] }), { status: 200 });
        }
        if (url.includes("/api/user/wishlist")) {
          return new Response(JSON.stringify({ success: true, wishlist: [] }), { status: 200 });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      })
    );

    render(<ProfilePage />);

    await waitFor(() => {
      expect(screen.getByText("Track your purchases and stay updated on their delivery.")).toBeTruthy();
      expect(screen.getByText("Keep your personal information and preferences up to date.")).toBeTruthy();
      expect(screen.getByText("Manage your delivery locations for a smoother checkout.")).toBeTruthy();
      expect(screen.getByText("Keep track of the products you love and revisit them anytime.")).toBeTruthy();
    });

    const emailInput = screen.getByLabelText(/email address/i) as HTMLInputElement;
    expect(emailInput.disabled).toBe(false);
    expect(screen.queryByLabelText(/confirm current password to change email/i)).toBeNull();
    fireEvent.change(emailInput, { target: { value: "prashant.new@example.com" } });
    expect(screen.getByLabelText(/confirm current password to change email/i)).toBeTruthy();
  });
});
