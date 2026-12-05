import { convertFileSrc } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  FolderOpen,
  Layers,
  Monitor,
  Palette,
  RefreshCw,
  RotateCcw,
  Save,
  Sliders,
  X,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { useToast } from "@/components/ToastProvider";
import {
  ipc,
  type AppConfig,
  type LanguageCode,
  type SplashMediaType,
  type SplashMode,
  type SplashProgressStyle,
} from "@/lib/ipc";

interface SettingsPageProps {
  onConfigSaved?: (config: AppConfig) => void;
}

const LANGUAGE_OPTIONS: ReadonlyArray<{ code: LanguageCode; label: string }> = [
  { code: "zh-TW", label: "繁體中文 (zh-TW)" },
  { code: "zh-CN", label: "简体中文 (zh-CN)" },
  { code: "en", label: "English (en)" },
];

const SPLASH_MODES: readonly SplashMode[] = ["default", "custom", "silent"];
const PROGRESS_STYLES: readonly SplashProgressStyle[] = ["bar", "ring", "hidden"];

function inferMediaType(path: string): SplashMediaType {
  const lower = path.toLowerCase();
  if (lower.endsWith(".mp4") || lower.endsWith(".webm")) {
    return "video";
  }
  if (lower.endsWith(".gif")) {
    return "gif";
  }
  return "image";
}

function safePreviewUrl(path: string | null): string | null {
  if (!path) {
    return null;
  }
  try {
    return convertFileSrc(path);
  } catch {
    return null;
  }
}

export default function SettingsPage({ onConfigSaved }: SettingsPageProps) {
  const { t, i18n } = useTranslation();
  const { showAppError, success } = useToast();

  const [config, setConfig] = useState<AppConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [showRestoreConfirm, setShowRestoreConfirm] = useState(false);
  const [restoring, setRestoring] = useState(false);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const loaded = await ipc.getAppConfig();
      setConfig(loaded);
    } catch (err) {
      showAppError(err);
    } finally {
      setLoading(false);
    }
  }, [showAppError]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const handleLanguageChange = (nextLang: LanguageCode) => {
    if (!config) {
      return;
    }
    setConfig({ ...config, language: nextLang });
    if (nextLang !== i18n.language) {
      void i18n.changeLanguage(nextLang);
    }
  };

  const handleBrowseSplashMedia = async () => {
    if (!config) {
      return;
    }
    try {
      const selected = await open({
        multiple: false,
        directory: false,
        filters: [
          {
            name: "Media",
            extensions: ["png", "jpg", "jpeg", "webp", "gif", "mp4", "webm"],
          },
        ],
      });
      if (!selected || typeof selected !== "string") {
        return;
      }
      setConfig({
        ...config,
        splash: {
          ...config.splash,
          mode: "custom",
          mediaPath: selected,
          mediaType: inferMediaType(selected),
        },
      });
    } catch (err) {
      showAppError(err);
    }
  };

  const handleSave = async () => {
    if (!config) {
      return;
    }
    setSaving(true);
    try {
      await ipc.saveAppConfig(config);
      if (config.language !== i18n.language) {
        void i18n.changeLanguage(config.language);
      }
      onConfigSaved?.(config);
      success(t("common.save"));
    } catch (err) {
      showAppError(err);
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreClean = async () => {
    setRestoring(true);
    try {
      await ipc.restoreCleanRoblox();
      setShowRestoreConfirm(false);
      success(t("settings.restore_clean"));
    } catch (err) {
      showAppError(err);
    } finally {
      setRestoring(false);
    }
  };

  if (loading || !config) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">
          {t("settings.title")}
        </h1>
        <div className="rounded-2xl border border-bolt-border bg-bolt-card p-8 text-center text-sm text-zinc-400">
          {t("common.loading")}
        </div>
      </div>
    );
  }

  const previewUrl = safePreviewUrl(config.splash.mediaPath);

  return (
    <div className="space-y-6 pb-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">
          {t("settings.title")}
        </h1>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadConfig()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl border border-bolt-border bg-bolt-card px-3 py-2 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-600 hover:text-zinc-100"
          >
            <RefreshCw className="size-3.5" />
            {t("common.refresh")}
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-2 rounded-xl bg-bolt-accent px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-bolt-accent-hover disabled:opacity-50"
          >
            <Save className="size-3.5" />
            {saving ? t("common.loading") : t("common.save")}
          </button>
        </div>
      </header>

      {/* General Settings */}
      <section className="rounded-2xl border border-bolt-border bg-bolt-card p-5">
        <div className="mb-4 flex items-center gap-2">
          <Sliders className="size-4 text-bolt-accent" />
          <h2 className="text-sm font-semibold text-zinc-200">
            {t("settings.title")}
          </h2>
        </div>

        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-bolt-border bg-bolt-surface px-4 py-3">
            <label
              htmlFor="settings-language"
              className="text-sm font-medium text-zinc-200"
            >
              {t("settings.language")}
            </label>
            <select
              id="settings-language"
              value={config.language}
              onChange={(e) => handleLanguageChange(e.target.value as LanguageCode)}
              className="rounded-xl border border-bolt-border bg-bolt-card px-3 py-1.5 text-xs text-zinc-100 focus:border-bolt-accent focus:outline-none"
            >
              {LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            {(
              [
                {
                  key: "minimizeToTray",
                  label: t("settings.minimize_to_tray"),
                },
                {
                  key: "skipPickerIfSingleAccount",
                  label: t("settings.skip_picker"),
                },
                {
                  key: "multiInstanceEnabled",
                  label: t("settings.multi_instance"),
                },
                {
                  key: "checkUpdatesOnStart",
                  label: t("settings.check_updates"),
                },
              ] as const
            ).map(({ key, label }) => (
              <label
                key={key}
                className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-bolt-border bg-bolt-surface px-4 py-3 text-sm text-zinc-200 transition-colors hover:border-zinc-700"
              >
                <span>{label}</span>
                <input
                  type="checkbox"
                  checked={config[key]}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      [key]: e.target.checked,
                    })
                  }
                  className="size-4 accent-bolt-accent"
                />
              </label>
            ))}
          </div>
        </div>
      </section>

      {/* Splash Customizer */}
      <section className="rounded-2xl border border-bolt-border bg-bolt-card p-5">
        <div className="mb-4 flex items-center gap-2">
          <Palette className="size-4 text-bolt-accent" />
          <h2 className="text-sm font-semibold text-zinc-200">
            {t("settings.splash")}
          </h2>
        </div>

        <div className="grid gap-5 lg:grid-cols-[1fr_300px]">
          <div className="space-y-4">
            {/* Mode Switch */}
            <div>
              <p className="mb-2 text-xs font-medium text-zinc-400">Mode</p>
              <div className="inline-flex rounded-xl border border-bolt-border bg-bolt-surface p-1">
                {SPLASH_MODES.map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() =>
                      setConfig({
                        ...config,
                        splash: { ...config.splash, mode },
                      })
                    }
                    className={`rounded-lg px-3.5 py-1.5 font-mono text-xs font-medium transition-colors ${
                      config.splash.mode === mode
                        ? "bg-bolt-accent text-zinc-950"
                        : "text-zinc-400 hover:text-zinc-100"
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>

            {/* Media Picker */}
            <div>
              <p className="mb-2 text-xs font-medium text-zinc-400">
                Image / GIF / MP4
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={config.splash.mediaPath ?? ""}
                  placeholder="PNG / JPG / GIF / MP4"
                  className="min-w-[200px] flex-1 rounded-xl border border-bolt-border bg-bolt-surface px-3 py-2 font-mono text-xs text-zinc-300 placeholder:text-zinc-500"
                />
                <button
                  type="button"
                  onClick={() => void handleBrowseSplashMedia()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-bolt-border bg-bolt-surface px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-bolt-accent/60 hover:text-bolt-accent"
                >
                  <FolderOpen className="size-3.5" />
                  {t("common.browse")}
                </button>
                {config.splash.mediaPath ? (
                  <button
                    type="button"
                    onClick={() =>
                      setConfig({
                        ...config,
                        splash: {
                          ...config.splash,
                          mediaPath: null,
                          mediaType: null,
                        },
                      })
                    }
                    aria-label={t("common.delete")}
                    className="rounded-xl border border-bolt-border bg-bolt-surface p-2 text-zinc-400 hover:text-rose-400"
                  >
                    <X className="size-3.5" />
                  </button>
                ) : null}
              </div>
            </div>

            {/* Logo Toggle + Progress Style + Accent */}
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="flex cursor-pointer items-center justify-between rounded-xl border border-bolt-border bg-bolt-surface px-3.5 py-2.5 text-xs text-zinc-200">
                <span>Logo</span>
                <input
                  type="checkbox"
                  checked={config.splash.showLogo}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      splash: { ...config.splash, showLogo: e.target.checked },
                    })
                  }
                  className="size-4 accent-bolt-accent"
                />
              </label>

              <div className="rounded-xl border border-bolt-border bg-bolt-surface px-3 py-2">
                <label className="mb-1 block text-[11px] text-zinc-400">
                  Progress
                </label>
                <select
                  value={config.splash.progressStyle}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      splash: {
                        ...config.splash,
                        progressStyle: e.target.value as SplashProgressStyle,
                      },
                    })
                  }
                  className="w-full bg-transparent font-mono text-xs text-zinc-100 focus:outline-none"
                >
                  {PROGRESS_STYLES.map((style) => (
                    <option key={style} value={style} className="bg-bolt-card">
                      {style}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-xl border border-bolt-border bg-bolt-surface px-3 py-2">
                <div>
                  <p className="text-[11px] text-zinc-400">Accent</p>
                  <p className="font-mono text-xs text-zinc-200">
                    {config.splash.accentColor}
                  </p>
                </div>
                <input
                  type="color"
                  value={config.splash.accentColor}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      splash: { ...config.splash, accentColor: e.target.value },
                    })
                  }
                  className="size-7 cursor-pointer rounded border border-bolt-border bg-transparent"
                />
              </div>
            </div>

            {/* Blur Slider */}
            <div className="rounded-xl border border-bolt-border bg-bolt-surface px-4 py-3">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="text-zinc-300">Blur</span>
                <span className="font-mono text-bolt-accent">
                  {config.splash.blurPx}px
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={40}
                step={1}
                value={config.splash.blurPx}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    splash: {
                      ...config.splash,
                      blurPx: Number(e.target.value),
                    },
                  })
                }
                className="w-full accent-bolt-accent"
              />
            </div>

            {/* Custom CSS */}
            <div>
              <label
                htmlFor="splash-custom-css"
                className="mb-1.5 block text-xs font-medium text-zinc-400"
              >
                Custom CSS
              </label>
              <textarea
                id="splash-custom-css"
                rows={3}
                value={config.splash.customCss}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    splash: { ...config.splash, customCss: e.target.value },
                  })
                }
                placeholder=".splash-root { ... }"
                className="w-full rounded-xl border border-bolt-border bg-bolt-surface p-3 font-mono text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-bolt-accent focus:outline-none"
              />
            </div>
          </div>

          {/* Live Splash Preview */}
          <div className="flex flex-col">
            <p className="mb-2 text-xs font-medium text-zinc-400">Preview</p>
            <div className="relative flex aspect-[520/340] w-full flex-col items-center justify-center overflow-hidden rounded-2xl border border-bolt-border bg-bolt-bg p-5">
              {config.splash.mode === "custom" && previewUrl ? (
                config.splash.mediaType === "video" ? (
                  <video
                    src={previewUrl}
                    autoPlay
                    loop
                    muted
                    playsInline
                    style={{ filter: `blur(${config.splash.blurPx}px)` }}
                    className="pointer-events-none absolute inset-0 size-full scale-105 object-cover opacity-70"
                  />
                ) : (
                  <img
                    src={previewUrl}
                    alt="Splash preview"
                    style={{ filter: `blur(${config.splash.blurPx}px)` }}
                    className="pointer-events-none absolute inset-0 size-full scale-105 object-cover opacity-70"
                  />
                )
              ) : null}

              <div className="relative z-10 flex flex-col items-center gap-3">
                {config.splash.mode === "silent" ? (
                  <span className="rounded-full border border-bolt-border bg-bolt-surface/90 px-3 py-1 font-mono text-xs text-zinc-400">
                    silent
                  </span>
                ) : (
                  <>
                    {config.splash.showLogo ? (
                      <div className="flex items-center gap-2">
                        <span
                          style={{ backgroundColor: config.splash.accentColor }}
                          className="grid size-8 place-items-center rounded-lg text-zinc-950"
                        >
                          <Zap className="size-4 fill-current" />
                        </span>
                        <span className="text-base font-bold text-zinc-100">
                          BoltStrap
                        </span>
                      </div>
                    ) : null}

                    {config.splash.progressStyle === "bar" ? (
                      <div className="h-1.5 w-40 overflow-hidden rounded-full bg-bolt-border/80">
                        <div
                          style={{ backgroundColor: config.splash.accentColor }}
                          className="h-full w-2/3 rounded-full"
                        />
                      </div>
                    ) : config.splash.progressStyle === "ring" ? (
                      <div
                        style={{
                          borderColor: `${config.splash.accentColor}33`,
                          borderTopColor: config.splash.accentColor,
                        }}
                        className="size-7 animate-spin rounded-full border-2"
                      />
                    ) : null}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Overlay Settings */}
      <section className="rounded-2xl border border-bolt-border bg-bolt-card p-5">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Layers className="size-4 text-bolt-accent" />
            <h2 className="text-sm font-semibold text-zinc-200">
              {t("settings.overlay")}
            </h2>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-zinc-200">
            <input
              type="checkbox"
              checked={config.overlay.enabled}
              onChange={(e) =>
                setConfig({
                  ...config,
                  overlay: { ...config.overlay, enabled: e.target.checked },
                })
              }
              className="size-4 accent-bolt-accent"
            />
            <span>
              {config.overlay.enabled ? t("common.enabled") : t("common.disabled")}
            </span>
          </label>
        </div>

        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {/* Hotkey */}
            <div className="rounded-xl border border-bolt-border bg-bolt-surface px-4 py-3">
              <label
                htmlFor="overlay-hotkey"
                className="mb-1.5 flex items-center gap-1.5 text-xs text-zinc-400"
              >
                <Monitor className="size-3.5" />
                Hotkey
              </label>
              <input
                id="overlay-hotkey"
                type="text"
                value={config.overlay.toggleHotkey}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    overlay: {
                      ...config.overlay,
                      toggleHotkey: e.target.value,
                    },
                  })
                }
                placeholder="F8"
                className="w-full rounded-lg border border-bolt-border bg-bolt-card px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-bolt-accent focus:outline-none"
              />
            </div>

            {/* Opacity */}
            <div className="rounded-xl border border-bolt-border bg-bolt-surface px-4 py-3">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="text-zinc-400">Opacity</span>
                <span className="font-mono text-bolt-accent">
                  {Math.round(config.overlay.opacity * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.2}
                max={1}
                step={0.05}
                value={config.overlay.opacity}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    overlay: {
                      ...config.overlay,
                      opacity: Number(e.target.value),
                    },
                  })
                }
                className="w-full accent-bolt-accent"
              />
            </div>
          </div>

          {/* 5 Display Item Toggles */}
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            {(
              [
                { key: "showRegion", label: t("overlay.region") },
                { key: "showPing", label: t("overlay.ping") },
                { key: "showProfile", label: t("overlay.profile") },
                { key: "showPlaytime", label: t("overlay.playtime") },
                { key: "showAccount", label: t("overlay.account") },
              ] as const
            ).map(({ key, label }) => (
              <label
                key={key}
                className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-bolt-border bg-bolt-surface px-3.5 py-2.5 text-xs text-zinc-200 transition-colors hover:border-zinc-700"
              >
                <span className="truncate">{label}</span>
                <input
                  type="checkbox"
                  checked={config.overlay[key]}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      overlay: {
                        ...config.overlay,
                        [key]: e.target.checked,
                      },
                    })
                  }
                  className="size-4 shrink-0 accent-bolt-accent"
                />
              </label>
            ))}
          </div>
        </div>
      </section>

      {/* Danger Zone */}
      <section className="rounded-2xl border border-rose-500/35 bg-rose-500/5 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-rose-400" />
            <div>
              <h2 className="text-sm font-semibold text-rose-300">
                {t("settings.restore_clean")}
              </h2>
              <p className="mt-1 text-xs text-rose-200/75">
                {t("settings.restore_confirm")}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowRestoreConfirm(true)}
            className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-rose-500/50 bg-rose-500/15 px-4 py-2 text-xs font-semibold text-rose-200 transition-colors hover:bg-rose-500 hover:text-white"
          >
            <RotateCcw className="size-3.5" />
            {t("settings.restore_clean")}
          </button>
        </div>
      </section>

      {/* Restore Confirmation Dialog */}
      {showRestoreConfirm ? (
        <div className="fixed inset-0 z-40 grid place-items-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-rose-500/40 bg-bolt-card p-5 shadow-2xl">
            <div className="flex items-center gap-2 text-rose-400">
              <AlertTriangle className="size-5" />
              <h3 className="text-base font-semibold">
                {t("settings.restore_clean")}
              </h3>
            </div>
            <p className="mt-2.5 text-sm text-zinc-300">
              {t("settings.restore_confirm")}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={restoring}
                onClick={() => setShowRestoreConfirm(false)}
                className="rounded-xl border border-bolt-border bg-bolt-surface px-4 py-2 text-xs font-medium text-zinc-300 hover:text-zinc-100"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                disabled={restoring}
                onClick={() => void handleRestoreClean()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-500 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-400 disabled:opacity-50"
              >
                {restoring ? (
                  <RefreshCw className="size-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="size-3.5" />
                )}
                {restoring ? t("common.loading") : t("common.confirm")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
