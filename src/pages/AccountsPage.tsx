import {
  Clock,
  Copy,
  Globe,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { useToast } from "@/components/ToastProvider";
import { ipc, type AccountInfo, type QuickLoginSession } from "@/lib/ipc";

function formatTimestamp(ts: number): string {
  if (!ts || ts <= 0) {
    return "—";
  }
  return new Date(ts).toLocaleString();
}

function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export default function AccountsPage() {
  const { t } = useTranslation();
  const { info, showAppError, success } = useToast();

  const [accounts, setAccounts] = useState<AccountInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [webviewLoading, setWebviewLoading] = useState(false);

  const [showQuickModal, setShowQuickModal] = useState(false);
  const [quickSession, setQuickSession] = useState<QuickLoginSession | null>(null);
  const [startingQuick, setStartingQuick] = useState(false);
  const [pollingQuick, setPollingQuick] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [removingId, setRemovingId] = useState<string | null>(null);

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    try {
      const list = await ipc.listAccounts();
      setAccounts(list);
    } catch (err) {
      showAppError(err);
    } finally {
      setLoading(false);
    }
  }, [showAppError]);

  useEffect(() => {
    void loadAccounts();
  }, [loadAccounts]);

  // Countdown tick while a Quick Login session is active.
  useEffect(() => {
    if (!quickSession) {
      return;
    }
    setNowMs(Date.now());
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(interval);
  }, [quickSession]);

  const remainingMs = quickSession ? quickSession.expiresAtTs - nowMs : 0;
  const quickExpired = quickSession !== null && remainingMs <= 0;

  const handleWebviewLogin = async () => {
    setWebviewLoading(true);
    try {
      const added = await ipc.openWebviewLogin();
      success(`${added.displayName} (@${added.username})`);
      await loadAccounts();
    } catch (err) {
      showAppError(err);
    } finally {
      setWebviewLoading(false);
    }
  };

  const handleStartQuickLogin = async () => {
    setShowQuickModal(true);
    setStartingQuick(true);
    try {
      const session = await ipc.startQuickLogin();
      setQuickSession(session);
      setNowMs(Date.now());
    } catch (err) {
      showAppError(err);
      if (!quickSession) {
        setShowQuickModal(false);
      }
    } finally {
      setStartingQuick(false);
    }
  };

  const handlePollQuickLogin = async () => {
    if (!quickSession) {
      return;
    }
    setPollingQuick(true);
    try {
      const account = await ipc.pollQuickLogin(
        quickSession.code,
        quickSession.privateKey,
      );
      if (account) {
        setQuickSession(null);
        setShowQuickModal(false);
        success(`${account.displayName} (@${account.username})`);
        await loadAccounts();
      } else {
        info(t("accounts.quick_login_hint"));
      }
    } catch (err) {
      showAppError(err);
    } finally {
      setPollingQuick(false);
    }
  };

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      success(t("common.copied"));
    } catch (err) {
      showAppError(err);
    }
  };

  const handleRemove = async (userId: string) => {
    setRemovingId(userId);
    try {
      await ipc.removeAccount(userId);
      setAccounts((prev) => prev.filter((item) => item.userId !== userId));
      success(t("accounts.remove"));
    } catch (err) {
      showAppError(err);
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <div className="space-y-6 pb-6">
      {/* Unified Header with Dual-Mode Add Actions */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-50">
            {t("accounts.title")}
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            {t("home.accounts")}: {accounts.length}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={webviewLoading}
            onClick={() => void handleWebviewLogin()}
            className="inline-flex items-center gap-2 rounded-xl bg-bolt-accent px-4 py-2 text-xs font-semibold text-zinc-950 shadow-sm shadow-bolt-accent/20 transition-all hover:bg-bolt-accent-hover active:scale-[0.98] disabled:opacity-50"
          >
            {webviewLoading ? (
              <RefreshCw className="size-3.5 animate-spin" />
            ) : (
              <Globe className="size-3.5" />
            )}
            <span>
              {webviewLoading ? t("common.loading") : t("accounts.webview_login")}
            </span>
          </button>

          <button
            type="button"
            disabled={startingQuick}
            onClick={() => void handleStartQuickLogin()}
            className="inline-flex items-center gap-2 rounded-xl bg-bolt-card px-4 py-2 text-xs font-medium text-zinc-200 ring-1 ring-white/[0.08] transition-all hover:bg-bolt-card-hover hover:text-zinc-50 active:scale-[0.98] disabled:opacity-50"
          >
            <KeyRound className="size-3.5 text-bolt-accent" />
            <span>{t("accounts.quick_login")}</span>
          </button>

          <button
            type="button"
            onClick={() => void loadAccounts()}
            disabled={loading}
            title={t("common.refresh")}
            aria-label={t("common.refresh")}
            className="rounded-xl bg-bolt-card p-2 text-zinc-400 ring-1 ring-white/[0.07] transition-colors hover:bg-bolt-card-hover hover:text-zinc-100 disabled:opacity-45"
          >
            <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </header>

      {/* Stored Accounts Horizontal Grid */}
      {accounts.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl bg-bolt-surface/70 px-6 py-16 text-center ring-1 ring-white/[0.06]">
          <span className="grid size-12 place-items-center rounded-2xl bg-bolt-card text-bolt-accent ring-1 ring-white/[0.07]">
            <UserPlus className="size-5" />
          </span>
          <p className="mt-4 text-sm font-medium text-zinc-300">
            {t("accounts.empty")}
          </p>
          <p className="mt-1 text-xs text-zinc-500">
            {t("accounts.add_account")} · DPAPI
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {accounts.map((acc) => (
            <article
              key={acc.userId}
              className="group flex items-center gap-4 rounded-2xl bg-bolt-card p-4 ring-1 ring-white/[0.06] transition-all duration-150 hover:bg-bolt-card-hover hover:ring-white/[0.11]"
            >
              {/* Avatar with Status Glow Dot */}
              <div className="relative shrink-0">
                {acc.avatarUrl ? (
                  <img
                    src={acc.avatarUrl}
                    alt={acc.displayName}
                    className="size-13 rounded-full object-cover ring-1 ring-white/[0.08]"
                  />
                ) : (
                  <div className="grid size-13 place-items-center rounded-full bg-bolt-surface text-sm font-bold text-bolt-accent ring-1 ring-white/[0.08]">
                    {acc.displayName.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <span
                  title={acc.isValid ? t("common.enabled") : t("accounts.invalid")}
                  className={`absolute right-0 bottom-0 size-3.5 rounded-full ring-2 ring-bolt-card ${
                    acc.isValid
                      ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]"
                      : "bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.75)]"
                  }`}
                />
              </div>

              {/* Account Metadata */}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="truncate text-sm font-semibold text-zinc-100">
                    {acc.displayName}
                  </h2>
                  {!acc.isValid ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] font-medium text-rose-300">
                      <ShieldAlert className="size-3" />
                      {t("accounts.invalid")}
                    </span>
                  ) : null}
                </div>
                <p className="truncate text-xs text-zinc-400">@{acc.username}</p>
                <p className="mt-1.5 flex items-center gap-1 text-[11px] text-zinc-500">
                  <Clock className="size-3 shrink-0" />
                  <span className="truncate">
                    {t("accounts.last_used")}: {formatTimestamp(acc.lastUsedTs)}
                  </span>
                </p>
              </div>

              {/* Hover Action Button */}
              <button
                type="button"
                disabled={removingId === acc.userId}
                onClick={() => void handleRemove(acc.userId)}
                title={t("accounts.remove")}
                aria-label={t("accounts.remove")}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-white/[0.04] px-3 py-2 text-xs font-medium text-zinc-400 opacity-75 transition-all hover:bg-rose-500/15 hover:text-rose-300 focus-visible:opacity-100 group-hover:opacity-100 sm:opacity-0 disabled:opacity-40"
              >
                <Trash2 className="size-3.5" />
                <span className="hidden sm:inline">{t("common.delete")}</span>
              </button>
            </article>
          ))}
        </div>
      )}

      {/* Quick Login 6-Digit Code Modal */}
      {showQuickModal ? (
        <div className="fixed inset-0 z-40 grid place-items-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-bolt-card p-6 ring-1 ring-white/[0.1] shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-bolt-accent/15 text-bolt-accent">
                  <KeyRound className="size-5" />
                </span>
                <div>
                  <h2 className="text-base font-semibold text-zinc-100">
                    {t("accounts.quick_login")}
                  </h2>
                  <p className="mt-0.5 text-xs text-zinc-400">
                    {t("accounts.quick_login_hint")}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowQuickModal(false)}
                aria-label={t("common.close")}
                className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-100"
              >
                <X className="size-4" />
              </button>
            </div>

            {startingQuick && !quickSession ? (
              <div className="my-8 flex items-center justify-center gap-2 text-xs text-zinc-400">
                <RefreshCw className="size-4 animate-spin text-bolt-accent" />
                <span>{t("common.loading")}</span>
              </div>
            ) : quickSession ? (
              <div className="mt-5 space-y-4">
                <div className="flex items-center justify-between rounded-2xl bg-bolt-bg/80 px-5 py-4 ring-1 ring-white/[0.06]">
                  <div>
                    <p className="text-[11px] font-medium text-zinc-500">
                      {t("accounts.code")}
                    </p>
                    <p className="mt-0.5 font-mono text-3xl font-bold tracking-[0.28em] text-bolt-accent">
                      {quickSession.code}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-mono text-xs ${
                        quickExpired
                          ? "bg-rose-500/15 text-rose-300"
                          : "bg-white/[0.06] text-zinc-300"
                      }`}
                    >
                      <Clock className="size-3" />
                      {formatCountdown(remainingMs)}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyCode(quickSession.code)}
                      aria-label={t("common.copied")}
                      className="rounded-xl bg-white/[0.06] p-2.5 text-zinc-300 transition-colors hover:bg-white/[0.12] hover:text-bolt-accent"
                    >
                      <Copy className="size-4" />
                    </button>
                  </div>
                </div>

                {quickExpired ? (
                  <p className="text-xs text-rose-400">
                    {t("errors.QUICK_LOGIN_EXPIRED")}
                  </p>
                ) : null}

                <div className="flex items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={pollingQuick || quickExpired}
                    onClick={() => void handlePollQuickLogin()}
                    className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-bolt-accent px-4 py-2.5 text-xs font-semibold text-zinc-950 transition-all hover:bg-bolt-accent-hover active:scale-[0.98] disabled:opacity-45"
                  >
                    <RefreshCw
                      className={`size-3.5 ${pollingQuick ? "animate-spin" : ""}`}
                    />
                    {t("accounts.poll")}
                  </button>
                  <button
                    type="button"
                    disabled={startingQuick}
                    onClick={() => void handleStartQuickLogin()}
                    className="rounded-xl bg-white/[0.06] px-4 py-2.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.1] hover:text-zinc-50"
                  >
                    {t("common.retry")}
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
