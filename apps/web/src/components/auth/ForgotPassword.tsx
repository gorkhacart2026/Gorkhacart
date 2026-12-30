"use client";

import React, { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import clsx from "clsx";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Mail,
  ShieldCheck,
} from "lucide-react";
import { forgotPasswordSchema, type ForgotPasswordFormValues } from "./schemas";
import {
  ApiClientError,
  getAuthUnavailableFallback,
  getUserFriendlyAuthError,
  readApiJson,
  toUserFriendlyCatchError,
} from "@/lib/safe-fetch";

interface ForgotPasswordProps {
  onBackToLogin: () => void;
}

/**
 * Inline password-recovery flow calling /api/auth/forgot-password with a
 * neutral confirmation message that avoids revealing account existence.
 */
export function ForgotPassword({ onBackToLogin }: ForgotPasswordProps) {
  const [serverError, setServerError] = useState("");
  const [submittedEmail, setSubmittedEmail] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotPasswordFormValues>({
    resolver: zodResolver(forgotPasswordSchema),
    mode: "onBlur",
    reValidateMode: "onChange",
    defaultValues: { email: "" },
  });

  const onSubmit = async (values: ForgotPasswordFormValues) => {
    setServerError("");
    const normalized = values.email.trim().toLowerCase();

    try {
      const response = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: normalized }),
      });
      const parsed = await readApiJson<{ error?: string }>(response);
      const result = parsed.data;

      if (!response.ok) {
        throw new ApiClientError(
          getUserFriendlyAuthError(response.status, result?.error, "forgot"),
          response.status
        );
      }

      if (!parsed.isJson) {
        throw new ApiClientError(
          getAuthUnavailableFallback("forgot"),
          response.status
        );
      }

      setSubmittedEmail(normalized);
    } catch (err) {
      setServerError(
        toUserFriendlyCatchError(err, getAuthUnavailableFallback("forgot"))
      );
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <button
          type="button"
          onClick={onBackToLogin}
          className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-semibold text-text-info hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring rounded"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          <span>Back to Login</span>
        </button>
        <h2 className="text-lg font-bold text-text-primary">Reset Your Password</h2>
        <p className="text-xs text-text-secondary leading-relaxed">
          Enter your registered email address and we will send recovery instructions if an account matches.
        </p>
      </div>

      {serverError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-border-default bg-surface-danger-soft p-3 text-xs text-text-danger"
        >
          <AlertCircle size={15} aria-hidden="true" className="shrink-0 mt-0.5" />
          <span>{serverError}</span>
        </div>
      )}

      {submittedEmail ? (
        <div
          role="status"
          className="space-y-3 rounded-xl border border-border-default bg-surface-success-soft p-4"
        >
          <div className="flex items-center gap-2 text-sm font-bold text-text-success">
            <CheckCircle2 size={18} aria-hidden="true" />
            <span>Check Your Email</span>
          </div>
          <p className="text-xs text-text-secondary leading-relaxed">
            If an account exists for{" "}
            <strong className="font-semibold text-text-primary">{submittedEmail}</strong>, you will receive password reset instructions shortly. Please also check your spam folder.
          </p>
          <button
            type="button"
            onClick={onBackToLogin}
            className="gk-auth-primary-btn min-h-[44px] w-full rounded-xl px-5 py-2.5 text-sm font-semibold text-white transition-colors"
          >
            Return to Login
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="forgot-email" className="sr-only">
              Registered Email Address
            </label>
            <div className="relative flex items-center">
              <Mail
                size={17}
                aria-hidden="true"
                className="pointer-events-none absolute left-3.5 text-text-muted"
              />
              <input
                id="forgot-email"
                type="email"
                autoComplete="email"
                placeholder="Registered Email Address"
                aria-invalid={Boolean(errors.email)}
                aria-describedby={errors.email ? "forgot-email-error" : undefined}
                className={clsx(
                  "no-floating-input min-h-[46px] w-full rounded-xl border bg-surface-primary dark:bg-input-background pl-11 pr-4 text-sm text-text-primary placeholder:text-text-muted outline-none transition-[border-color,box-shadow] duration-200",
                  errors.email
                    ? "border-accent-danger focus:border-accent-danger focus:shadow-[0_0_0_3px_rgba(220,38,38,0.14)]"
                    : "border-border-default focus:border-[#EE4F27] focus:shadow-[0_0_0_3px_rgba(238,79,39,0.14)]"
                )}
                {...register("email")}
              />
            </div>
            {errors.email && (
              <p
                id="forgot-email-error"
                role="alert"
                className="flex items-center gap-1.5 text-xs font-medium text-text-danger"
              >
                <AlertCircle size={13} aria-hidden="true" className="shrink-0" />
                <span>{errors.email.message}</span>
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            aria-busy={isSubmitting}
            className="gk-auth-primary-btn group min-h-[44px] w-full rounded-xl px-5 py-2.5 text-sm font-semibold text-white flex items-center justify-center gap-2 disabled:opacity-65 focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            {isSubmitting ? (
              <>
                <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                <span>Sending link...</span>
              </>
            ) : (
              <>
                <span>Send Reset Link</span>
                <ArrowRight
                  size={16}
                  aria-hidden="true"
                  className="transition-transform duration-200 ease-out group-hover:translate-x-[3px]"
                />
              </>
            )}
          </button>

          <p className="flex items-center justify-center gap-1.5 text-[11px] text-text-muted">
            <ShieldCheck size={13} aria-hidden="true" className="text-text-info shrink-0" />
            <span>Protected recovery flow — we never confirm whether an email exists.</span>
          </p>
        </form>
      )}
    </div>
  );
}
