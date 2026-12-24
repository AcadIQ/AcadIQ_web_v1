import { AlertCircle, RefreshCw } from "lucide-react";

export interface ErrorBannerProps {
  message: string;
  title?: string;
  referenceCode?: string;
  onRetry?: () => void;
  retryLabel?: string;
  retrying?: boolean;
  className?: string;
}

/**
 * Inline accessible error banner (role="alert") with high-contrast red/rose
 * styling and an explicit recovery Retry control.
 */
export function ErrorBanner({
  message,
  title,
  referenceCode,
  onRetry,
  retryLabel = "Retry",
  retrying = false,
  className,
}: ErrorBannerProps) {
  const classes = [
    "flex flex-col gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3.5 text-red-900 sm:flex-row sm:items-center sm:justify-between",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div role="alert" className={classes}>
      <div className="flex items-start gap-2.5">
        <AlertCircle
          className="mt-0.5 h-4 w-4 shrink-0 text-red-700"
          aria-hidden="true"
        />
        <div className="min-w-0 space-y-0.5">
          {title && (
            <p className="text-sm font-semibold text-red-900">{title}</p>
          )}
          <p className="text-sm text-red-800">{message}</p>
          {referenceCode && (
            <p className="font-mono text-[11px] text-red-800">
              Reference: {referenceCode}
            </p>
          )}
        </div>
      </div>

      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          disabled={retrying}
          className="inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 self-start rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-800 transition-colors duration-150 hover:bg-red-100/70 hover:text-red-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 disabled:cursor-not-allowed disabled:opacity-50 sm:self-center"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 shrink-0 ${retrying ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          <span>{retrying ? "Retrying..." : retryLabel}</span>
        </button>
      )}
    </div>
  );
}

export default ErrorBanner;
