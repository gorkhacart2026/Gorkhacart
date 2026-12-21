"use client";

import React, { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { MotionConfig, motion } from "framer-motion";
import {
  Heart,
  Home,
  MapPin,
  X,
  Zap,
} from "lucide-react";
import { GorkhacartLogo } from "@/components/branding/GorkhacartLogo";
import { ThemeSelector } from "@/components/theme/ThemeSelector";
import { LoginCard, type AuthView } from "./LoginCard";
import type { AuthMode } from "./AuthTabs";

interface AuthExperienceProps {
  initialMode?: AuthMode;
  initialError?: string;
  onSuccess?: () => void;
  onClose?: () => void;
}

const BENEFITS = [
  {
    icon: Home,
    label: "Everything You Need",
    sublabel: "In one place",
  },
  {
    icon: Zap,
    label: "Fast Delivery",
    sublabel: "Across Nepal",
  },
  {
    icon: Heart,
    label: "Local Business",
    sublabel: "Directly supported",
  },
] as const;

export function AuthExperience({
  initialMode = "login",
  initialError = "",
  onSuccess,
  onClose,
}: AuthExperienceProps) {
  const [view, setView] = useState<AuthView>(initialMode);

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative isolate flex min-h-svh w-full flex-col overflow-x-clip bg-surface-page transition-colors duration-300 ease-out">
        {/* Seamless Himalayan & Valley Backdrop harmonized directly into --surface-page */}
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 -z-20 overflow-hidden select-none"
        >
          <div className="gk-auth-backdrop-photo absolute inset-0">
            <Image
              src="/images/storefront-backdrop.jpg"
              alt=""
              fill
              priority
              unoptimized
              sizes="100vw"
              className="object-cover object-[56%_36%]"
            />
          </div>
          {/* Directional reading scrims in exact page background color (zero hard edges) */}
          <div className="gk-auth-scrim-horizontal absolute inset-0" />
          <div className="gk-auth-scrim-vertical absolute inset-0" />
          {/* Tonal harmony glaze aligning sky/horizon warmth with brand palette */}
          <div className="gk-auth-scrim-tone absolute inset-0" />
        </div>

        <div className="relative z-10 mx-auto flex min-h-svh w-full max-w-[1240px] flex-col px-5 sm:px-8 lg:px-12 py-5 sm:py-7">
          {/* Minimal Header: Logo + Theme Toggle (+ Close when opened in portal) */}
          <motion.header
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.34, ease: "easeOut" }}
            className="flex items-center justify-between gap-3"
          >
            {onClose ? (
              <button
                type="button"
                onClick={onClose}
                className="shrink-0 rounded-lg focus-visible:outline-2 focus-visible:outline-focus-ring focus-visible:outline-offset-4"
                aria-label="Gorkhacart — Return to storefront"
              >
                <GorkhacartLogo size="sm" priority />
              </button>
            ) : (
              <Link
                href="/"
                className="shrink-0 rounded-lg focus-visible:outline-2 focus-visible:outline-focus-ring focus-visible:outline-offset-4"
              >
                <GorkhacartLogo size="sm" priority />
              </Link>
            )}

            <div className="flex items-center gap-2.5">
              <ThemeSelector />

              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close login page"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border-default/80 bg-surface-primary/70 dark:bg-surface-secondary/70 text-text-secondary hover:text-text-primary hover:bg-surface-primary dark:hover:bg-surface-secondary backdrop-blur-md transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  <X size={16} strokeWidth={1.8} aria-hidden="true" />
                </button>
              )}
            </div>
          </motion.header>

          {/* Balanced Two-Column Auth Layout */}
          <div className="grid flex-1 grid-cols-1 lg:grid-cols-12 items-center gap-10 lg:gap-12 py-8 lg:py-6">
            {/* Form Column (Prominent First on Mobile, Right on Desktop) */}
            <div className="order-1 lg:order-2 lg:col-span-5 flex flex-col items-center lg:items-end w-full">
              <LoginCard
                view={view}
                onViewChange={setView}
                initialError={initialError}
                onSuccess={onSuccess}
                className="w-full max-w-[416px]"
              />
            </div>

            {/* Editorial Brand Column (Left on Desktop, Below Card on Mobile) */}
            <div className="order-2 lg:order-1 lg:col-span-7 flex flex-col justify-center space-y-7 sm:space-y-8">
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, delay: 0.05, ease: "easeOut" }}
                className="space-y-2.5 text-center lg:text-left"
              >
                <h1 className="text-[2.25rem] sm:text-5xl xl:text-[54px] font-extrabold tracking-[-0.03em] text-[#0F1E3D] dark:text-text-primary leading-[1.08]">
                  Welcome{" "}
                  <span className="text-[#EE4F27] dark:text-[#fb923c]">Back!</span>
                </h1>
                <p className="text-base sm:text-xl font-medium tracking-[-0.01em] text-text-secondary">
                  Shop Smart. Live Better.
                </p>
              </motion.div>

              {/* Restrained Frosted Customer Story */}
              <motion.figure
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, delay: 0.12, ease: "easeOut" }}
                className="mx-auto lg:mx-0 max-w-[448px] rounded-2xl border border-slate-200/75 dark:border-white/10 bg-white/70 dark:bg-surface-primary/72 p-4 sm:p-5 shadow-[0_10px_30px_-18px_rgba(15,23,42,0.18)] backdrop-blur-md transition-[background-color,border-color,box-shadow] duration-300 ease-out"
              >
                <div className="flex items-start gap-4">
                  <div className="relative h-14 w-14 sm:h-16 sm:w-16 shrink-0 overflow-hidden rounded-full ring-2 ring-white/90 dark:ring-white/15 bg-surface-info-soft">
                    <Image
                      src="/images/customer-story.jpg"
                      alt="Happy Gorkhacart customer in Kathmandu"
                      width={64}
                      height={64}
                      loading="lazy"
                      unoptimized
                      className="h-full w-full object-cover object-top"
                    />
                  </div>
                  <div className="space-y-1.5 text-left">
                    <blockquote className="text-[13px] sm:text-sm leading-relaxed text-text-primary">
                      &ldquo;With Gorkhacart, I can easily order everything I need — from home essentials to gifts for my family, without leaving my home!&rdquo;
                    </blockquote>
                    <figcaption className="flex items-center gap-1.5 text-xs font-medium text-text-muted">
                      <MapPin size={12} strokeWidth={1.9} aria-hidden="true" className="text-[#EE4F27] dark:text-[#fb923c] shrink-0" />
                      <span>A Happy Customer, Kathmandu</span>
                    </figcaption>
                  </div>
                </div>
              </motion.figure>

              {/* Minimal Translucent Benefits Strip */}
              <motion.ul
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, delay: 0.18, ease: "easeOut" }}
                aria-label="Gorkhacart shopping benefits"
                className="mx-auto lg:mx-0 grid w-full max-w-[596px] grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200/70 dark:divide-white/10 rounded-2xl border border-slate-200/75 dark:border-white/10 bg-white/64 dark:bg-surface-primary/65 shadow-[0_8px_24px_-16px_rgba(15,23,42,0.14)] backdrop-blur-md transition-[background-color,border-color] duration-300 ease-out"
              >
                {BENEFITS.map(({ icon: Icon, label, sublabel }) => (
                  <li
                    key={label}
                    className="flex items-center justify-center sm:justify-start gap-2.5 px-4 py-3.5"
                  >
                    <Icon
                      size={18}
                      strokeWidth={1.75}
                      aria-hidden="true"
                      className="shrink-0 text-[#EE4F27] dark:text-[#fb923c]"
                    />
                    <span className="leading-tight whitespace-nowrap">
                      <span className="block text-xs font-semibold text-text-primary">
                        {label}
                      </span>
                      <span className="block text-[11px] text-text-muted mt-0.5">
                        {sublabel}
                      </span>
                    </span>
                  </li>
                ))}
              </motion.ul>
            </div>
          </div>
        </div>
      </div>
    </MotionConfig>
  );
}
