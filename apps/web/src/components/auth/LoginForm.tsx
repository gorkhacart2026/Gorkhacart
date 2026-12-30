"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { motion } from "framer-motion";
import clsx from "clsx";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Loader2,
  Mail,
  ShieldAlert,
} from "lucide-react";
import { useAuthStore, type User } from "@/store/authStore";
import {
  ApiClientError,
  getAuthUnavailableFallback,
  getUserFriendlyAuthError,
  readApiJson,
  toUserFriendlyCatchError,
} from "@/lib/safe-fetch";
import { PasswordInput } from "./PasswordInput";
import { loginSchema, type LoginFormValues } from "./schemas";

interface LoginFormProps {
  initialError?: string;
  onForgotPassword: () => void;
  onSuccess?: () => void;
}

function formatRemainingDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}m ${String(secs).padStart(2, "0")}s`;
}

export function LoginForm({ initialError = "", onForgotPassword, onSuccess }: LoginFormProps) {
  const router = useRouter();
  const [serverError, setServerError] = useState(initialError);
  const [attemptsHint, setAttemptsHint] = useState("");
  const [lockoutRemainingSec, setLockoutRemainingSec] = useState(0);

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, touchedFields, isSubmitting, dirtyFields },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    mode: "onBlur",
    reValidateMode: "onChange",
    defaultValues: {
      email: "",
      password: "",
      rememberMe: false,
    },
  });

  useEffect(() => {
    if (lockoutRemainingSec <= 0) return;
    const timer = window.setInterval(() => {
      setLockoutRemainingSec((prev) => {
        if (prev <= 1) {
          setServerError("");
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockoutRemainingSec]);

  const onSubmit = async (values: LoginFormValues) => {
    setServerError("");
    setAttemptsHint("");

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: values.email.trim().toLowerCase(),
          password: values.password,
          rememberMe: values.rememberMe,
        }),
      });
      const parsed = await readApiJson<{
        error?: string;
        locked?: boolean;
        remainingSeconds?: number;
        attemptsRemaining?: number;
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
          getUserFriendlyAuthError(response.status, result?.error, "login"),
          response.status
        );
      }

      if (!parsed.isJson || !result?.user) {
        throw new ApiClientError(
          getAuthUnavailableFallback("login"),
          response.status
        );
      }

      setLockoutRemainingSec(0);
      setAttemptsHint("");

      useAuthStore.getState().setAuth(undefined, result.user);
      if (onSuccess) {
        onSuccess();
      } else {
        router.push("/profile");
      }
    } catch (err) {
      setValue("password", "", { shouldValidate: false });
      setServerError(
        toUserFriendlyCatchError(err, getAuthUnavailableFallback("login"))
      );
    }
  };

  const emailValid = Boolean(touchedFields.email && dirtyFields.email && !errors.email);
  const passwordValid = Boolean(touchedFields.password && dirtyFields.password && !errors.password);
  const isLocked = lockoutRemainingSec > 0;

  return (
    <form
      id="auth-panel-login"
      role="tabpanel"
      aria-labelledby="auth-tab-login"
      onSubmit={handleSubmit(onSubmit)}
      noValidate
      className="space-y-4"
    >
      {serverError && (
        <div
          role="alert"
          className="rounded-xl border border-border-default bg-surface-danger-soft p-3.5 text-sm text-text-danger space-y-1.5"
        >
          <div className="flex items-start gap-2">
            <ShieldAlert size={16} aria-hidden="true" className="shrink-0 mt-0.5" />
            <p className="font-medium leading-snug">{serverError}</p>
          </div>
          {isLocked && (
            <p className="flex items-center gap-1.5 pl-6 text-xs font-semibold">
              <Clock size={13} aria-hidden="true" />
              Remaining lockout time: {formatRemainingDuration(lockoutRemainingSec)}
            </p>
          )}
          {attemptsHint && !isLocked && (
            <p className="pl-6 text-xs opacity-90">{attemptsHint}</p>
          )}
        </div>
      )}

      {/* Email Address */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.36, delay: 0.06, ease: "easeOut" }}
        className="space-y-1.5"
      >
        <label htmlFor="login-email" className="sr-only">
          Email Address
        </label>
        <div className="relative flex items-center">
          <Mail
            size={17}
            aria-hidden="true"
            className={clsx(
              "pointer-events-none absolute left-3.5 transition-colors duration-200",
              errors.email ? "text-accent-danger" : "text-text-muted"
            )}
          />
          <input
            id="login-email"
            type="email"
            autoComplete="email"
            placeholder="Email Address"
            aria-invalid={Boolean(errors.email)}
            aria-describedby={errors.email ? "login-email-error" : undefined}
            className={clsx(
              "no-floating-input min-h-[46px] w-full rounded-xl border bg-surface-primary dark:bg-input-background pl-11 pr-10 text-sm text-text-primary placeholder:text-text-muted outline-none transition-[border-color,box-shadow,background-color] duration-200 ease-out",
              errors.email
                ? "border-accent-danger focus:border-accent-danger focus:shadow-[0_0_0_3px_rgba(220,38,38,0.14)]"
                : emailValid
                  ? "border-emerald-500/70 focus:border-[#EE4F27] focus:shadow-[0_0_0_3px_rgba(238,79,39,0.14)]"
                  : "border-border-default hover:border-text-muted/60 focus:border-[#EE4F27] focus:shadow-[0_0_0_3px_rgba(238,79,39,0.14)]"
            )}
            {...register("email", {
              onChange: () => {
                if (isLocked) {
                  setLockoutRemainingSec(0);
                  setServerError("");
                }
                if (attemptsHint) setAttemptsHint("");
              },
            })}
          />
          {emailValid && (
            <CheckCircle2
              size={15}
              aria-hidden="true"
              className="pointer-events-none absolute right-3.5 text-emerald-600 dark:text-emerald-400"
            />
          )}
        </div>
        {errors.email && (
          <p
            id="login-email-error"
            role="alert"
            className="flex items-center gap-1.5 text-xs font-medium text-text-danger"
          >
            <AlertCircle size={13} aria-hidden="true" className="shrink-0" />
            <span>{errors.email.message}</span>
          </p>
        )}
      </motion.div>

      {/* Password */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.36, delay: 0.13, ease: "easeOut" }}
      >
        <PasswordInput
          id="login-password"
          label="Password"
          placeholder="Password"
          autoComplete="current-password"
          error={errors.password?.message}
          isValid={passwordValid}
          {...register("password")}
        />
      </motion.div>

      {/* Remember me + Forgot Password */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.36, delay: 0.2, ease: "easeOut" }}
        className="flex items-center justify-between gap-2 text-xs sm:text-sm"
      >
        <label
          htmlFor="login-remember"
          className="inline-flex min-h-[36px] cursor-pointer items-center gap-2 text-text-secondary select-none"
        >
          <input
            id="login-remember"
            type="checkbox"
            className="h-4 w-4 rounded border-border-default text-accent-primary accent-[#EE4F27] focus:ring-2 focus:ring-focus-ring"
            {...register("rememberMe")}
          />
          <span>Remember me</span>
        </label>

        <button
          type="button"
          onClick={onForgotPassword}
          className="min-h-[36px] font-semibold text-accent-primary hover:text-accent-hover hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring rounded px-1 transition-colors"
        >
          Forgot Password?
        </button>
      </motion.div>

      {/* Primary Orange Login Button */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.36, delay: 0.27, ease: "easeOut" }}
      >
        <button
          type="submit"
          disabled={isSubmitting || isLocked}
          aria-busy={isSubmitting}
          className="gk-auth-primary-btn group min-h-[44px] w-full rounded-xl px-5 py-2.5 text-sm font-semibold text-white flex items-center justify-center gap-2 disabled:opacity-65 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-focus-ring focus-visible:outline-offset-2"
        >
          {isSubmitting ? (
            <>
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              <span>Signing in...</span>
            </>
          ) : isLocked ? (
            <span>Account Temporarily Locked</span>
          ) : (
            <>
              <span>Login</span>
              <ArrowRight
                size={16}
                strokeWidth={2}
                aria-hidden="true"
                className="transition-transform duration-150 ease-out group-hover:translate-x-[2px]"
              />
            </>
          )}
        </button>
      </motion.div>
    </form>
  );
}
