// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextRequest } from "next/server";
import {
  ApiClientError,
  getUserFriendlyAuthError,
  isSafeUserMessage,
  readApiJson,
  toUserFriendlyCatchError,
} from "@/lib/safe-fetch";
import { proxy } from "@/proxy";
import { LoginForm } from "@/components/auth/LoginForm";
import AdminLoginPage from "@/app/admin-login/page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("safe-fetch helpers", () => {
  it("handles empty response bodies without throwing SyntaxError", async () => {
    const res = new Response("", { status: 502 });
    const parsed = await readApiJson(res);
    expect(parsed.ok).toBe(false);
    expect(parsed.status).toBe(502);
    expect(parsed.isJson).toBe(false);
    expect(parsed.data).toBeNull();
  });

  it("handles HTML error pages without throwing SyntaxError", async () => {
    const res = new Response("<!DOCTYPE html><html><body>502 Bad Gateway</body></html>", {
      status: 502,
      headers: { "Content-Type": "text/html" },
    });
    const parsed = await readApiJson(res);
    expect(parsed.isJson).toBe(false);
    expect(parsed.data).toBeNull();
  });

  it("parses valid JSON responses cleanly", async () => {
    const res = new Response(JSON.stringify({ error: "Invalid email or password" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
    const parsed = await readApiJson<{ error: string }>(res);
    expect(parsed.isJson).toBe(true);
    expect(parsed.data?.error).toBe("Invalid email or password");
  });

  it("filters technical error strings and maps statuses to polite copy", () => {
    expect(isSafeUserMessage("Unexpected end of JSON input")).toBe(false);
    expect(isSafeUserMessage("Prisma P1001: Can't reach database")).toBe(false);
    expect(isSafeUserMessage("<!DOCTYPE html><html>Error</html>")).toBe(false);
    expect(isSafeUserMessage("Invalid email or password")).toBe(true);

    expect(
      getUserFriendlyAuthError(401, "Unexpected end of JSON input", "login")
    ).toBe("Incorrect email or password. Please check your details and try again.");
    expect(getUserFriendlyAuthError(401, undefined, "admin-login")).toBe(
      "Incorrect administrator email or password. Please check your details and try again."
    );
    expect(getUserFriendlyAuthError(429, undefined, "login")).toBe(
      "Too many attempts. Please wait a minute and try again."
    );
    expect(getUserFriendlyAuthError(502, undefined, "login")).toBe(
      "We're having trouble signing you in right now. Please try again shortly."
    );
    expect(getUserFriendlyAuthError(401, "Invalid email or password", "login")).toBe(
      "Invalid email or password"
    );
  });

  it("never exposes raw SyntaxError or runtime messages from catch blocks", () => {
    const fallback = "We're having trouble signing you in right now. Please try again shortly.";
    expect(
      toUserFriendlyCatchError(new SyntaxError("Unexpected end of JSON input"), fallback)
    ).toBe(fallback);
    expect(toUserFriendlyCatchError(new TypeError("Failed to fetch"), fallback)).toBe(
      "Unable to reach the server. Please check your internet connection and try again."
    );
    expect(
      toUserFriendlyCatchError(
        new ApiClientError("Incorrect email or password.", 401),
        fallback
      )
    ).toBe("Incorrect email or password.");
  });
});

describe("auth UI error handling", () => {
  it("LoginForm shows friendly copy instead of Unexpected end of JSON input on empty 500", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(new Response("", { status: 500 }));
    render(<LoginForm onForgotPassword={vi.fn()} />);

    fireEvent.change(screen.getByLabelText("Email Address"), {
      target: { value: "customer@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "SecretPass1!" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Login$/i }));

    await waitFor(() => {
      const alertText = screen.getByRole("alert").textContent || "";
      expect(alertText).toContain("We're having trouble signing you in right now.");
      expect(alertText).not.toMatch(/unexpected end of json/i);
    });
  });

  it("LoginForm shows connection message on offline TypeError", async () => {
    vi.spyOn(global, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
    render(<LoginForm onForgotPassword={vi.fn()} />);

    fireEvent.change(screen.getByLabelText("Email Address"), {
      target: { value: "customer@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "SecretPass1!" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Login$/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Unable to reach the server. Please check your internet connection"
      );
    });
  });

  it("AdminLoginPage shows friendly unavailable copy on empty 503", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(new Response("", { status: 503 }));
    render(<AdminLoginPage />);

    fireEvent.change(screen.getByLabelText("Administrator Email"), {
      target: { value: "admin@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "AdminPass1!" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Access Operations Portal/i }));

    await waitFor(() => {
      const alertText = screen.getByRole("alert").textContent || "";
      expect(alertText).toContain("We're having trouble signing you in right now.");
      expect(alertText).not.toMatch(/unexpected end of json/i);
    });
  });
});

describe("proxy JSON error responses for /api/* routes", () => {
  it("returns JSON 404 for blocked /api/* paths", async () => {
    const req = new NextRequest("https://gorkhacart.np/api/sellers", {
      headers: { "x-forwarded-proto": "https" },
    });
    const res = proxy(req);
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toBe("The requested resource was not found.");
  });

  it("returns JSON 426 for HTTP /api/* requests in production", async () => {
    const originalEnv = process.env.NODE_ENV;
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    try {
      const req = new NextRequest("http://gorkhacart.np/api/auth/login", {
        method: "POST",
        headers: {
          "x-forwarded-proto": "http",
          origin: "http://gorkhacart.np",
        },
      });
      const res = proxy(req);
      expect(res.status).toBe(426);
      const body = (await res.json()) as { error?: string };
      expect(body.error).toContain("secure connection (HTTPS)");
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = originalEnv;
    }
  });
});
