import Image from "next/image";
import clsx from "clsx";

interface GorkhacartLogoProps {
  size?: "sm" | "md" | "lg";
  showTagline?: boolean;
  priority?: boolean;
  className?: string;
}

const SIZE_MAP = {
  sm: { width: 34, height: 34, text: "text-xl", tagline: "text-[10px]" },
  md: { width: 46, height: 46, text: "text-2xl", tagline: "text-[11px]" },
  lg: { width: 58, height: 58, text: "text-3xl", tagline: "text-xs" },
} as const;

/**
 * Brand lockup using the supplied Gorkhacart shopping-cart icon asset
 * cleanly at its native 1:1 aspect ratio with zero duplicate text or distortion.
 */
export function GorkhacartLogo({
  size = "md",
  showTagline = false,
  priority = true,
  className,
}: GorkhacartLogoProps) {
  const dims = SIZE_MAP[size];

  return (
    <span className={clsx("inline-flex items-center gap-2.5 select-none", className)}>
      <Image
        src="/icon.png"
        alt="Gorkhacart logo"
        width={dims.width}
        height={dims.height}
        priority={priority}
        unoptimized
        className="object-contain shrink-0"
        style={{ width: dims.width, height: dims.height }}
      />
      <span className="flex flex-col leading-none whitespace-nowrap">
        <span
          className={clsx(
            "font-extrabold tracking-tight text-text-primary whitespace-nowrap",
            dims.text
          )}
        >
          Gorkha<span className="text-accent-primary">cart</span>
        </span>
        {showTagline && (
          <span
            className={clsx(
              "mt-1 font-medium tracking-wide text-text-secondary",
              dims.tagline
            )}
          >
            Shop Smart. Shop Local.
          </span>
        )}
      </span>
    </span>
  );
}
