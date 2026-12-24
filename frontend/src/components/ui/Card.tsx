import type { HTMLAttributes, ReactNode } from "react";

export type CardAccentColor = "primary" | "blue" | "gold" | "none";

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  accentColor?: CardAccentColor;
  className?: string;
  children: ReactNode;
}

const ACCENT_BORDER_CLASSES: Record<CardAccentColor, string> = {
  none: "border-[#E2E8F0] hover:border-[#CBD5E1]",
  primary: "border-[#011F7B]/20 hover:border-[#011F7B]/35",
  blue: "border-[#154CB3]/25 hover:border-[#154CB3]/45",
  gold: "border-[#FFBA09]/55 hover:border-[#FFBA09]/80",
};

/**
 * Institutional surface container with crisp full-perimeter border definition,
 * soft offset depth, and clean hover/focus states.
 */
export function Card({
  accentColor = "none",
  className,
  children,
  ...props
}: CardProps) {
  const classes = [
    "bg-white border rounded-2xl shadow-[0_1px_3px_rgba(15,23,42,0.04),0_6px_20px_rgba(1,31,123,0.04)] overflow-hidden transition-[box-shadow,border-color] duration-200 hover:shadow-[0_4px_12px_rgba(15,23,42,0.06),0_10px_28px_rgba(1,31,123,0.06)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#154CB3]",
    ACCENT_BORDER_CLASSES[accentColor],
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={classes} {...props}>
      {children}
    </div>
  );
}

export default Card;
