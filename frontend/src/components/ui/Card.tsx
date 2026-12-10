import type { HTMLAttributes, ReactNode } from "react";

export type CardAccentColor = "primary" | "blue" | "gold" | "none";

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  accentColor?: CardAccentColor;
  className?: string;
  children: ReactNode;
}

const ACCENT_BAR_CLASSES: Record<Exclude<CardAccentColor, "none">, string> = {
  primary: "bg-[#011F7B]",
  blue: "bg-[#154CB3]",
  gold: "bg-[#FFBA09]",
};

/**
 * Institutional glassmorphic surface container with crisp edge definition,
 * frosted translucency, and an optional 3px top brand accent bar.
 */
export function Card({
  accentColor = "none",
  className,
  children,
  ...props
}: CardProps) {
  const classes = [
    "bg-white/75 backdrop-blur-md border border-white/80 ring-1 ring-[#E2E8F0]/75 rounded-2xl shadow-[0_8px_28px_rgba(1,31,123,0.06)] overflow-hidden transition-shadow duration-200",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={classes} {...props}>
      {accentColor !== "none" && (
        <div
          className={`h-[3px] w-full ${ACCENT_BAR_CLASSES[accentColor]}`}
          aria-hidden="true"
        />
      )}
      {children}
    </div>
  );
}

export default Card;
