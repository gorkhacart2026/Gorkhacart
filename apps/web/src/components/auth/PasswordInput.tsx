"use client";

import React, { useId, useRef, useState } from "react";
import clsx from "clsx";
import { AlertCircle, CheckCircle2, Eye, EyeOff, Lock } from "lucide-react";

export interface PasswordInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> {
  label?: string;
  error?: string;
  isValid?: boolean;
  wrapperClassName?: string;
}

/**
 * Accessible password input with non-submitting show/hide toggle that preserves
 * input value and cursor selection range across visibility switches.
 */
export const PasswordInput = React.forwardRef<HTMLInputElement, PasswordInputProps>(
  function PasswordInput(
    {
      id,
      label = "Password",
      error,
      isValid = false,
      wrapperClassName,
      className,
      placeholder = "Password",
      ...props
    },
    forwardedRef
  ) {
    const generatedId = useId();
    const inputId = id || generatedId;
    const errorId = `${inputId}-error`;
    const [visible, setVisible] = useState(false);
    const innerRef = useRef<HTMLInputElement | null>(null);

    const setRefs = (node: HTMLInputElement | null) => {
      innerRef.current = node;
      if (typeof forwardedRef === "function") {
        forwardedRef(node);
      } else if (forwardedRef) {
        forwardedRef.current = node;
      }
    };

    const toggleVisibility = () => {
      const el = innerRef.current;
      const start = el?.selectionStart ?? null;
      const end = el?.selectionEnd ?? null;

      setVisible((prev) => !prev);

      if (el && start !== null && end !== null) {
        requestAnimationFrame(() => {
          if (document.activeElement !== el) {
            el.focus({ preventScroll: true });
          }
          try {
            el.setSelectionRange(start, end);
          } catch {
            // Ignore selection errors on unsupported input states
          }
        });
      }
    };

    return (
      <div className={clsx("w-full space-y-1.5", wrapperClassName)}>
        {label && (
          <label
            htmlFor={inputId}
            className="sr-only"
          >
            {label}
          </label>
        )}

        <div className="relative flex items-center">
          <Lock
            size={17}
            aria-hidden="true"
            className={clsx(
              "pointer-events-none absolute left-3.5 transition-colors duration-200",
              error ? "text-accent-danger" : "text-text-muted"
            )}
          />

          <input
            ref={setRefs}
            id={inputId}
            type={visible ? "text" : "password"}
            placeholder={placeholder}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? errorId : undefined}
            className={clsx(
              "no-floating-input min-h-[46px] w-full rounded-xl border bg-surface-primary dark:bg-input-background pl-11 pr-20 text-sm text-text-primary placeholder:text-text-muted outline-none transition-[border-color,box-shadow,background-color] duration-200 ease-out",
              error
                ? "border-accent-danger focus:border-accent-danger focus:shadow-[0_0_0_3px_rgba(220,38,38,0.14)]"
                : isValid
                  ? "border-emerald-500/70 focus:border-[#EE4F27] focus:shadow-[0_0_0_3px_rgba(238,79,39,0.14)]"
                  : "border-border-default hover:border-text-muted/60 focus:border-[#EE4F27] focus:shadow-[0_0_0_3px_rgba(238,79,39,0.14)]",
              className
            )}
            {...props}
          />

          <div className="absolute right-1.5 flex items-center gap-0.5">
            {isValid && !error && (
              <CheckCircle2
                size={15}
                aria-hidden="true"
                className="text-emerald-600 dark:text-emerald-400 pointer-events-none"
              />
            )}
            <button
              type="button"
              onClick={toggleVisibility}
              aria-label={visible ? "Hide password" : "Show password"}
              aria-pressed={visible}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-text-secondary hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring transition-colors"
            >
              {visible ? <Eye size={18} aria-hidden="true" /> : <EyeOff size={18} aria-hidden="true" />}
            </button>
          </div>
        </div>

        {error && (
          <p
            id={errorId}
            role="alert"
            className="flex items-center gap-1.5 text-xs font-medium text-text-danger"
          >
            <AlertCircle size={13} aria-hidden="true" className="shrink-0" />
            <span>{error}</span>
          </p>
        )}
      </div>
    );
  }
);
