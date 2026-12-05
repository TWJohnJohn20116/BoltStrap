import {
  Check,
  Copy,
  GripHorizontal,
  MousePointerClick,
  RefreshCw,
  Shuffle,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { useToast } from "@/components/ToastProvider";
import i18nInstance from "@/i18n";
import {
  ipc,
  ipcEvents,
  type ActiveGameSession,
  type OverlayConfig,
} from "@/lib/ipc";

const DEFAULT_OVERLAY: OverlayConfig = {
  enabled: true,
  toggleHotkey: "F8",
  opacity: 0.85,
  showRegion: true,
  showPing: true,
  showProfile: true,
  showPlaytime: true,
  showAccount: true,
  positionX: 24,
  positionY: 24,
};

function formatElapsedHms(startedAtTs: number, nowMs: number): string {
  const totalSeconds = Math.max(0, Math.floor((nowMs - startedAtTs) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds]
    .map((unit) => String(unit).padStart(2, "0"))
    .join(":");
}

/** Always-on-top, click-through overlay HUD toggled via global hotkey (default F8). */
export default function OverlayWindow() {
  const { t } = useTranslation();
  const toast = useToast();

  const [overlay, setOverlay] = useState<OverlayConfig>(DEFAULT_OVERLAY);
  const [session, setSession] = useState<ActiveGameSession | null>(null);
  const [interactive, setInteractive] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busyAction, setBusyAction] = useState<"reconnect" | "hop" | null>(null);
  const [copiedJobId, setCopiedJobId] = useState(false);

  const loadConfig = useCallback(async () => {
    try {
      const config = await ipc.getAppConfig();
      setOverlay(config.overlay);
      if (config.language && config.language !== i18nInstance.language) {
        void i18nInstance.changeLanguage(config.language);
      }
    } catch {
      // Keep default overlay settings outside Tauri preview.
    }
  }, []);

  useEffect(() => {
    let disposed = false;
    let unlistenSession: (() => void) | null = null;
    let unlistenInteractive: (() => void) | null = null;

    void loadConfig();

    void ipc
      .getFocusedSession()
      .then((focused) => {
        if (!disposed) {
          setSession(focused);
        }
      })
      .catch(() => {
        // Ignore outside Tauri preview.
      });

    void ipcEvents
      .onFocusedSessionChanged((nextSession) => {
        if (!disposed) {
          setSession(nextSession);
          setNowMs(Date.now());
        }
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlistenSession = fn;
        }
      })
      .catch(() => {
        // Ignore outside Tauri preview.
      });

    void ipcEvents
      .onOverlayInteractiveToggled(({ interactive: nextInteractive }) => {
        if (!disposed) {
          setInteractive(nextInteractive);
          void loadConfig();
        }
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlistenInteractive = fn;
        }
      })
      .catch(() => {
        // Ignore outside Tauri preview.
      });

    return () => {
      disposed = true;
      unlistenSession?.();
      unlistenInteractive?.();
    };
  }, [loadConfig]);

  // Live HH:MM:SS playtime ticker
  useEffect(() => {
    if (!session || !overlay.showPlaytime) {
      return;
    }
    setNowMs(Date.now());
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [session, overlay.showPlaytime]);

  const handleReconnect = async () => {
    if (!session) {
      return;
    }
    setBusyAction("reconnect");
    try {
      await ipc.overlayReconnect(session.pid);
    } catch (err) {
      toast.showAppError(err);
    } finally {
      setBusyAction(null);
    }
  };

  const handleServerHop = async () => {
    if (!session) {
      return;
    }
    setBusyAction("hop");
    try {
      await ipc.overlayServerHop(session.pid);
    } catch (err) {
      toast.showAppError(err);
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyJobId = async () => {
    if (!session?.jobId) {
      return;
    }
    try {
      await navigator.clipboard.writeText(session.jobId);
      setCopiedJobId(true);
      setTimeout(() => setCopiedJobId(false), 1800);
    } catch (err) {
      toast.showAppError(err);
    }
  };

  const handleReturnClickThrough = async () => {
    try {
      await ipc.setOverlayInteractive(false);
    } catch (err) {
      toast.showAppError(err);
    }
  };

  // Hide completely when there is no focused session and we are in click-through mode.
  const shouldHide = !overlay.enabled || (session === null && !interactive);

  const visibleItems: Array<{ key: string; label: string; value: string }> = [];
  if (session) {
    if (overlay.showRegion) {
      visibleItems.push({
        key: "region",
        label: t("overlay.region"),
        value: session.serverRegion ?? "—",
      });
    }
    if (overlay.showPing) {
      visibleItems.push({
        key: "ping",
        label: t("overlay.ping"),
        value:
          session.estimatedPingMs !== null ? `${session.estimatedPingMs} ms` : "—",
      });
    }
    if (overlay.showProfile) {
      visibleItems.push({
        key: "profile",
        label: t("overlay.profile"),
        value: session.profileName,
      });
    }
    if (overlay.showPlaytime) {
      visibleItems.push({
        key: "playtime",
        label: t("overlay.playtime"),
        value: formatElapsedHms(session.startedAtTs, nowMs),
      });
    }
    if (overlay.showAccount) {
      visibleItems.push({
        key: "account",
        label: t("overlay.account"),
        value: `@${session.accountUsername}`,
      });
    }
  }

  return (
    <div
      style={{ opacity: shouldHide ? 0 : overlay.opacity }}
      className={`flex h-screen w-screen flex-col gap-2.5 rounded-xl border bg-bolt-bg/90 p-3 text-zinc-100 shadow-2xl backdrop-blur transition-opacity duration-200 select-none ${
        shouldHide ? "pointer-events-none" : ""
      } ${
        interactive ? "border-bolt-accent/70" : "border-bolt-border/80"
      }`}
    >
      {/* Top Drag Bar + Mode Badge */}
      <div
        data-tauri-drag-region
        className="flex shrink-0 items-center justify-between gap-2 text-xs"
      >
        <div data-tauri-drag-region className="flex items-center gap-1.5">
          <GripHorizontal className="size-3.5 text-zinc-500" />
          <Zap className="size-3.5 fill-current text-bolt-accent" />
          <span
            data-tauri-drag-region
            className="font-semibold tracking-tight text-bolt-accent"
          >
            BoltStrap
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <span
            className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
              interactive
                ? "border-bolt-accent/50 bg-bolt-accent/15 text-bolt-accent"
                : "border-bolt-border bg-bolt-surface text-zinc-400"
            }`}
          >
            {interactive ? t("overlay.interactive") : t("overlay.click_through")}
          </span>

          {interactive ? (
            <button
              type="button"
              onClick={() => void handleReturnClickThrough()}
              title={t("overlay.click_through")}
              className="inline-flex items-center gap-1 rounded-md border border-bolt-border bg-bolt-card px-1.5 py-0.5 text-[10px] text-zinc-300 transition-colors hover:border-bolt-accent/60 hover:text-bolt-accent"
            >
              <MousePointerClick className="size-3" />
              <span>{t("overlay.click_through")}</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Session Metrics or No-Session Notice */}
      {session === null ? (
        <div className="grid flex-1 place-items-center rounded-lg border border-dashed border-bolt-border bg-bolt-surface/50 px-3 text-center text-xs text-zinc-400">
          {t("overlay.no_session")}
        </div>
      ) : (
        <dl className="grid flex-1 grid-cols-2 content-start gap-x-3 gap-y-1.5 text-xs">
          {visibleItems.map((item) => (
            <div key={item.key} className="min-w-0">
              <dt className="truncate text-[10px] text-zinc-500">{item.label}</dt>
              <dd className="truncate font-mono text-xs font-medium text-zinc-100">
                {item.value}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {/* Interactive Quick Actions */}
      {interactive ? (
        <div className="mt-auto flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={!session || busyAction !== null}
            onClick={() => void handleReconnect()}
            className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-bolt-border bg-bolt-card px-2 py-1.5 text-[11px] font-medium text-zinc-200 transition-colors hover:border-bolt-accent/60 hover:text-bolt-accent disabled:opacity-40"
          >
            <RefreshCw
              className={`size-3 ${busyAction === "reconnect" ? "animate-spin" : ""}`}
            />
            <span className="truncate">{t("overlay.reconnect")}</span>
          </button>

          <button
            type="button"
            disabled={!session || busyAction !== null}
            onClick={() => void handleServerHop()}
            className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-bolt-border bg-bolt-card px-2 py-1.5 text-[11px] font-medium text-zinc-200 transition-colors hover:border-bolt-accent/60 hover:text-bolt-accent disabled:opacity-40"
          >
            <Shuffle
              className={`size-3 ${busyAction === "hop" ? "animate-spin" : ""}`}
            />
            <span className="truncate">{t("overlay.server_hop")}</span>
          </button>

          <button
            type="button"
            disabled={!session?.jobId}
            onClick={() => void handleCopyJobId()}
            title={t("overlay.copy_job_id")}
            aria-label={t("overlay.copy_job_id")}
            className={`inline-flex items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors disabled:opacity-40 ${
              copiedJobId
                ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
                : "border-bolt-border bg-bolt-card text-zinc-200 hover:border-bolt-accent/60 hover:text-bolt-accent"
            }`}
          >
            {copiedJobId ? (
              <>
                <Check className="size-3" />
                <span>{t("common.copied")}</span>
              </>
            ) : (
              <Copy className="size-3.5" />
            )}
          </button>
        </div>
      ) : null}
    </div>
  );
}
