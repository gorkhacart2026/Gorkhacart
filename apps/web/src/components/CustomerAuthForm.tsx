"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ShieldAlert, Clock } from "lucide-react";
import { useAuthStore, type User } from "@/store/authStore";
import {
  ApiClientError,
  getAuthUnavailableFallback,
  getUserFriendlyAuthError,
  readApiJson,
  toUserFriendlyCatchError,
} from "@/lib/safe-fetch";
import { FloatingInput } from "@/components/ui/FloatingInput";

function formatRemainingDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}m ${String(secs).padStart(2, "0")}s`;
}

export function CustomerAuthForm({
  initialMode = "login",
  initialError = "",
}: {
  initialMode?: "login" | "signup";
  initialError?: string;
}) {
  const [mode, setMode] = useState<"login" | "signup">(initialMode);
  const [error, setError] = useState(initialError);
  const [infoMessage, setInfoMessage] = useState("");
  const [attemptsHint, setAttemptsHint] = useState<string>("");
  const [lockoutRemainingSec, setLockoutRemainingSec] = useState<number>(0);
  const [loading, setLoading] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [agreed, setAgreed] = useState(false);
  const router = useRouter();

  useEffect(() => {
    if (lockoutRemainingSec <= 0) return;
    const timer = setInterval(() => {
      setLockoutRemainingSec((prev) => {
        if (prev <= 1) {
          setError("");
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [lockoutRemainingSec]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setInfoMessage("");
    setAttemptsHint("");
    setLoading(true);

    try {
      const response = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(mode === "signup" ? { name: name.trim() } : {}),
          email: email.trim().toLowerCase(),
          password,
        }),
      });
      const parsed = await readApiJson<{
        error?: string;
        locked?: boolean;
        remainingSeconds?: number;
        attemptsRemaining?: number;
        requiresConfirmation?: boolean;
        message?: string;
        user?: User;
      }>(response);
      const result = parsed.data;

      if (!response.ok) {
        if (response.status === 423 || result?.locked) {
          const remaining =
            typeof result?.remainingSeconds === "number" && result.remainingSeconds > 0
              ? result.remainingSeconds
              : 30 * 60;
          setLockoutRemainingSec(remaining);
          setAttemptsHint("");
        } else if (
          mode === "login" &&
          typeof result?.attemptsRemaining === "number" &&
          result.attemptsRemaining > 0 &&
          result.attemptsRemaining < 3
        ) {
          const plural = result.attemptsRemaining === 1 ? "attempt" : "attempts";
          setAttemptsHint(
            `${result.attemptsRemaining} ${plural} remaining before a temporary 30-minute lock.`
          );
        }
        throw new ApiClientError(
          getUserFriendlyAuthError(response.status, result?.error, mode),
          response.status
        );
      }

      if (!parsed.isJson || (!result?.requiresConfirmation && !result?.user)) {
        throw new ApiClientError(
          getAuthUnavailableFallback(mode),
          response.status
        );
      }

      setLockoutRemainingSec(0);
      setAttemptsHint("");

      if (result.requiresConfirmation) {
        setInfoMessage(
          result.message ||
            "Account created! Please check your email inbox to confirm your address before signing in."
        );
        setPassword("");
        return;
      }

      if (result.user) {
        useAuthStore.getState().setAuth(undefined, result.user);
        router.push("/profile");
      }
    } catch (err) {
      // Zero out sensitive password immediately on error while preserving entered name & email
      setPassword("");
      setError(
        toUserFriendlyCatchError(err, getAuthUnavailableFallback(mode))
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="w-full max-w-md mx-auto rounded-2xl bg-surface-primary border border-border-default p-6 sm:p-8 shadow-sm">
      <h1 className="text-2xl font-bold text-text-primary">
        {mode === "login" ? "Sign in to Gorkhacart" : "Create your account"}
      </h1>
      <p className="mt-2 text-sm text-text-secondary">
        Use your email and password to shop and manage your orders.
      </p>

      {error && (
        <div
          role="alert"
          className="my-4 p-3.5 rounded-xl bg-surface-danger-soft text-text-danger text-sm border border-border-default space-y-1.5"
        >
          <div className="flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <p className="font-medium leading-snug">{error}</p>
          </div>
          {lockoutRemainingSec > 0 && (
            <p className="flex items-center gap-1.5 text-xs font-semibold pl-6">
              <Clock className="w-3.5 h-3.5" aria-hidden="true" />
              Remaining lockout time: {formatRemainingDuration(lockoutRemainingSec)}
            </p>
          )}
          {attemptsHint && lockoutRemainingSec <= 0 && (
            <p className="text-xs pl-6 opacity-90">{attemptsHint}</p>
          )}
        </div>
      )}

      {infoMessage && (
        <div role="status" className="my-4 p-3 rounded-lg bg-surface-success-soft text-text-success text-sm border border-border-default">
          <p className="font-semibold">Check your email</p>
          <p className="mt-1 text-xs">{infoMessage}</p>
        </div>
      )}

      <form onSubmit={submit} className="mt-6 space-y-4">
        {mode === "signup" && (
          <FloatingInput
            id="auth-name"
            name="name"
            type="text"
            label="Full name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="name"
            required
            minLength={2}
            maxLength={100}
          />
        )}

        <FloatingInput
          id="auth-email"
          name="email"
          type="email"
          label="Email"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (lockoutRemainingSec > 0) {
              setLockoutRemainingSec(0);
              setError("");
            }
            if (attemptsHint) setAttemptsHint("");
          }}
          autoComplete="email"
          required
          maxLength={254}
        />

        <div className="space-y-1.5">
          <FloatingInput
            id="auth-password"
            name="password"
            type="password"
            label="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === "signup" ? "new-password" : "current-password"}
            required
            minLength={mode === "signup" ? 8 : 1}
            maxLength={72}
          />
          {mode === "login" && (
            <div className="flex justify-end">
              <Link
                href="/forgot-password"
                className="text-xs text-text-info hover:opacity-80 hover:underline"
              >
                Forgot password?
              </Link>
            </div>
          )}
        </div>

        {mode === "signup" && (
          <div className="flex items-start gap-2 text-sm text-text-secondary">
            <input
              id="auth-terms"
              type="checkbox"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
              required
              className="mt-1 h-4 w-4 rounded border-input-border bg-input-background text-text-info focus:ring-2 focus:ring-focus-ring"
            />
            <label htmlFor="auth-terms">
              I agree to the{" "}
              <Link href="/terms" className="underline text-text-info hover:opacity-85">
                Terms
              </Link>{" "}
              and{" "}
              <Link href="/privacy" className="underline text-text-info hover:opacity-85">
                Privacy Policy
              </Link>
              .
            </label>
          </div>
        )}

        <button
          disabled={loading || (mode === "login" && lockoutRemainingSec > 0)}
          className="btn-primary-orange w-full rounded-lg p-3 font-semibold disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          {loading
            ? "Please wait…"
            : mode === "login"
              ? lockoutRemainingSec > 0
                ? "Account Temporarily Locked"
                : "Sign in"
              : "Create account"}
        </button>
      </form>

      <button
        type="button"
        className="mt-5 text-sm text-text-info underline hover:opacity-85 transition-opacity focus-visible:outline-2 focus-visible:outline-focus-ring rounded"
        onClick={() => {
          setMode(mode === "login" ? "signup" : "login");
          setError("");
          setInfoMessage("");
          setAttemptsHint("");
          setLockoutRemainingSec(0);
          setPassword("");
        }}
      >
        {mode === "login" ? "New here? Create an account" : "Already registered? Sign in"}
      </button>
    </section>
  );
}
