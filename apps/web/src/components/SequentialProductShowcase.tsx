"use client";

import React, { useMemo, useState } from "react";
import type { Product } from "@gorkhacart/shared";
import { ChevronLeft, ChevronRight, Layers, TrendingUp } from "lucide-react";
import { ProductCard } from "./ProductCard";

interface SequentialProductShowcaseProps {
  title?: string;
  subtitle?: string;
  primaryProduct?: Product | null;
  options: Product[];
}

/**
 * Displays ranked alternative/option products sequentially one after another
 * with Previous / Next stepping and color-tinted cards matching the backdrop.
 */
export function SequentialProductShowcase({
  title = "More Options One After Another",
  subtitle = "Ranked automatically by verified delivery velocity and customer demand",
  primaryProduct,
  options,
}: SequentialProductShowcaseProps) {
  const [activeIndex, setActiveIndex] = useState(0);

  const orderedSequence = useMemo(() => {
    if (!options || options.length === 0) return [];
    const safeIdx = ((activeIndex % options.length) + options.length) % options.length;
    return [...options.slice(safeIdx), ...options.slice(0, safeIdx)];
  }, [options, activeIndex]);

  if (!options || options.length === 0) {
    return null;
  }

  const safeIdx = ((activeIndex % options.length) + options.length) % options.length;
  const currentOption = orderedSequence[0];

  const handlePrev = () => {
    setActiveIndex((prev) => (prev - 1 + options.length) % options.length);
  };

  const handleNext = () => {
    setActiveIndex((prev) => (prev + 1) % options.length);
  };

  return (
    <section
      aria-label={title}
      className="gk-frosted-section rounded-2xl p-4 sm:p-5 shadow-sm transition-all"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 pb-3 border-b border-border-default/70">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-sky-100/85 dark:bg-sky-950/75 text-sky-800 dark:text-sky-200 border border-sky-200 dark:border-sky-800">
              <Layers size={12} />
              Option {safeIdx + 1} of {options.length}
            </span>
            {primaryProduct && (
              <span className="text-xs text-text-secondary">
                Next after <strong className="text-text-primary">{primaryProduct.name}</strong>
              </span>
            )}
          </div>
          <h2 className="text-base sm:text-lg font-semibold text-text-primary flex items-center gap-2">
            <TrendingUp size={16} className="text-text-accent shrink-0" />
            <span>{title}</span>
          </h2>
          {subtitle && <p className="text-xs text-text-secondary">{subtitle}</p>}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {options.length > 1 && (
            <>
              <div className="hidden md:flex items-center gap-1 mr-1">
                {options.map((opt, idx) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setActiveIndex(idx)}
                    aria-label={`Show option ${idx + 1}: ${opt.name}`}
                    className={`h-7 min-w-[28px] px-2 rounded-lg text-xs font-semibold border transition-colors ${
                      idx === safeIdx
                        ? "bg-accent-primary text-white border-accent-primary shadow-xs"
                        : "bg-white/75 dark:bg-slate-800/75 text-text-secondary border-border-default hover:text-text-primary"
                    }`}
                  >
                    {idx + 1}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={handlePrev}
                aria-label="Previous option product"
                className="p-2 rounded-lg bg-white/80 dark:bg-slate-800/80 border border-border-default text-text-primary hover:border-accent-info transition-colors"
              >
                <ChevronLeft size={16} />
              </button>
              <button
                type="button"
                onClick={handleNext}
                aria-label="Next option product"
                className="p-2 rounded-lg bg-white/80 dark:bg-slate-800/80 border border-border-default text-text-primary hover:border-accent-info transition-colors inline-flex items-center gap-1 px-2.5 text-xs font-medium"
              >
                <span>Next Option</span>
                <ChevronRight size={15} />
              </button>
            </>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {orderedSequence.slice(0, 4).map((opt, offset) => {
          const sequencePosition = ((safeIdx + offset) % options.length) + 1;
          return (
            <div key={opt.id} className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between px-1">
                <span
                  className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${
                    opt.id === currentOption?.id
                      ? "bg-amber-100/85 dark:bg-amber-950/75 text-amber-800 dark:text-amber-200 border-amber-300 dark:border-amber-700"
                      : "bg-white/75 dark:bg-slate-800/75 text-text-secondary border-border-default"
                  }`}
                >
                  Option #{sequencePosition}
                </span>
                {(opt.deliveryMetrics?.deliveredUnits ?? 0) > 0 && (
                  <span className="text-[10px] font-medium text-text-success">
                    {opt.deliveryMetrics?.deliveredUnits} delivered
                  </span>
                )}
              </div>
              <ProductCard
                product={opt}
                accentIndex={sequencePosition}
                rankNumber={opt.deliveryMetrics?.rankPosition}
              />
            </div>
          );
        })}
      </div>
    </section>
  );
}
