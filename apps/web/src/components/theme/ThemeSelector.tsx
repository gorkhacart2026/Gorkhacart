"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useTheme, type ThemeMode } from "./ThemeProvider";

const OPTIONS: ReadonlyArray<{ mode: ThemeMode; label: string }> = [
  { mode: "light", label: "Light" },
  { mode: "dark", label: "Dark" },
];

function SunGlyph() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="gk-theme-glyph gk-theme-sun"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="4.6" fill="currentColor" />
      <g stroke="currentColor" strokeWidth="2.1" strokeLinecap="round">
        <line x1="12" y1="2.4" x2="12" y2="4.6" />
        <line x1="12" y1="19.4" x2="12" y2="21.6" />
        <line x1="2.4" y1="12" x2="4.6" y2="12" />
        <line x1="19.4" y1="12" x2="21.6" y2="12" />
        <line x1="5.2" y1="5.2" x2="6.8" y2="6.8" />
        <line x1="17.2" y1="17.2" x2="18.8" y2="18.8" />
        <line x1="5.2" y1="18.8" x2="6.8" y2="17.2" />
        <line x1="17.2" y1="6.8" x2="18.8" y2="5.2" />
      </g>
    </svg>
  );
}

function MoonGlyph() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="gk-theme-glyph gk-theme-moon"
      aria-hidden="true"
    >
      <path
        fill="currentColor"
        d="M20.35 14.32A8.5 8.5 0 0 1 9.68 3.65a.55.55 0 0 0-.7-.7A9.5 9.5 0 1 0 21.05 15.02a.55.55 0 0 0-.7-.7Z"
      />
    </svg>
  );
}

export function ThemeSelector({ compact = false }: { compact?: boolean }) {
  const { mode, setMode } = useTheme();
  const [announcement, setAnnouncement] = useState("");
  const [isMoving, setIsMoving] = useState(false);
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const moveTimerRef = useRef<number | null>(null);
  const prevModeRef = useRef<ThemeMode>(mode);

  useEffect(() => {
    if (prevModeRef.current === mode) return;
    prevModeRef.current = mode;
    setIsMoving(true);
    if (moveTimerRef.current !== null) {
      window.clearTimeout(moveTimerRef.current);
    }
    moveTimerRef.current = window.setTimeout(() => {
      setIsMoving(false);
      moveTimerRef.current = null;
    }, 460);
  }, [mode]);

  useEffect(() => {
    return () => {
      if (moveTimerRef.current !== null) {
        window.clearTimeout(moveTimerRef.current);
      }
    };
  }, []);

  const selectMode = (option: ThemeMode, label: string) => {
    setMode(option);
    setAnnouncement(`Theme switched to ${label} mode`);
  };

  const handleKeyDown = (index: number, event: KeyboardEvent<HTMLButtonElement>) => {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (index + 1) % OPTIONS.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (index - 1 + OPTIONS.length) % OPTIONS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = OPTIONS.length - 1;
    }

    if (nextIndex === null) return;
    event.preventDefault();
    const targetOption = OPTIONS[nextIndex];
    buttonRefs.current[nextIndex]?.focus();
    selectMode(targetOption.mode, targetOption.label);
  };

  const activeIndex = mode === "dark" ? 1 : 0;
  const isDark = mode === "dark";

  return (
    <div
      role="group"
      aria-label="Theme preference"
      data-mode={mode}
      data-compact={compact ? "true" : "false"}
      data-moving={isMoving ? "true" : "false"}
      className="gk-theme-toggle relative inline-grid grid-cols-2 items-center mx-1.5 my-1 select-none shrink-0"
    >
      {/* Track recessed glass capsule behind buttons and refractive lens */}
      <span aria-hidden="true" className="gk-theme-track" />

      {/* Subtle inner label visible on the open side of the pill */}
      {!compact && (
        <span aria-hidden="true" className="gk-theme-labels">
          <span
            className={`gk-theme-label gk-theme-label-dark ${
              isDark ? "opacity-100" : "opacity-0"
            }`}
          >
            Dark
          </span>
          <span
            className={`gk-theme-label gk-theme-label-light ${
              !isDark ? "opacity-100" : "opacity-0"
            }`}
          >
            Light
          </span>
        </span>
      )}

      {/* Oversized sliding liquid-glass lens thumb */}
      <span
        aria-hidden="true"
        data-testid="theme-selector-slider"
        className="gk-theme-lens-slot"
        style={{ transform: `translateX(${activeIndex * 100}%)` }}
      >
        <span className="gk-theme-lens-body">
          <span className="gk-theme-meniscus" />
          <span className="gk-theme-lens-glint" />
          <span className="gk-theme-icon-stage">
            <SunGlyph />
            <MoonGlyph />
          </span>
        </span>
      </span>

      {/* Accessible hit targets preserving Light/Dark ARIA buttons and keyboard nav */}
      {OPTIONS.map(({ mode: option, label }, index) => {
        const isActive = mode === option;
        return (
          <button
            key={option}
            ref={(el) => {
              buttonRefs.current[index] = el;
            }}
            type="button"
            onClick={() => selectMode(option, label)}
            onKeyDown={(event) => handleKeyDown(index, event)}
            aria-pressed={isActive}
            aria-label={`${label} theme`}
            title={`${label} mode`}
            className="gk-theme-hit relative z-20 h-full w-full rounded-full focus-visible:outline-2 focus-visible:outline-focus-ring focus-visible:outline-offset-2 cursor-pointer"
          >
            <span className="sr-only">{label}</span>
          </button>
        );
      })}

      <span className="sr-only" aria-live="polite">
        {announcement}
      </span>
    </div>
  );
}
