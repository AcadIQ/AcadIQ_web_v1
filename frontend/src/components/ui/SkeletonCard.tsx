import { Card } from "./Card";

export type SkeletonCardVariant = "kpi" | "panel" | "table";

export interface SkeletonCardProps {
  variant?: SkeletonCardVariant;
  rows?: number;
  label?: string;
  className?: string;
}

const DEFAULT_LABELS: Record<SkeletonCardVariant, string> = {
  kpi: "Loading metric",
  panel: "Loading panel",
  table: "Loading table",
};

/**
 * Accessible neutral loading skeleton supporting kpi, panel, and table layouts
 * with subtle pulse animation aligned to #E2E8F0 and #F8FAFC surface tokens.
 */
export function SkeletonCard({
  variant = "panel",
  rows = 5,
  label,
  className,
}: SkeletonCardProps) {
  const statusLabel = label ?? DEFAULT_LABELS[variant];
  const rowCount = Math.max(1, rows);

  return (
    <Card
      role="status"
      aria-busy="true"
      aria-label={statusLabel}
      className={className}
    >
      <span className="sr-only">{statusLabel}</span>

      {variant === "kpi" && (
        <div
          className="flex h-full flex-col gap-3 p-5 sm:p-6 animate-pulse"
          aria-hidden="true"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="h-3.5 w-28 rounded bg-[#E2E8F0]" />
            <div className="h-8 w-8 shrink-0 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]" />
          </div>
          <div className="h-8 w-24 rounded-md bg-[#E2E8F0]" />
          <div className="mt-auto border-t border-[#E2E8F0] pt-3">
            <div className="h-3.5 w-36 rounded bg-[#F8FAFC]" />
          </div>
        </div>
      )}

      {variant === "panel" && (
        <div
          className="space-y-4 p-5 sm:p-6 animate-pulse"
          aria-hidden="true"
        >
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-2">
              <div className="h-4 w-44 rounded bg-[#E2E8F0]" />
              <div className="h-3 w-64 max-w-full rounded bg-[#F8FAFC]" />
            </div>
            <div className="h-7 w-24 shrink-0 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]" />
          </div>
          <div className="space-y-2.5 pt-2">
            <div className="h-3.5 w-full rounded bg-[#E2E8F0]/80" />
            <div className="h-3.5 w-5/6 rounded bg-[#F8FAFC]" />
            <div className="h-3.5 w-4/6 rounded bg-[#E2E8F0]/80" />
            <div className="h-3.5 w-2/3 rounded bg-[#F8FAFC]" />
          </div>
        </div>
      )}

      {variant === "table" && (
        <div
          className="space-y-3 p-5 sm:p-6 animate-pulse"
          aria-hidden="true"
        >
          <div className="flex items-center justify-between gap-4 pb-1">
            <div className="h-4 w-40 rounded bg-[#E2E8F0]" />
            <div className="h-7 w-28 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]" />
          </div>

          <div className="grid grid-cols-4 gap-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5">
            <div className="h-3 w-16 rounded bg-[#E2E8F0]" />
            <div className="h-3 w-24 rounded bg-[#E2E8F0]" />
            <div className="h-3 w-20 rounded bg-[#E2E8F0]" />
            <div className="ml-auto h-3 w-14 rounded bg-[#E2E8F0]" />
          </div>

          <div className="divide-y divide-[#E2E8F0]/70">
            {Array.from({ length: rowCount }, (_, idx) => (
              <div
                key={idx}
                className="grid grid-cols-4 items-center gap-3 px-3 py-3"
              >
                <div className="h-3.5 w-20 rounded bg-[#E2E8F0]/85" />
                <div className="h-3.5 w-32 max-w-full rounded bg-[#F8FAFC]" />
                <div className="h-3.5 w-16 rounded bg-[#E2E8F0]/85" />
                <div className="ml-auto h-5 w-16 rounded-full bg-[#F8FAFC] border border-[#E2E8F0]" />
              </div>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

export default SkeletonCard;
