import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Info,
  X,
} from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";

import { isAppError } from "@/lib/ipc";

export type ToastKind = "success" | "info" | "error";

interface ToastItem {
  id: string;
  kind: ToastKind;
  message: string;
  code?: string;
  details?: string;
  expanded: boolean;
}

export interface ToastApi {
  success: (message: string, details?: string) => void;
  info: (message: string, details?: string) => void;
  error: (message: string, details?: string) => void;
  showAppError: (err: unknown) => void;
  dismiss: (id: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

const AUTO_DISMISS_MS: Record<ToastKind, number> = {
  success: 4000,
  info: 4500,
  error: 8000,
};

let toastSeq = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  // Keep latest `t` in a ref so `showAppError` (and the memoized context value)
  // never changes reference when i18next fires `languageChanged`.
  const tRef = useRef(t);
  tRef.current = t;
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const clearTimer = useCallback((id: string) => {
    const handle = timersRef.current.get(id);
    if (handle !== undefined) {
      clearTimeout(handle);
      timersRef.current.delete(id);
    }
  }, []);

  const dismiss = useCallback(
    (id: string) => {
      clearTimer(id);
      setToasts((prev) => prev.filter((item) => item.id !== id));
    },
    [clearTimer],
  );

  const scheduleDismiss = useCallback(
    (id: string, kind: ToastKind) => {
      clearTimer(id);
      const handle = setTimeout(() => {
        timersRef.current.delete(id);
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, AUTO_DISMISS_MS[kind]);
      timersRef.current.set(id, handle);
    },
    [clearTimer],
  );

  const push = useCallback(
    (kind: ToastKind, message: string, options?: { code?: string; details?: string }) => {
      toastSeq += 1;
      const id = `toast-${toastSeq}`;
      const details = options?.details?.trim() || undefined;
      const item: ToastItem = {
        id,
        kind,
        message,
        code: options?.code,
        details,
        expanded: false,
      };
      setToasts((prev) => [...prev.slice(-4), item]);
      scheduleDismiss(id, kind);
    },
    [scheduleDismiss],
  );

  const toggleExpanded = useCallback(
    (id: string) => {
      setToasts((prev) =>
        prev.map((item) => {
          if (item.id !== id) {
            return item;
          }
          const nextExpanded = !item.expanded;
          if (nextExpanded) {
            clearTimer(id);
          } else {
            scheduleDismiss(id, item.kind);
          }
          return { ...item, expanded: nextExpanded };
        }),
      );
    },
    [clearTimer, scheduleDismiss],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const handle of timers.values()) {
        clearTimeout(handle);
      }
      timers.clear();
    };
  }, []);

  const success = useCallback(
    (message: string, details?: string) => push("success", message, { details }),
    [push],
  );

  const info = useCallback(
    (message: string, details?: string) => push("info", message, { details }),
    [push],
  );

  const error = useCallback(
    (message: string, details?: string) => push("error", message, { details }),
    [push],
  );

  const showAppError = useCallback(
    (err: unknown) => {
      const translate = tRef.current;
      if (isAppError(err)) {
        const translated = translate(`errors.${err.code}`, { defaultValue: err.code });
        push("error", translated, {
          code: err.code,
          details: err.details ?? undefined,
        });
        return;
      }

      if (err instanceof Error) {
        push("error", err.message || translate("errors.PROCESS_LAUNCH_FAILED"), {
          details: err.stack,
        });
        return;
      }

      const raw = typeof err === "string" ? err : JSON.stringify(err);
      push("error", raw || translate("errors.PROCESS_LAUNCH_FAILED"));
    },
    [push],
  );

  const api = useMemo<ToastApi>(
    () => ({ success, info, error, showAppError, dismiss }),
    [success, info, error, showAppError, dismiss],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}

      <div
        aria-live="polite"
        className="pointer-events-none fixed right-5 bottom-5 z-50 flex w-96 max-w-[calc(100vw-2.5rem)] flex-col gap-2.5"
      >
        {toasts.map((item) => {
          const Icon =
            item.kind === "success"
              ? CheckCircle2
              : item.kind === "error"
                ? AlertTriangle
                : Info;

          const accentClass =
            item.kind === "success"
              ? "border-l-emerald-400 text-emerald-400"
              : item.kind === "error"
                ? "border-l-rose-400 text-rose-400"
                : "border-l-bolt-accent text-bolt-accent";

          return (
            <div
              key={item.id}
              role="status"
              className={`pointer-events-auto rounded-xl border border-bolt-border border-l-4 bg-bolt-card/95 p-3.5 shadow-2xl shadow-black/50 backdrop-blur ${accentClass}`}
            >
              <div className="flex items-start gap-3">
                <Icon className="mt-0.5 size-4 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm leading-snug text-zinc-100">{item.message}</p>

                  {item.details ? (
                    <div className="mt-2">
                      <button
                        type="button"
                        onClick={() => toggleExpanded(item.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-bolt-border bg-bolt-surface px-2 py-0.5 font-mono text-[11px] text-zinc-400 transition-colors hover:text-zinc-200"
                      >
                        {item.expanded ? (
                          <ChevronUp className="size-3" />
                        ) : (
                          <ChevronDown className="size-3" />
                        )}
                        <span>{item.code ?? "details"}</span>
                      </button>

                      {item.expanded ? (
                        <pre className="mt-2 max-h-40 overflow-auto rounded-lg border border-bolt-border bg-bolt-bg p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all text-zinc-300">
                          {item.details}
                        </pre>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <button
                  type="button"
                  onClick={() => dismiss(item.id)}
                  aria-label={t("common.close")}
                  className="rounded-md p-1 text-zinc-500 transition-colors hover:bg-bolt-surface hover:text-zinc-200"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used inside <ToastProvider>");
  }
  return ctx;
}
