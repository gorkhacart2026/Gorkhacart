"use client";

import React, { useEffect, useRef } from "react";
import clsx from "clsx";

interface MagicCardProps {
  children: React.ReactNode;
  className?: string;
  contentClassName?: string;
  mode?: "orb";
  gradientFrom?: string;
  gradientTo?: string;
}

/**
 * Zero-re-render MagicCard orb glow component driven purely by CSS custom properties.
 * Keeps orange (#EE4F27) and purple (#6B21EF) glow strictly behind the opaque card surface.
 */
export function MagicCard({
  children,
  className,
  contentClassName,
  mode = "orb",
  gradientFrom = "#EE4F27",
  gradientTo = "#6B21EF",
}: MagicCardProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<number | null>(null);

  useEffect(() => {
    const node = wrapperRef.current;
    if (!node) return;

    const handleVisibility = () => {
      node.dataset.paused = document.hidden ? "true" : "false";
    };

    handleVisibility();
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
      }
    };
  }, []);

  const updateOrbPosition = (clientX: number, clientY: number) => {
    const node = wrapperRef.current;
    if (!node) return;
    if (frameRef.current !== null) return;

    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      const rect = node.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const xPct = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
      const yPct = Math.max(0, Math.min(100, ((clientY - rect.top) / rect.height) * 100));
      node.style.setProperty("--gk-orb-x", `${xPct.toFixed(1)}%`);
      node.style.setProperty("--gk-orb-y", `${yPct.toFixed(1)}%`);
      node.style.setProperty("--gk-orb-active", "1");
    });
  };

  const resetOrbPosition = () => {
    const node = wrapperRef.current;
    if (!node) return;
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    node.style.setProperty("--gk-orb-x", "22%");
    node.style.setProperty("--gk-orb-y", "18%");
    node.style.setProperty("--gk-orb-active", "0");
  };

  return (
    <div
      ref={wrapperRef}
      data-mode={mode}
      onPointerMove={(e) => {
        if (e.pointerType === "mouse") {
          updateOrbPosition(e.clientX, e.clientY);
        }
      }}
      onPointerLeave={resetOrbPosition}
      style={
        {
          "--gk-orb-from": gradientFrom,
          "--gk-orb-to": gradientTo,
          "--gk-orb-x": "22%",
          "--gk-orb-y": "18%",
          "--gk-orb-active": "0",
        } as React.CSSProperties
      }
      className={clsx("gk-magic-card group relative isolate rounded-2xl p-[1px]", className)}
    >
      {/* Subtle border-hugging luminous edge + restrained ambient orb glow behind opaque card */}
      <div aria-hidden="true" className="gk-magic-card-glow pointer-events-none" />
      <div aria-hidden="true" className="gk-magic-card-glow-secondary pointer-events-none" />

      {/* Crisp sufficiently opaque card surface preserving WCAG contrast */}
      <div
        className={clsx(
          "relative z-10 rounded-[calc(1rem-1px)] bg-surface-primary/95 dark:bg-surface-primary/96 border border-slate-200/80 dark:border-white/10 shadow-[0_18px_48px_-24px_rgba(15,23,42,0.22)] dark:shadow-[0_22px_54px_-24px_rgba(2,6,23,0.72)] backdrop-blur-md transition-[background-color,border-color,box-shadow] duration-300 ease-out",
          contentClassName
        )}
      >
        {children}
      </div>
    </div>
  );
}
