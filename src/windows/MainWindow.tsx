import {
  Cpu,
  Globe,
  Home,
  Package,
  Settings,
  SlidersHorizontal,
  Users,
  Zap,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { useToast } from "@/components/ToastProvider";
import { ipc, type AppConfig } from "@/lib/ipc";
import AccountsPage from "@/pages/AccountsPage";
import EnginePage from "@/pages/EnginePage";
import HomePage from "@/pages/HomePage";
import ModsPage from "@/pages/ModsPage";
import ProfilesPage from "@/pages/ProfilesPage";
import SettingsPage from "@/pages/SettingsPage";

type TabKey = "home" | "accounts" | "profiles" | "mods" | "engine" | "settings";

const NAV_ITEMS = [
  { key: "home", icon: Home },
  { key: "accounts", icon: Users },
  { key: "profiles", icon: SlidersHorizontal },
  { key: "mods", icon: Package },
  { key: "engine", icon: Cpu },
  { key: "settings", icon: Settings },
] as const satisfies ReadonlyArray<{ key: TabKey; icon: typeof Home }>;

const APP_VERSION = "v0.1.0";

const LANGUAGE_LABELS: Record<string, string> = {
  "zh-TW": "繁體中文",
  "zh-CN": "简体中文",
  en: "English",
};

function MainShell() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [activeTab, setActiveTab] = useState<TabKey>("home");

  useEffect(() => {
    let cancelled = false;
    void ipc
      .getAppConfig()
      .then((config) => {
        if (!cancelled && config.language) {
          void i18n.changeLanguage(config.language);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          toast.showAppError(err);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [i18n, toast]);

  const handleConfigSaved = (config: AppConfig) => {
    void i18n.changeLanguage(config.language);
  };

  const currentLangLabel = LANGUAGE_LABELS[i18n.language] ?? i18n.language;

  return (
    <div className="flex h-screen w-screen flex-col bg-bolt-bg text-zinc-100 select-none">
      {/* Top Minimal Header Bar */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-bolt-border bg-bolt-surface px-4">
        <div className="flex items-center gap-2.5">
          <span className="grid size-7 place-items-center rounded-lg bg-bolt-accent text-zinc-950 shadow-sm shadow-bolt-accent/30">
            <Zap className="size-4 fill-current" />
          </span>
          <span className="text-sm font-bold tracking-tight text-zinc-100">
            BoltStrap
          </span>
          <span className="rounded-md border border-bolt-border bg-bolt-card px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-400">
            {APP_VERSION}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setActiveTab("settings")}
          title={t("settings.language")}
          className="inline-flex items-center gap-1.5 rounded-full border border-bolt-border bg-bolt-card px-2.5 py-1 text-xs font-medium text-zinc-300 transition-colors hover:border-bolt-accent/60 hover:text-bolt-accent"
        >
          <Globe className="size-3.5 text-bolt-accent" />
          <span>{currentLangLabel}</span>
        </button>
      </header>

      {/* Body: Fixed Sidebar + Active Page */}
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-56 shrink-0 flex-col border-r border-bolt-border bg-bolt-surface py-3">
          <nav className="flex flex-1 flex-col gap-1 px-2.5">
            {NAV_ITEMS.map(({ key, icon: Icon }) => {
              const active = activeTab === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveTab(key)}
                  className={`relative flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition-colors ${
                    active
                      ? "bg-bolt-card text-bolt-accent"
                      : "text-zinc-400 hover:bg-bolt-card/60 hover:text-zinc-100"
                  }`}
                >
                  {active ? (
                    <span className="absolute top-2 bottom-2 left-0 w-1 rounded-r-full bg-bolt-accent" />
                  ) : null}
                  <Icon className="size-4 shrink-0" />
                  <span className="truncate">{t(`nav.${key}`)}</span>
                </button>
              );
            })}
          </nav>

          <div className="border-t border-bolt-border px-4 pt-3 text-[11px] text-zinc-500">
            BoltStrap {APP_VERSION}
          </div>
        </aside>

        <main className="min-w-0 flex-1 overflow-y-auto p-6 lg:p-8 select-text">
          <div className="mx-auto max-w-5xl">
            {activeTab === "home" ? <HomePage /> : null}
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
