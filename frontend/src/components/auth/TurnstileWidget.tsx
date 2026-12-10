"use client";

import { useEffect, useRef } from "react";
import { ShieldCheck } from "lucide-react";

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      theme?: "light" | "dark" | "auto";
      callback?: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: () => void;
    },
  ) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export interface TurnstileWidgetProps {
  onTokenChange: (token: string | null) => void;
  resetKey?: number;
  className?: string;
}

const TURNSTILE_SCRIPT_ID = "acadiq-cf-turnstile-script";
const TURNSTILE_SCRIPT_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

/**
 * Cloudflare Turnstile human verification slot.
 * Renders the live Turnstile challenge when `NEXT_PUBLIC_TURNSTILE_SITE_KEY`
 * is configured, or a clean Brand-Palette dev-ready indicator otherwise.
 */
export function TurnstileWidget({
  onTokenChange,
  resetKey = 0,
  className,
}: TurnstileWidgetProps) {
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? "";
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenChangeRef = useRef(onTokenChange);

  useEffect(() => {
    onTokenChangeRef.current = onTokenChange;
  }, [onTokenChange]);

  useEffect(() => {
    if (!siteKey || typeof window === "undefined") {
      return;
    }

    let cancelled = false;

    const mountWidget = () => {
      if (cancelled || !containerRef.current || !window.turnstile) {
        return;
      }
      if (widgetIdRef.current !== null) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // Ignore already-removed widget errors.
        }
        widgetIdRef.current = null;
      }

      widgetIdRef.current = window.turnstile.render(containerRef.current, {
        sitekey: siteKey,
        theme: "light",
        callback: (token: string) => {
          onTokenChangeRef.current(token);
        },
        "expired-callback": () => {
          onTokenChangeRef.current(null);
        },
        "error-callback": () => {
          onTokenChangeRef.current(null);
        },
      });
    };

    if (window.turnstile) {
      mountWidget();
    } else {
      let script = document.getElementById(
        TURNSTILE_SCRIPT_ID,
      ) as HTMLScriptElement | null;

      if (!script) {
        script = document.createElement("script");
        script.id = TURNSTILE_SCRIPT_ID;
        script.src = TURNSTILE_SCRIPT_SRC;
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }

      script.addEventListener("load", mountWidget);
      return () => {
        cancelled = true;
        script?.removeEventListener("load", mountWidget);
        if (widgetIdRef.current !== null && window.turnstile) {
          try {
            window.turnstile.remove(widgetIdRef.current);
          } catch {
            // Ignore cleanup errors.
          }
          widgetIdRef.current = null;
        }
      };
    }

    return () => {
      cancelled = true;
      if (widgetIdRef.current !== null && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // Ignore cleanup errors.
        }
        widgetIdRef.current = null;
      }
    };
  }, [siteKey]);

  useEffect(() => {
    if (!siteKey || resetKey === 0 || typeof window === "undefined") {
      return;
    }
    if (widgetIdRef.current !== null && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
      } catch {
        // Ignore reset errors.
      }
      onTokenChangeRef.current(null);
    }
  }, [siteKey, resetKey]);

  if (!siteKey) {
    return (
      <div
        data-testid="turnstile-dev-badge"
        className={[
          "flex items-center gap-2.5 border-l-[3px] border-[#154CB3] bg-[#F8FAFC] pl-3 pr-3.5 py-2.5 text-xs text-[#0F172A]",
          className,
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <ShieldCheck className="h-4 w-4 shrink-0 text-[#154CB3]" aria-hidden="true" />
        <span className="leading-snug text-[#64748B]">
          Human Verification{" "}
          <span className="font-medium text-[#011F7B]">
            (Cloudflare Turnstile ready — configure NEXT_PUBLIC_TURNSTILE_SITE_KEY)
          </span>
        </span>
      </div>
    );
  }

  return (
    <div
      className={[
        "border-l-[3px] border-[#154CB3] bg-[#F8FAFC] pl-3 pr-2.5 py-2.5",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div ref={containerRef} data-testid="turnstile-container" />
    </div>
  );
}

export default TurnstileWidget;
