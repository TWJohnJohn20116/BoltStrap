import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import {
  Copy,
  Cpu,
  Globe,
  Home,
  Minus,
  Package,
  Settings,
  SlidersHorizontal,
  Square,
  Users,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { useToast } from "@/components/ToastProvider";
import i18nInstance from "@/i18n";
import { ipc, type AppConfig } from "@/lib/ipc";
import AccountsPage from "@/pages/AccountsPage";
import EnginePage from "@/pages/EnginePage";
import HomePage from "@/pages/HomePage";
import ModsPage from "@/pages/ModsPage";
import ProfilesPage from "@/pages/ProfilesPage";
import SettingsPage from "@/pages/SettingsPage";

export type TabKey = "home" | "accounts" | "profiles" | "mods" | "engine" | "settings";

const NAV_ITEMS = [
  { key: "home", icon: Home },
  { key: "accounts", icon: Users },
  { key: "profiles", icon: SlidersHorizontal },
  { key: "mods", icon: Package },
  { key: "engine", icon: Cpu },
  { key: "settings", icon: Settings },
] as const satisfies ReadonlyArray<{ key: TabKey; icon: typeof Home }>;

const APP_VERSION = "v0.1.3";

const LANGUAGE_LABELS: Record<string, string> = {
  "zh-TW": "繁體中文",
  "zh-CN": "简体中文",
  en: "English",
};

function MainShell() {
  const { t, i18n } = useTranslation();
  const { showAppError } = useToast();
  const [activeTab, setActiveTab] = useState<TabKey>("home");
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void ipc
      .getAppConfig()
      .then((config) => {
        if (!cancelled && config.language && config.language !== i18nInstance.language) {
          void i18nInstance.changeLanguage(config.language);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          showAppError(err);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [showAppError]);

  useEffect(() => {
    let disposed = false;
    let unlistenResize: (() => void) | null = null;
    let appWindow: ReturnType<typeof getCurrentWebviewWindow>;
    try {
      appWindow = getCurrentWebviewWindow();
    } catch {
      return;
    }

    const syncMaximized = () => {
      void appWindow
        .isMaximized()
        .then((maximized) => {
          if (!disposed) {
            setIsMaximized(maximized);
          }
        })
        .catch(() => {
          // Ignore outside Tauri runtime.
        });
    };

    syncMaximized();
    void appWindow
      .onResized(() => {
        syncMaximized();
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlistenResize = fn;
        }
      })
      .catch(() => {
        // Ignore outside Tauri runtime.
      });

    return () => {
      disposed = true;
      unlistenResize?.();
    };
  }, []);

  const handleConfigSaved = (config: AppConfig) => {
    if (config.language && config.language !== i18nInstance.language) {
      void i18nInstance.changeLanguage(config.language);
    }
  };

  const handleMinimize = () => {
    try {
      void getCurrentWebviewWindow().minimize();
    } catch {
      // No-op outside Tauri runtime.
    }
  };

  const handleToggleMaximize = () => {
    try {
      const appWindow = getCurrentWebviewWindow();
      void appWindow
        .toggleMaximize()
        .then(() => appWindow.isMaximized())
        .then((maximized) => setIsMaximized(maximized))
        .catch(() => {
          // Ignore outside Tauri runtime.
        });
    } catch {
      // No-op outside Tauri runtime.
    }
  };

  const handleClose = () => {
    try {
      void getCurrentWebviewWindow().close();
    } catch {
      // No-op outside Tauri runtime.
    }
  };

  const currentLangLabel = LANGUAGE_LABELS[i18n.language] ?? i18n.language;

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-bolt-bg text-zinc-100 select-none">
      {/* Minimalist Fused Frameless Titlebar */}
      <header className="flex h-11 shrink-0 items-center">
        {/* Left Brand Zone (seamlessly aligned with sidebar) */}
        <div
          data-tauri-drag-region="deep"
          onDoubleClick={handleToggleMaximize}
          className="flex h-full w-56 shrink-0 items-center gap-2.5 border-r border-bolt-border bg-bolt-surface px-4"
        >
          <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-bolt-accent/15 text-bolt-accent">
            <Zap className="size-4 fill-current" />
          </span>
          <span className="text-sm font-semibold tracking-tight text-zinc-100">
            BoltStrap
          </span>
        </div>

        {/* Right Titlebar Drag Zone + Minimal Window Controls */}
        <div className="flex h-full min-w-0 flex-1 items-center bg-bolt-bg">
          <div
            data-tauri-drag-region="deep"
            onDoubleClick={handleToggleMaximize}
            className="h-full min-w-0 flex-1"
          />

          <div
            data-tauri-drag-region="false"
            className="flex h-full shrink-0 items-center"
          >
            <button
              type="button"
              onClick={handleMinimize}
              title={t("common.minimize")}
              aria-label={t("common.minimize")}
              className="grid h-full w-11 place-items-center text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-100"
            >
              <Minus className="size-3.5" />
            </button>

            <button
              type="button"
              onClick={handleToggleMaximize}
              title={isMaximized ? t("common.restore") : t("common.maximize")}
              aria-label={isMaximized ? t("common.restore") : t("common.maximize")}
              className="grid h-full w-11 place-items-center text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-100"
            >
              {isMaximized ? (
                <Copy className="size-3" />
              ) : (
                <Square className="size-3" />
              )}
            </button>

            <button
              type="button"
              onClick={handleClose}
              title={t("common.close")}
              aria-label={t("common.close")}
              className="grid h-full w-11 place-items-center text-zinc-400 transition-colors hover:bg-rose-500/90 hover:text-white"
            >
              <X className="size-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Body: Modrinth-style Sidebar + Main Viewport */}
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-56 shrink-0 flex-col border-r border-bolt-border bg-bolt-surface px-3 pt-2 pb-4">
          <nav className="flex flex-1 flex-col gap-1">
            {NAV_ITEMS.map(({ key, icon: Icon }) => {
              const active = activeTab === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveTab(key)}
                  className={`group relative flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm font-medium transition-all duration-150 ${
                    active
                      ? "bg-white/[0.08] text-zinc-50 shadow-sm shadow-black/20"
                      : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100"
                  }`}
                >
                  {active ? (
                    <span className="absolute top-2 bottom-2 left-0 w-[3px] rounded-r-full bg-bolt-accent shadow-[0_0_8px_rgba(245,158,11,0.7)]" />
                  ) : null}
                  <Icon
                    className={`size-4 shrink-0 transition-colors ${
                      active
                        ? "text-bolt-accent"
                        : "text-zinc-500 group-hover:text-zinc-300"
                    }`}
                  />
                  <span className="truncate">{t(`nav.${key}`)}</span>
                </button>
              );
            })}
          </nav>

          {/* Bottom Language Capsule + Version */}
          <div className="mt-4 flex items-center justify-between gap-2 pt-3">
            <button
              type="button"
              onClick={() => setActiveTab("settings")}
              title={t("settings.language")}
              className="inline-flex min-w-0 items-center gap-1.5 rounded-full bg-white/[0.05] px-2.5 py-1 text-xs font-medium text-zinc-300 ring-1 ring-white/[0.06] transition-colors hover:bg-white/[0.09] hover:text-zinc-100"
            >
              <Globe className="size-3.5 shrink-0 text-bolt-accent" />
              <span className="truncate">{currentLangLabel}</span>
            </button>
            <span className="shrink-0 font-mono text-[11px] text-zinc-500">
              {APP_VERSION}
            </span>
          </div>
        </aside>

        <main className="min-w-0 flex-1 overflow-y-auto bg-bolt-bg p-6 lg:p-8 select-text">
          <div key={activeTab} className="animate-page-in mx-auto max-w-6xl">
            {activeTab === "home" ? (
              <HomePage onNavigate={setActiveTab} />
            ) : null}
            {activeTab === "accounts" ? <AccountsPage /> : null}
            {activeTab === "profiles" ? <ProfilesPage /> : null}
            {activeTab === "mods" ? <ModsPage /> : null}
            {activeTab === "engine" ? <EnginePage /> : null}
            {activeTab === "settings" ? (
              <SettingsPage onConfigSaved={handleConfigSaved} />
            ) : null}
          </div>
        </main>
      </div>
    </div>
  );
}

export default function MainWindow() {
  return <MainShell />;
}
