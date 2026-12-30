"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { motion } from "framer-motion";
import clsx from "clsx";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Mail,
  Phone,
  ShieldAlert,
  User,
} from "lucide-react";
import { useAuthStore, type User as AuthUser } from "@/store/authStore";
import {
  ApiClientError,
  getAuthUnavailableFallback,
  getUserFriendlyAuthError,
  readApiJson,
  toUserFriendlyCatchError,
} from "@/lib/safe-fetch";
import { PasswordInput } from "./PasswordInput";
import { registerSchema, type RegisterFormValues } from "./schemas";

interface RegisterFormProps {
  onSuccess?: () => void;
}

export function RegisterForm({ onSuccess }: RegisterFormProps = {}) {
  const router = useRouter();
  const [serverError, setServerError] = useState("");
  const [infoMessage, setInfoMessage] = useState("");

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, touchedFields, dirtyFields, isSubmitting },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    mode: "onBlur",
    reValidateMode: "onChange",
    defaultValues: {
      name: "",
      email: "",
      phone: "",
      password: "",
      confirmPassword: "",
      acceptTerms: false,
    },
  });

  const onSubmit = async (values: RegisterFormValues) => {
    setServerError("");
    setInfoMessage("");

    try {
      const response = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: values.name.trim(),
          email: values.email.trim().toLowerCase(),
          phone: values.phone.trim(),
          password: values.password,
        }),
      });
      const parsed = await readApiJson<{
        error?: string;
        requiresConfirmation?: boolean;
        message?: string;
        user?: AuthUser;
      }>(response);
      const result = parsed.data;

      if (!response.ok) {
        throw new ApiClientError(
          getUserFriendlyAuthError(response.status, result?.error, "signup"),
          response.status
        );
      }

      if (!parsed.isJson || (!result?.requiresConfirmation && !result?.user)) {
        throw new ApiClientError(
          getAuthUnavailableFallback("signup"),
          response.status
        );
      }

      if (result.requiresConfirmation) {
        setInfoMessage(
          result.message ||
            "Account created! Please check your email inbox to confirm your address before signing in."
        );
        setValue("password", "", { shouldValidate: false });
        setValue("confirmPassword", "", { shouldValidate: false });
        return;
      }

      if (result.user) {
        useAuthStore.getState().setAuth(undefined, result.user);
        if (onSuccess) {
          onSuccess();
        } else {
          router.push("/profile");
        }
      }
    } catch (err) {
      setValue("password", "", { shouldValidate: false });
      setValue("confirmPassword", "", { shouldValidate: false });
      setServerError(
        toUserFriendlyCatchError(err, getAuthUnavailableFallback("signup"))
      );
    }
  };

  const renderFieldError = (id: string, message?: string) =>
    message ? (
      <p
        id={id}
        role="alert"
        className="flex items-center gap-1.5 text-xs font-medium text-text-danger"
      >
        <AlertCircle size={13} aria-hidden="true" className="shrink-0" />
        <span>{message}</span>
      </p>
    ) : null;

  const inputClass = (hasError: boolean, valid: boolean) =>
    clsx(
      "no-floating-input min-h-[44px] w-full rounded-xl border bg-surface-primary dark:bg-input-background pl-11 pr-10 text-sm text-text-primary placeholder:text-text-muted outline-none transition-[border-color,box-shadow,background-color] duration-200 ease-out",
      hasError
        ? "border-accent-danger focus:border-accent-danger focus:shadow-[0_0_0_3px_rgba(220,38,38,0.14)]"
        : valid
          ? "border-emerald-500/70 focus:border-[#EE4F27] focus:shadow-[0_0_0_3px_rgba(238,79,39,0.14)]"
          : "border-border-default hover:border-text-muted/60 focus:border-[#EE4F27] focus:shadow-[0_0_0_3px_rgba(238,79,39,0.14)]"
    );

  const nameValid = Boolean(touchedFields.name && dirtyFields.name && !errors.name);
  const emailValid = Boolean(touchedFields.email && dirtyFields.email && !errors.email);
  const phoneValid = Boolean(touchedFields.phone && dirtyFields.phone && !errors.phone);
  const passwordValid = Boolean(touchedFields.password && dirtyFields.password && !errors.password);
  const confirmValid = Boolean(
    touchedFields.confirmPassword && dirtyFields.confirmPassword && !errors.confirmPassword
  );

  return (
    <form
      id="auth-panel-signup"
      role="tabpanel"
      aria-labelledby="auth-tab-signup"
      onSubmit={handleSubmit(onSubmit)}
      noValidate
      className="space-y-3"
    >
      {serverError && (
        <div
          role="alert"
          className="rounded-xl border border-border-default bg-surface-danger-soft p-3 text-xs sm:text-sm text-text-danger flex items-start gap-2"
        >
          <ShieldAlert size={16} aria-hidden="true" className="shrink-0 mt-0.5" />
          <p className="font-medium leading-snug">{serverError}</p>
        </div>
      )}

      {infoMessage && (
        <div
          role="status"
          className="rounded-xl border border-border-default bg-surface-success-soft p-3.5 text-text-success"
        >
          <p className="text-sm font-semibold">Check your email</p>
          <p className="mt-1 text-xs leading-relaxed">{infoMessage}</p>
        </div>
      )}

      {/* Full Name */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, delay: 0.03, ease: "easeOut" }}
        className="space-y-1"
      >
        <label htmlFor="register-name" className="sr-only">
          Full name
        </label>
        <div className="relative flex items-center">
          <User size={16} aria-hidden="true" className="pointer-events-none absolute left-3.5 text-text-muted" />
          <input
            id="register-name"
            type="text"
            autoComplete="name"
            placeholder="Full Name"
            aria-invalid={Boolean(errors.name)}
            aria-describedby={errors.name ? "register-name-error" : undefined}
            className={inputClass(Boolean(errors.name), nameValid)}
            {...register("name")}
          />
          {nameValid && (
            <CheckCircle2 size={15} aria-hidden="true" className="pointer-events-none absolute right-3.5 text-emerald-600 dark:text-emerald-400" />
          )}
        </div>
        {renderFieldError("register-name-error", errors.name?.message)}
      </motion.div>

      {/* Email Address */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, delay: 0.06, ease: "easeOut" }}
        className="space-y-1"
      >
        <label htmlFor="register-email" className="sr-only">
          Email Address
        </label>
        <div className="relative flex items-center">
          <Mail size={16} aria-hidden="true" className="pointer-events-none absolute left-3.5 text-text-muted" />
          <input
            id="register-email"
            type="email"
            autoComplete="email"
            placeholder="Email Address"
            aria-invalid={Boolean(errors.email)}
            aria-describedby={errors.email ? "register-email-error" : undefined}
            className={inputClass(Boolean(errors.email), emailValid)}
            {...register("email")}
          />
          {emailValid && (
            <CheckCircle2 size={15} aria-hidden="true" className="pointer-events-none absolute right-3.5 text-emerald-600 dark:text-emerald-400" />
          )}
        </div>
        {renderFieldError("register-email-error", errors.email?.message)}
      </motion.div>

      {/* Phone Number */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, delay: 0.09, ease: "easeOut" }}
        className="space-y-1"
      >
        <label htmlFor="register-phone" className="sr-only">
          Phone Number
        </label>
        <div className="relative flex items-center">
          <Phone size={16} aria-hidden="true" className="pointer-events-none absolute left-3.5 text-text-muted" />
          <input
            id="register-phone"
            type="tel"
            autoComplete="tel"
            placeholder="Phone Number (e.g. 98XXXXXXXX)"
            aria-invalid={Boolean(errors.phone)}
            aria-describedby={errors.phone ? "register-phone-error" : undefined}
            className={inputClass(Boolean(errors.phone), phoneValid)}
            {...register("phone")}
          />
          {phoneValid && (
            <CheckCircle2 size={15} aria-hidden="true" className="pointer-events-none absolute right-3.5 text-emerald-600 dark:text-emerald-400" />
          )}
        </div>
        {renderFieldError("register-phone-error", errors.phone?.message)}
      </motion.div>

      {/* Password */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, delay: 0.12, ease: "easeOut" }}
      >
        <PasswordInput
          id="register-password"
          label="Password"
          placeholder="Password (min. 8 characters)"
          autoComplete="new-password"
          error={errors.password?.message}
          isValid={passwordValid}
          {...register("password")}
        />
      </motion.div>

      {/* Confirm Password */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, delay: 0.15, ease: "easeOut" }}
      >
        <PasswordInput
          id="register-confirm-password"
          label="Confirm Password"
          placeholder="Confirm Password"
          autoComplete="new-password"
          error={errors.confirmPassword?.message}
          isValid={confirmValid}
          {...register("confirmPassword")}
        />
      </motion.div>

      {/* Terms Acceptance */}
      <div className="space-y-1 pt-0.5">
        <div className="flex items-start gap-2 text-xs text-text-secondary">
          <input
            id="register-terms"
            type="checkbox"
            aria-invalid={Boolean(errors.acceptTerms)}
            aria-describedby={errors.acceptTerms ? "register-terms-error" : undefined}
            className="mt-0.5 h-4 w-4 rounded border-border-default accent-[#EE4F27] focus:ring-2 focus:ring-focus-ring"
            {...register("acceptTerms")}
          />
          <label htmlFor="register-terms" className="leading-snug cursor-pointer">
            I agree to the{" "}
            <Link href="/terms" className="font-semibold text-text-info underline hover:opacity-85">
              Terms
            </Link>{" "}
            and{" "}
            <Link href="/privacy" className="font-semibold text-text-info underline hover:opacity-85">
              Privacy Policy
            </Link>
            .
          </label>
        </div>
        {renderFieldError("register-terms-error", errors.acceptTerms?.message)}
      </div>

      {/* Create Account Button */}
      <button
        type="submit"
        disabled={isSubmitting}
        aria-busy={isSubmitting}
        className="gk-auth-primary-btn group min-h-[44px] w-full rounded-xl px-5 py-2.5 text-sm font-semibold text-white flex items-center justify-center gap-2 disabled:opacity-65 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-focus-ring focus-visible:outline-offset-2"
      >
        {isSubmitting ? (
          <>
            <Loader2 size={17} className="animate-spin" aria-hidden="true" />
            <span>Creating account...</span>
          </>
        ) : (
          <>
            <span>Create Account</span>
            <ArrowRight
              size={17}
              aria-hidden="true"
              className="transition-transform duration-200 ease-out group-hover:translate-x-[3px]"
            />
          </>
        )}
      </button>
    </form>
  );
}
