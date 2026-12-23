import type { ReactNode } from "react";
import { AlertCircle, CheckCircle2, Info, ShieldAlert } from "lucide-react";

export type AlertTone = "error" | "warning" | "success" | "info";

export interface AlertMessageProps {
  tone?: AlertTone;
  title?: string;
  message: string;
  referenceCode?: string;
  action?: ReactNode;
  className?: string;
}

const TONE_CONFIG: Record<
  AlertTone,
  {
    wrapper: string;
    Icon: typeof Info;
    iconClass: string;
    role: "alert" | "status";
  }
> = {
  error: {
    wrapper: "border-red-200 bg-red-50/90 text-red-800",
    Icon: ShieldAlert,
    iconClass: "text-red-700",
    role: "alert",
  },
  warning: {
    wrapper: "border-[#FFBA09]/60 bg-[#FFBA09]/15 text-[#0F172A]",
    Icon: AlertCircle,
    iconClass: "text-[#011F7B]",
    role: "status",
  },
  success: {
    wrapper: "border-[#154CB3]/25 bg-[#154CB3]/8 text-[#011F7B]",
    Icon: CheckCircle2,
    iconClass: "text-[#154CB3]",
    role: "status",
  },
  info: {
    wrapper: "border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A]",
    Icon: Info,
    iconClass: "text-[#154CB3]",
    role: "status",
  },
};

/**
 * Accessible inline message banner with WCAG 2.1 AA contrast and screen-reader live role.
 */
export function AlertMessage({
  tone = "info",
  title,
  message,
  referenceCode,
  action,
  className = "",
}: AlertMessageProps) {
  const cfg = TONE_CONFIG[tone];
  const Icon = cfg.Icon;

  return (
    <div
      role={cfg.role}
      aria-live={cfg.role === "alert" ? "assertive" : "polite"}
      className={`flex flex-col sm:flex-row sm:items-start justify-between gap-3 rounded-xl border px-4 py-3 text-xs leading-relaxed ${cfg.wrapper} ${className}`.trim()}
    >
      <div className="flex items-start gap-2.5">
        <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${cfg.iconClass}`} aria-hidden="true" />
        <div className="space-y-0.5">
          {title && <p className="font-semibold">{title}</p>}
          <p>{message}</p>
          {referenceCode && (
            <p className="font-mono text-[11px] opacity-80">
              Reference: {referenceCode}
            </p>
          )}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export default AlertMessage;
