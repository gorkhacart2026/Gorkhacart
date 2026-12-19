"use client";

import { useMemo } from "react";
import { Product } from "@gorkhacart/shared";
import { useCartStore } from "@/store/cart-store";
import { RotateCcw, ShieldCheck, ShoppingCart, TrendingUp } from "lucide-react";
import { ProductImage as Image } from "@/components/ProductImage";
import Link from "next/link";
import { resolveProductPolicies } from "@/lib/product-system/policies";

interface ProductCardProps {
  product: Product;
  accentIndex?: number;
  rankNumber?: number;
}

function getDeterministicTintIndex(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return hash % 6;
}

export function ProductCard({ product, accentIndex, rankNumber }: ProductCardProps) {
  const addItem = useCartStore((state) => state.addItem);

  const tintClass = useMemo(() => {
    const idx =
      typeof accentIndex === "number"
        ? ((accentIndex % 6) + 6) % 6
        : getDeterministicTintIndex(product.id || product.sku || product.name);
    return `gk-pastel-card-${idx}`;
  }, [accentIndex, product.id, product.sku, product.name]);

  const policies = useMemo(() => resolveProductPolicies(product), [product]);
  const effectiveRank = rankNumber ?? product.deliveryMetrics?.rankPosition;
  const deliveredUnits = product.deliveryMetrics?.deliveredUnits ?? 0;

  const imageUrl = useMemo(() => {
    if (Array.isArray(product.productImages) && product.productImages.length > 0) {
      const sorted = [...product.productImages].sort((a, b) => {
        if (a.isPrimary && !b.isPrimary) return -1;
        if (!a.isPrimary && b.isPrimary) return 1;
        return (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
      });
      if (sorted[0]?.url) return sorted[0].url;
    }
    if (Array.isArray(product.images) && product.images.length > 0 && product.images[0]) {
      return product.images[0];
    }
    return "/product-placeholder.svg";
  }, [product.productImages, product.images]);

  return (
    <div
      className={`product-card-exclusive ${tintClass} min-w-0 flex flex-col group relative overflow-hidden shadow-xs`}
    >
      {/* Crisp High-Res Product Image Box fitting exact 1:1 Card Size */}
      <Link
        href={`/catalog/${product.slug || product.id}`}
        className="product-image-container block relative w-full aspect-square overflow-hidden bg-white/55 dark:bg-slate-900/50 border-b border-border-subtle"
      >
        <Image
          src={imageUrl}
          alt={product.productImages?.[0]?.altText || product.name}
          fill
          quality={95}
          sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 420px"
          className="product-image-zoom object-cover w-full h-full"
        />

        {/* Category Badge */}
        <div className="absolute top-2.5 left-2.5 flex flex-col gap-1 items-start z-10">
          {product.category && (
            <span className="px-2 py-0.5 text-[10px] font-semibold bg-white/85 dark:bg-slate-900/85 backdrop-blur-xs text-text-info border border-border-default rounded-md shadow-2xs">
              {product.category}
            </span>
          )}
        </div>

        {/* Delivery Rate / Popularity Rank Pill */}
        {(deliveredUnits > 0 || (effectiveRank && effectiveRank <= 3)) && (
          <div className="absolute top-2.5 right-2.5 z-10">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold bg-emerald-50/90 dark:bg-emerald-950/85 backdrop-blur-xs text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded-md shadow-2xs">
              <TrendingUp size={10} />
              {deliveredUnits > 0
                ? `${deliveredUnits} Delivered`
                : `Top Pick #${effectiveRank}`}
            </span>
          </div>
        )}

        {product.totalStock < 10 && product.totalStock > 0 && (
          <div className="absolute bottom-2.5 left-2.5 right-2.5 bg-surface-warning-soft/90 backdrop-blur-xs text-text-warning border border-border-default text-[10px] font-medium py-1 px-2 rounded-md text-center shadow-2xs">
            Only {product.totalStock} left in stock
          </div>
        )}
      </Link>

      {/* Product Details */}
      <div className="p-3.5 sm:p-4 flex flex-col flex-1 bg-transparent">
        <div className="flex items-center justify-between text-[11px] text-text-muted mb-1">
          <span className="font-medium text-text-secondary truncate max-w-[160px]">
            {product.brand || "Gorkhacart"}
          </span>
        </div>

        <Link href={`/catalog/${product.slug || product.id}`}>
          <h3 className="text-xs md:text-sm font-semibold text-text-primary hover:text-text-info transition-colors duration-150 line-clamp-2 min-h-[2.5em] leading-snug mb-2">
            {product.name}
          </h3>
        </Link>

        {/* Distinct Per-Product Return & Warranty Pills */}
        <div className="flex flex-wrap gap-1.5 mb-2.5">
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-white/75 dark:bg-slate-800/75 text-text-secondary border border-border-default"
            title={policies.returnPolicy.summary}
          >
            <RotateCcw size={10} className="text-text-info shrink-0" />
            <span className="truncate max-w-[115px]">{policies.returnPolicy.badgeText}</span>
          </span>
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-white/75 dark:bg-slate-800/75 text-text-secondary border border-border-default"
            title={policies.warrantyPolicy.coverage}
          >
            <ShieldCheck size={10} className="text-text-success shrink-0" />
            <span className="truncate max-w-[115px]">{policies.warrantyPolicy.badgeText}</span>
          </span>
        </div>

        {/* Price Lockup */}
        <div className="space-y-0.5 mb-3 mt-auto">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-base md:text-lg font-semibold text-text-accent">
              Rs. {Math.round(product.basePrice).toLocaleString()}
            </span>
            {product.compareAtPrice && product.compareAtPrice > product.basePrice && (
              <span className="text-xs text-text-muted line-through">
                Rs. {Math.round(product.compareAtPrice).toLocaleString()}
              </span>
            )}
          </div>
        </div>

        {/* Add to Cart CTA */}
        <button
          onClick={() => addItem(product)}
          disabled={!product.isActive || product.totalStock === 0}
          className="btn-primary-orange w-full py-2.5 px-3 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 shadow-2xs disabled:bg-surface-secondary disabled:text-text-muted disabled:cursor-not-allowed"
          aria-label={`Add ${product.name} to Cart`}
        >
          <ShoppingCart size={14} />
          <span>{product.totalStock === 0 ? "Out of Stock" : "Add to Cart"}</span>
        </button>
      </div>
    </div>
  );
}
