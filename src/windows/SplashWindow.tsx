import { convertFileSrc } from "@tauri-apps/api/core";
import { Shield, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import i18nInstance from "@/i18n";

import {
  ipc,
  ipcEvents,
  type LaunchProgressPayload,
  type SplashConfig,
} from "@/lib/ipc";

const DEFAULT_SPLASH: SplashConfig = {
  mode: "default",
  mediaPath: null,
  mediaType: null,
  showLogo: true,
  progressStyle: "bar",
  blurPx: 16,
  accentColor: "#FACC15",
  customCss: "",
};

const INITIAL_PROGRESS: LaunchProgressPayload = {
  stage: "checking-update",
  percent: 0,
  messageKey: "launch.stage_checking_update",
};

function safeAssetUrl(path: string | null): string | null {
  if (!path) {
    return null;
  }
  try {
    return convertFileSrc(path);
  } catch {
    return null;
  }
}

/** Frameless, transparent splash window driven by `launch-progress`. */
export default function SplashWindow() {
  const { t } = useTranslation();
  const [splash, setSplash] = useState<SplashConfig>(DEFAULT_SPLASH);
  const [progress, setProgress] = useState<LaunchProgressPayload>(INITIAL_PROGRESS);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;

    const syncConfig = () => {
      void ipc
        .getAppConfig()
        .then((config) => {
          if (disposed) {
            return;
          }
          setSplash(config.splash);
          if (config.language && config.language !== i18nInstance.language) {
            void i18nInstance.changeLanguage(config.language);
          }
        })
        .catch(() => {
          // Keep default splash config outside Tauri or if unavailable.
        });
    };

    syncConfig();

    void ipcEvents
      .onLaunchProgress((payload) => {
        if (disposed) {
          return;
        }
        setProgress(payload);
        if (payload.percent <= 10) {
          syncConfig();
        }
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {
        // Ignore event registration failure in non-Tauri browser preview.
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  if (splash.mode === "silent") {
    return <div data-tauri-drag-region className="h-screen w-screen bg-transparent" />;
  }

  const clampedPercent = Math.max(0, Math.min(100, Math.round(progress.percent)));
  const mediaUrl = splash.mode === "custom" ? safeAssetUrl(splash.mediaPath) : null;
  const accent = splash.accentColor || "#FACC15";
  const isSafeMode = progress.stage === "safe-mode";
  const statusText = t(progress.messageKey, { defaultValue: progress.stage });

  // SVG progress ring geometry
  const ringRadius = 28;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - clampedPercent / 100);

  return (
    <div
      data-tauri-drag-region
      className="splash-root relative flex h-screen w-screen flex-col items-center justify-center overflow-hidden rounded-2xl border border-bolt-border bg-bolt-bg/95 text-zinc-100 shadow-2xl select-none"
    >
      {splash.customCss.trim() ? (
        <style data-boltstrap-splash-css="true">{splash.customCss}</style>
      ) : null}

      {/* Custom Background Media */}
      {mediaUrl ? (
        <div
          data-tauri-drag-region
          className="pointer-events-none absolute inset-0 overflow-hidden"
        >
          {splash.mediaType === "video" ? (
            <video
              src={mediaUrl}
              autoPlay
              loop
              muted
              playsInline
              style={{ filter: `blur(${splash.blurPx}px)` }}
              className="size-full scale-105 object-cover"
            />
          ) : (
            <img
              src={mediaUrl}
              alt=""
              style={{ filter: `blur(${splash.blurPx}px)` }}
              className="size-full scale-105 object-cover"
            />
          )}
          <div className="absolute inset-0 bg-bolt-bg/60" />
        </div>
      ) : null}

      {/* Foreground Content */}
      <div
        data-tauri-drag-region
        className="relative z-10 flex w-full flex-col items-center justify-center gap-5 px-8 text-center"
      >
        {splash.showLogo ? (
          <div data-tauri-drag-region className="flex items-center gap-3">
            <span
              style={{ backgroundColor: accent }}
              className="grid size-11 place-items-center rounded-xl text-zinc-950 shadow-lg"
            >
              <Zap className="size-6 fill-current" />
            </span>
            <span className="text-2xl font-bold tracking-tight text-zinc-100">
              BoltStrap
            </span>
          </div>
        ) : null}

        {isSafeMode ? (
          <div className="inline-flex items-center gap-2 rounded-full border border-bolt-accent/60 bg-bolt-accent/15 px-3.5 py-1 text-xs font-semibold text-bolt-accent">
            <Shield className="size-3.5" />
            <span>{t("launch.safe_mode_active")}</span>
          </div>
        ) : null}

        <p
          data-tauri-drag-region
          className="max-w-sm text-sm font-medium text-zinc-200"
        >
          {statusText}
        </p>

        {splash.progressStyle === "bar" ? (
          <div className="w-72 space-y-1.5">
            <div className="h-2 w-full overflow-hidden rounded-full bg-bolt-border/80">
              <div
                style={{
                  width: `${clampedPercent}%`,
                  backgroundColor: accent,
                }}
                className="h-full rounded-full transition-[width] duration-300 ease-out"
              />
            </div>
            <p className="text-right font-mono text-[11px] text-zinc-400">
              {clampedPercent}%
            </p>
          </div>
        ) : splash.progressStyle === "ring" ? (
          <div className="relative grid size-18 place-items-center">
            <svg className="size-18 -rotate-90" viewBox="0 0 72 72" aria-hidden="true">
              <circle
                cx="36"
                cy="36"
                r={ringRadius}
                fill="none"
                stroke="currentColor"
                strokeWidth="5"
                className="text-bolt-border/80"
              />
              <circle
                cx="36"
                cy="36"
                r={ringRadius}
                fill="none"
                stroke={accent}
                strokeWidth="5"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
                className="transition-[stroke-dashoffset] duration-300 ease-out"
              />
            </svg>
            <span className="absolute font-mono text-xs font-semibold text-zinc-200">
              {clampedPercent}%
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
