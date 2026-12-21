"use client";

import React from "react";
import { motion } from "framer-motion";
import clsx from "clsx";

export type AuthMode = "login" | "signup";

interface AuthTabsProps {
  activeMode: AuthMode;
  onChange: (mode: AuthMode) => void;
}

const TABS: Array<{ id: AuthMode; label: string }> = [
  { id: "login", label: "Login" },
  { id: "signup", label: "Create New Account" },
];

/**
 * Accessible two-mode tab switcher with Framer Motion layoutId active underline.
 */
export function AuthTabs({ activeMode, onChange }: AuthTabsProps) {
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowRight" || e.key === "End") {
      e.preventDefault();
      onChange("signup");
    } else if (e.key === "ArrowLeft" || e.key === "Home") {
      e.preventDefault();
      onChange("login");
    }
  };

  return (
    <div
      role="tablist"
      aria-label="Account access mode"
      onKeyDown={handleKeyDown}
      className="relative grid grid-cols-2 border-b border-border-default"
    >
      {TABS.map((tab) => {
        const isActive = activeMode === tab.id;
        return (
          <button
            key={tab.id}
            id={`auth-tab-${tab.id}`}
            role="tab"
            type="button"
            aria-selected={isActive}
            aria-controls={`auth-panel-${tab.id}`}
            tabIndex={isActive ? 0 : -1}
            onClick={() => onChange(tab.id)}
            className={clsx(
              "relative min-h-[44px] pb-3 pt-2 px-1 text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-focus-ring rounded-t-lg",
              isActive
                ? "text-text-primary"
                : "text-text-muted hover:text-text-secondary"
            )}
          >
            <span>{tab.label}</span>
            {isActive && (
              <motion.span
                layoutId="gk-auth-active-tab-line"
                transition={{ duration: 0.24, ease: "easeOut" }}
                className="absolute bottom-[-1px] left-2 right-2 h-[2.5px] rounded-full bg-accent-primary"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
