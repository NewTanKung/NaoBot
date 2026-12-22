import React, { useCallback, useRef } from "react";

type GlassSurfaceProps = {
  variant?: "chrome" | "card" | "pill";
  specular?: boolean;
  className?: string;
  children: React.ReactNode;
  as?: "div" | "section" | "article" | "aside" | "header";
  "aria-label"?: string;
};

export function GlassSurface({
  variant = "card",
  specular = true,
  className = "",
  children,
  as = "div",
  "aria-label": ariaLabel,
}: GlassSurfaceProps) {
  const ref = useRef<HTMLElement | null>(null);
  const rafRef = useRef<number | null>(null);

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (!specular || event.pointerType !== "mouse" || !ref.current) return;
      const rect = ref.current.getBoundingClientRect();
      const x = Math.round(event.clientX - rect.left);
      const y = Math.round(event.clientY - rect.top);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(() => {
        if (!ref.current) return;
        ref.current.style.setProperty("--mx", `${x}px`);
        ref.current.style.setProperty("--my", `${y}px`);
        rafRef.current = null;
      });
    },
    [specular],
  );

  const Tag = as;
  const variantClass =
    variant === "chrome"
      ? "lg-chrome"
      : variant === "pill"
        ? "lg-pill"
        : "lg-card";

  return (
    <Tag
      ref={ref as React.RefObject<never>}
      aria-label={ariaLabel}
      className={`${variantClass} ${specular ? "lg-specular" : ""} ${className}`.trim()}
      onPointerMove={specular ? handlePointerMove : undefined}
    >
      {children}
    </Tag>
  );
}
