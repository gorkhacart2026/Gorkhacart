"use client";

import React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { UserPlus } from "lucide-react";
import { MagicCard } from "@/components/ui/MagicCard";
import { GorkhacartLogo } from "@/components/branding/GorkhacartLogo";
import { AuthTabs, type AuthMode } from "./AuthTabs";
import { LoginForm } from "./LoginForm";
import { RegisterForm } from "./RegisterForm";
import { ForgotPassword } from "./ForgotPassword";

export type AuthView = AuthMode | "forgot";

interface LoginCardProps {
  view: AuthView;
  onViewChange: (next: AuthView) => void;
  initialError?: string;
  onSuccess?: () => void;
  className?: string;
}

export function LoginCard({
  view,
  onViewChange,
  initialError = "",
  onSuccess,
  className,
}: LoginCardProps) {
  const activeTab: AuthMode = view === "signup" ? "signup" : "login";

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.42, delay: 0.08, ease: "easeOut" }}
      className={className ?? "w-full max-w-[440px] mx-auto lg:ml-auto lg:mr-0"}
    >
      <MagicCard
        mode="orb"
        gradientFrom="#EE4F27"
        gradientTo="#6B21EF"
        contentClassName="p-6 sm:p-7"
      >
        {/* Brand Header Inside Card */}
        <div className="mb-5 flex justify-center">
          <GorkhacartLogo size="sm" showTagline priority />
        </div>

        {/* Mode Switcher Tabs (hidden during inline password recovery) */}
        {view !== "forgot" && (
          <div className="mb-5">
            <AuthTabs
              activeMode={activeTab}
              onChange={(mode) => onViewChange(mode)}
            />
          </div>
        )}

        {/* Smooth 220ms Mode Transition preserving steady card footprint */}
        <div className="min-h-[280px]">
          <AnimatePresence mode="wait" initial={false}>
            {view === "login" && (
              <motion.div
                key="view-login"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.2, ease: "easeOut" }}
                className="space-y-4"
              >
                <LoginForm
                  initialError={initialError}
                  onForgotPassword={() => onViewChange("forgot")}
                  onSuccess={onSuccess}
                />

                {/* Secondary divider + outlined Create New Account action */}
                <div className="space-y-3 pt-1">
                  <div className="flex items-center gap-3 text-xs text-text-muted">
                    <span className="h-px flex-1 bg-border-default/80" />
                    <span>or</span>
                    <span className="h-px flex-1 bg-border-default/80" />
                  </div>

                  <button
                    type="button"
                    onClick={() => onViewChange("signup")}
                    className="min-h-[44px] w-full rounded-xl border border-border-default bg-surface-primary dark:bg-surface-secondary/70 px-4 py-2.5 text-sm font-semibold text-text-primary flex items-center justify-center gap-2 hover:border-border-default hover:bg-surface-secondary dark:hover:bg-surface-secondary active:scale-[0.99] transition-[border-color,color,transform,background-color] duration-150 focus-visible:outline-2 focus-visible:outline-focus-ring"
                  >
                    <UserPlus size={16} strokeWidth={1.85} aria-hidden="true" />
                    <span>Create New Account</span>
                  </button>
                </div>
              </motion.div>
            )}

            {view === "signup" && (
              <motion.div
                key="view-signup"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.22, ease: "easeOut" }}
              >
                <RegisterForm onSuccess={onSuccess} />
              </motion.div>
            )}

            {view === "forgot" && (
              <motion.div
                key="view-forgot"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.22, ease: "easeOut" }}
              >
                <ForgotPassword onBackToLogin={() => onViewChange("login")} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </MagicCard>
    </motion.div>
  );
}
