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
 * Institutional surface container with crisp 1px border, subtle elevation,
 * and an optional 3px top brand accent bar.
 */
export function Card({
  accentColor = "none",
  className,
  children,
  ...props
}: CardProps) {
  const classes = [
    "bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-hidden",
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
