import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AuthExperience } from "../AuthExperience";
import { useAuthStore } from "@/store/authStore";

const mockPush = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    replace: vi.fn(),
  }),
}));

vi.mock("next/image", () => ({
  default: (
    props: React.ImgHTMLAttributes<HTMLImageElement> & {
      priority?: boolean;
      fill?: boolean;
      unoptimized?: boolean;
    }
  ) => {
    const { priority, fill, unoptimized, ...rest } = props;
    void fill;
    void unoptimized;
    return <img {...rest} data-priority={priority ? "true" : "false"} />;
  },
}));

describe("Gorkhacart Client-Side AuthExperience", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({ token: null, user: null });
  });

  it("renders approved layout elements, supplied logo with priority, and no Google/Facebook auth", () => {
    const { container } = render(<AuthExperience initialMode="login" />);

    const logos = screen.getAllByAltText("Gorkhacart logo");
    expect(logos.length).toBeGreaterThanOrEqual(2);
    expect(logos[0].getAttribute("src")).toBe("/icon.png");
    expect(logos[0].getAttribute("data-priority")).toBe("true");

    expect(screen.getByRole("heading", { name: /Welcome Back!/i })).toBeDefined();
    expect(screen.getByText(/Shop Smart\. Live Better\./i)).toBeDefined();
    expect(screen.getByText(/A Happy Customer, Kathmandu/i)).toBeDefined();
    expect(screen.getByText(/Everything You Need/i)).toBeDefined();
    expect(screen.getByText(/Fast Delivery/i)).toBeDefined();
    expect(screen.getByText(/Local Business/i)).toBeDefined();
    expect(screen.getByRole("link", { name: /Gorkhacart/i }).getAttribute("href")).toBe("/");

    // Redundant header/footer controls explicitly removed
    expect(screen.queryByText(/Don't have an account\?/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /^Create Account$/i })).toBeNull();
    expect(screen.queryByText(/Back to Store/i)).toBeNull();

    // Strictly no Google or Facebook auth buttons
    expect(screen.queryByText(/Google/i)).toBeNull();
    expect(screen.queryByText(/Facebook/i)).toBeNull();

    // MagicCard orb glow configured with approved colors behind content
    const magicCard = container.querySelector(".gk-magic-card") as HTMLElement;
    expect(magicCard).not.toBeNull();
    expect(magicCard.style.getPropertyValue("--gk-orb-from")).toBe("#EE4F27");
    expect(magicCard.style.getPropertyValue("--gk-orb-to")).toBe("#6B21EF");
  });

  it("switches smoothly between Login, Create New Account (via tabs and CTAs), and Forgot Password", async () => {
    render(<AuthExperience initialMode="login" />);

    // Card Create New Account button switches to registration mode
    fireEvent.click(screen.getByRole("button", { name: /Create New Account/i }));
    await waitFor(() => {
      expect(screen.getByPlaceholderText("Full Name")).toBeDefined();
      expect(screen.getByPlaceholderText(/Phone Number/i)).toBeDefined();
      expect(screen.getByPlaceholderText("Confirm Password")).toBeDefined();
    });

    // Switch back via tab
    fireEvent.click(screen.getByRole("tab", { name: "Login" }));
    await waitFor(() => {
      expect(screen.getByPlaceholderText("Email Address")).toBeDefined();
      expect(screen.getByRole("button", { name: /^Login$/i })).toBeDefined();
    });

    // Open Forgot Password inline flow
    fireEvent.click(screen.getByRole("button", { name: /Forgot Password\?/i }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Reset Your Password/i })).toBeDefined();
      expect(screen.getByPlaceholderText("Registered Email Address")).toBeDefined();
    });

    // Return to Login
    fireEvent.click(screen.getByRole("button", { name: /Back to Login/i }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /^Login$/i })).toBeDefined();
    });
  });

  it("toggles password visibility without submitting the form and preserves input value", () => {
    const fetchSpy = vi.spyOn(global, "fetch");
    render(<AuthExperience initialMode="login" />);

    const passwordInput = screen.getByLabelText("Password") as HTMLInputElement;
    fireEvent.change(passwordInput, { target: { value: "MySecret123!" } });
    expect(passwordInput.type).toBe("password");

    const toggleBtn = screen.getByRole("button", { name: "Show password" });
    fireEvent.click(toggleBtn);
    expect(passwordInput.type).toBe("text");
    expect(passwordInput.value).toBe("MySecret123!");
    expect(fetchSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
    expect(passwordInput.type).toBe("password");
    expect(passwordInput.value).toBe("MySecret123!");

    fetchSpy.mockRestore();
  });

  it("validates email on blur and submits login showing loading state, handling errors safely, and clearing password", async () => {
    let resolveFetch!: (val: Response) => void;
    const fetchSpy = vi.spyOn(global, "fetch").mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        })
    );

    render(<AuthExperience initialMode="login" />);

    const emailInput = screen.getByLabelText("Email Address") as HTMLInputElement;
    const passwordInput = screen.getByLabelText("Password") as HTMLInputElement;

    fireEvent.change(emailInput, { target: { value: "not-an-email" } });
    fireEvent.blur(emailInput);
    await waitFor(() => {
      expect(screen.getByText(/Please enter a valid email address/i)).toBeDefined();
    });

    fireEvent.change(emailInput, { target: { value: "ram@gorkhacart.np" } });
    fireEvent.change(passwordInput, { target: { value: "WrongPassword1!" } });
    fireEvent.click(screen.getByRole("button", { name: /^Login$/i }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Signing in\.\.\./i })).toHaveProperty(
        "disabled",
        true
      );
    });

    resolveFetch(
      new Response(
        JSON.stringify({
          error: "Invalid email or password",
          attemptsRemaining: 2,
        }),
        { status: 401, headers: { "Content-Type": "application/json" } }
      )
    );

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Invalid email or password");
      expect(screen.getByText(/2 attempts remaining/i)).toBeDefined();
    });

    // Preserves email and clears password immediately on failure
    expect(emailInput.value).toBe("ram@gorkhacart.np");
    expect(passwordInput.value).toBe("");

    fetchSpy.mockRestore();
  });

  it("navigates to /profile after successful server verification", async () => {
    const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          user: {
            id: "cust-123",
            name: "Sita Sharma",
            email: "sita@gorkhacart.np",
            role: "customer",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    render(<AuthExperience initialMode="login" />);

    fireEvent.change(screen.getByLabelText("Email Address"), {
      target: { value: "sita@gorkhacart.np" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "ValidPass123!" },
    });
    fireEvent.click(screen.getByLabelText("Remember me"));
    fireEvent.click(screen.getByRole("button", { name: /^Login$/i }));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith("/profile");
    });

    const callBody = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    expect(callBody).toMatchObject({
      email: "sita@gorkhacart.np",
      rememberMe: true,
    });

    fetchSpy.mockRestore();
  });

  it("submits forgot-password recovery and displays a neutral confirmation message", async () => {
    const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          message: "If an account exists for this email, you will receive instructions.",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    render(<AuthExperience initialMode="login" />);
    fireEvent.click(screen.getByRole("button", { name: /Forgot Password\?/i }));

    await waitFor(() => {
      expect(screen.getByLabelText("Registered Email Address")).toBeDefined();
    });

    fireEvent.change(screen.getByLabelText("Registered Email Address"), {
      target: { value: "user@gorkhacart.np" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Send Reset Link/i }));

    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain(
        "If an account exists for user@gorkhacart.np"
      );
    });

    fetchSpy.mockRestore();
  });

  it("handles pointer move on MagicCard without throwing or blocking inputs", () => {
    const { container } = render(<AuthExperience initialMode="login" />);
    const magicCard = container.querySelector(".gk-magic-card") as HTMLElement;
    fireEvent.pointerMove(magicCard, { clientX: 120, clientY: 80, pointerType: "mouse" });
    fireEvent.pointerLeave(magicCard);
    expect(screen.getByLabelText("Email Address")).toBeDefined();
  });
});
