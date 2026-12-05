import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { Check, Play, Shield, ShieldAlert, X, Zap } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { useToast } from "@/components/ToastProvider";
import i18nInstance from "@/i18n";
import {
  ipc,
  ipcEvents,
  type AccountInfo,
  type UriAccountPickerRequestedPayload,
} from "@/lib/ipc";

function hideCurrentWindow(): void {
  try {
    void getCurrentWebviewWindow().hide();
  } catch {
    // No-op outside Tauri runtime.
  }
}

/** Frameless multi-account picker shown for `uri-account-picker-requested`. */
export default function PickerWindow() {
  const { t } = useTranslation();
  const { showAppError } = useToast();

  const [accounts, setAccounts] = useState<AccountInfo[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [pendingUri, setPendingUri] =
    useState<UriAccountPickerRequestedPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [launching, setLaunching] = useState(false);

  const syncLanguage = useCallback(async () => {
    try {
      const config = await ipc.getAppConfig();
      if (config.language && config.language !== i18nInstance.language) {
        void i18nInstance.changeLanguage(config.language);
      }
    } catch {
      // Ignore outside Tauri preview.
    }
  }, []);

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    try {
      const list = await ipc.listAccounts();
      setAccounts(list);

      // Default-select the most recently used valid account.
      setSelectedIds((prev) => {
        const validPrev = prev.filter((id) =>
          list.some((acc) => acc.userId === id && acc.isValid),
        );
        if (validPrev.length > 0) {
          return validPrev;
        }
        const mostRecentValid = list.find((acc) => acc.isValid);
        return mostRecentValid ? [mostRecentValid.userId] : [];
      });
    } catch (err) {
      showAppError(err);
    } finally {
      setLoading(false);
    }
  }, [showAppError]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;

    void syncLanguage();
    void loadAccounts();

    void ipcEvents
      .onUriAccountPickerRequested((payload) => {
        if (disposed) {
          return;
        }
        setPendingUri(payload);
        void syncLanguage();
        void loadAccounts();
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {
        // Ignore outside Tauri preview.
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [loadAccounts, syncLanguage]);

  const toggleAccount = (acc: AccountInfo) => {
    if (!acc.isValid) {
      return;
    }
    setSelectedIds((prev) =>
      prev.includes(acc.userId)
        ? prev.filter((id) => id !== acc.userId)
        : [...prev, acc.userId],
    );
  };

  const handleLaunch = async () => {
    if (!pendingUri || selectedIds.length === 0) {
      return;
    }
    setLaunching(true);
    try {
      await ipc.launchFromUriSelection({
        rawUri: pendingUri.rawUri,
        accountIds: selectedIds,
      });
      hideCurrentWindow();
    } catch (err) {
      showAppError(err);
    } finally {
      setLaunching(false);
    }
  };

  const handleCancel = () => {
    hideCurrentWindow();
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden rounded-2xl border border-bolt-border bg-bolt-bg/95 text-zinc-100 shadow-2xl backdrop-blur select-none">
      {/* Draggable Header */}
      <header
        data-tauri-drag-region
        className="flex shrink-0 items-center justify-between border-b border-bolt-border bg-bolt-surface px-4 py-3"
      >
        <div data-tauri-drag-region className="flex items-center gap-2.5">
          <span className="grid size-7 place-items-center rounded-lg bg-bolt-accent text-zinc-950">
            <Zap className="size-4 fill-current" />
          </span>
          <div data-tauri-drag-region>
            <h1 data-tauri-drag-region className="text-sm font-semibold text-zinc-100">
              {t("picker.title")}
            </h1>
            {pendingUri?.placeId ? (
              <p
                data-tauri-drag-region
                className="font-mono text-[11px] text-zinc-500"
              >
                {t("profiles.place_id")}: {pendingUri.placeId}
              </p>
            ) : null}
          </div>
        </div>

        <button
          type="button"
          onClick={handleCancel}
          aria-label={t("common.close")}
          className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-bolt-card hover:text-zinc-100"
        >
          <X className="size-4" />
        </button>
      </header>

      {/* Safe Mode Banner */}
      {pendingUri?.shiftSafeMode ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-bolt-accent/30 bg-bolt-accent/15 px-4 py-2.5 text-xs font-semibold text-bolt-accent">
          <Shield className="size-4 shrink-0" />
          <span>{t("launch.safe_mode_active")}</span>
        </div>
      ) : null}

      {/* Account List */}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {loading ? (
          <div className="grid h-full place-items-center text-xs text-zinc-400">
            {t("common.loading")}
          </div>
        ) : accounts.length === 0 ? (
          <div className="grid h-full place-items-center rounded-xl border border-dashed border-bolt-border bg-bolt-surface/40 p-6 text-center text-xs text-zinc-400">
            {t("accounts.empty")}
          </div>
        ) : (
          <div className="space-y-2">
            {accounts.map((acc) => {
              const checked = selectedIds.includes(acc.userId);
              const disabled = !acc.isValid;

              return (
                <button
                  key={acc.userId}
                  type="button"
                  disabled={disabled}
                  onClick={() => toggleAccount(acc)}
                  className={`flex w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors ${
                    disabled
                      ? "cursor-not-allowed border-bolt-border/60 bg-bolt-surface/40 opacity-55"
                      : checked
                        ? "border-bolt-accent bg-bolt-accent/10"
                        : "border-bolt-border bg-bolt-card hover:border-zinc-600"
                  }`}
                >
                  {/* Checkbox */}
                  <span
                    className={`grid size-5 shrink-0 place-items-center rounded-md border transition-colors ${
                      disabled
                        ? "border-zinc-700 bg-bolt-bg"
                        : checked
                          ? "border-bolt-accent bg-bolt-accent text-zinc-950"
                          : "border-zinc-600 bg-bolt-surface"
                    }`}
                  >
                    {checked ? <Check className="size-3.5 stroke-[3]" /> : null}
                  </span>

                  {/* Avatar */}
                  {acc.avatarUrl ? (
                    <img
                      src={acc.avatarUrl}
                      alt={acc.displayName}
                      className="size-10 shrink-0 rounded-full border border-bolt-border object-cover"
                    />
                  ) : (
                    <div className="grid size-10 shrink-0 place-items-center rounded-full border border-bolt-border bg-bolt-surface text-xs font-bold text-bolt-accent">
                      {acc.displayName.slice(0, 2).toUpperCase()}
                    </div>
                  )}

                  {/* Name & Status */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-semibold text-zinc-100">
                        {acc.displayName}
                      </span>
                      {!acc.isValid ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[10px] font-medium text-rose-300">
                          <ShieldAlert className="size-3" />
                          {t("accounts.invalid")}
                        </span>
                      ) : null}
                    </div>
                    <p className="truncate text-xs text-zinc-400">@{acc.username}</p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer Actions */}
      <footer className="flex shrink-0 items-center gap-2.5 border-t border-bolt-border bg-bolt-surface p-4">
        <button
          type="button"
          onClick={handleCancel}
          className="rounded-xl border border-bolt-border bg-bolt-card px-4 py-2.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-600 hover:text-zinc-100"
        >
          {t("common.cancel")}
        </button>

        <button
          type="button"
          disabled={launching || selectedIds.length === 0 || !pendingUri}
          onClick={() => void handleLaunch()}
          className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-bolt-accent px-4 py-2.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-bolt-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Play className="size-3.5 fill-current" />
          {launching
            ? t("home.launching")
            : t("picker.launch_selected", { count: selectedIds.length })}
        </button>
      </footer>
    </div>
  );
}
