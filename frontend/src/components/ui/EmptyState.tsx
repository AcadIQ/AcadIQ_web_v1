import { isValidElement, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

export interface EmptyStateProps {
  title: string;
  description?: string;
  subtitle?: string;
  icon?: LucideIcon | ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  actionDisabled?: boolean;
  className?: string;
}

function renderEmptyIcon(icon: LucideIcon | ReactNode): ReactNode {
  if (!icon) {
    return null;
  }
  if (isValidElement(icon)) {
    return icon;
  }
  if (
    typeof icon === "function" ||
    (typeof icon === "object" && icon !== null && "$$typeof" in icon)
  ) {
    const IconComponent = icon as LucideIcon;
    return <IconComponent className="h-5 w-5" aria-hidden="true" />;
  }
  return icon;
}

/**
 * Clean, high-contrast empty state panel with optional lucide-react icon,
 * heading, descriptive subtitle, and primary recovery action.
 */
export function EmptyState({
  title,
  description,
  subtitle,
  icon,
  actionLabel,
  onAction,
  actionDisabled = false,
  className,
}: EmptyStateProps) {
  const bodyCopy = description ?? subtitle;
  const renderedIcon = renderEmptyIcon(icon);

  const classes = [
    "rounded-2xl border border-[#E2E8F0] bg-white px-6 py-10 text-center shadow-[0_1px_3px_rgba(15,23,42,0.04)]",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={classes}>
      {renderedIcon && (
        <div
          className="mx-auto mb-3.5 inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] text-[#011F7B]"
          aria-hidden="true"
        >
          {renderedIcon}
        </div>
      )}

      <h3 className="text-base font-semibold tracking-tight text-[#0F172A]">
        {title}
      </h3>

      {bodyCopy && (
        <p className="mx-auto mt-1.5 max-w-[52ch] text-sm leading-relaxed text-[#64748B]">
          {bodyCopy}
        </p>
      )}

      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          disabled={actionDisabled}
          className="mt-5 inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#011F7B] px-4 py-2 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#154CB3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#154CB3] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export default EmptyState;
