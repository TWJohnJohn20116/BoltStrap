import {
  CheckCircle2,
  Clock,
  Copy,
  Globe,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  Trash2,
  UserPlus,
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
  const toast = useToast();

  const [accounts, setAccounts] = useState<AccountInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [webviewLoading, setWebviewLoading] = useState(false);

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
      toast.showAppError(err);
    } finally {
      setLoading(false);
    }
  }, [toast]);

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
      toast.success(`${added.displayName} (@${added.username})`);
      await loadAccounts();
    } catch (err) {
      toast.showAppError(err);
    } finally {
      setWebviewLoading(false);
    }
  };

  const handleStartQuickLogin = async () => {
    setStartingQuick(true);
    try {
      const session = await ipc.startQuickLogin();
      setQuickSession(session);
      setNowMs(Date.now());
    } catch (err) {
      toast.showAppError(err);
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
        toast.success(`${account.displayName} (@${account.username})`);
        await loadAccounts();
      } else {
        toast.info(t("accounts.quick_login_hint"));
      }
    } catch (err) {
      toast.showAppError(err);
    } finally {
      setPollingQuick(false);
    }
  };

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      toast.success(t("common.copied"));
    } catch (err) {
      toast.showAppError(err);
    }
  };

  const handleRemove = async (userId: string) => {
    setRemovingId(userId);
    try {
      await ipc.removeAccount(userId);
      setAccounts((prev) => prev.filter((item) => item.userId !== userId));
      toast.success(t("accounts.remove"));
    } catch (err) {
      toast.showAppError(err);
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">
          {t("accounts.title")}
        </h1>
        <button
          type="button"
          onClick={() => void loadAccounts()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg border border-bolt-border bg-bolt-card px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-600 hover:text-zinc-100 disabled:opacity-50"
        >
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          {t("common.refresh")}
        </button>
      </header>

      {/* Add Account Dual-Mode Section */}
      <section className="rounded-2xl border border-bolt-border bg-bolt-card p-5">
        <div className="mb-4 flex items-center gap-2">
          <UserPlus className="size-4 text-bolt-accent" />
          <h2 className="text-sm font-semibold text-zinc-200">
            {t("accounts.add_account")}
          </h2>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {/* WebView Login */}
          <div className="flex flex-col justify-between rounded-xl border border-bolt-border bg-bolt-surface p-4">
            <div className="flex items-start gap-3">
              <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-bolt-accent/15 text-bolt-accent">
                <Globe className="size-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-zinc-100">
                  {t("accounts.webview_login")}
                </h3>
                <p className="mt-1 text-xs text-zinc-400">
                  WebView · DPAPI
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={webviewLoading}
              onClick={() => void handleWebviewLogin()}
              className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-bolt-accent px-4 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-bolt-accent-hover disabled:opacity-50"
            >
              {webviewLoading ? (
                <RefreshCw className="size-4 animate-spin" />
              ) : (
                <Globe className="size-4" />
              )}
              {webviewLoading ? t("common.loading") : t("accounts.webview_login")}
            </button>
          </div>

          {/* Quick Login 6-digit Code */}
          <div className="flex flex-col justify-between rounded-xl border border-bolt-border bg-bolt-surface p-4">
            <div className="flex items-start gap-3">
              <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-bolt-accent/15 text-bolt-accent">
                <KeyRound className="size-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-semibold text-zinc-100">
                  {t("accounts.quick_login")}
                </h3>
                <p className="mt-1 text-xs text-zinc-400">
                  {t("accounts.quick_login_hint")}
                </p>
              </div>
            </div>

            {quickSession ? (
              <div className="mt-4 space-y-3">
                <div className="flex items-center justify-between rounded-xl border border-bolt-border bg-bolt-bg px-4 py-3">
                  <div>
                    <p className="text-[11px] text-zinc-500">{t("accounts.code")}</p>
                    <p className="font-mono text-2xl font-bold tracking-[0.25em] text-bolt-accent">
                      {quickSession.code}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-mono text-xs ${
                        quickExpired
                          ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
                          : "border-bolt-border bg-bolt-surface text-zinc-300"
                      }`}
                    >
                      <Clock className="size-3" />
                      {formatCountdown(remainingMs)}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyCode(quickSession.code)}
                      aria-label={t("common.copied")}
                      className="rounded-lg border border-bolt-border bg-bolt-card p-2 text-zinc-300 transition-colors hover:text-bolt-accent"
                    >
                      <Copy className="size-3.5" />
                    </button>
                  </div>
                </div>

                {quickExpired ? (
                  <p className="text-xs text-rose-400">
                    {t("errors.QUICK_LOGIN_EXPIRED")}
                  </p>
                ) : null}

                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={pollingQuick || quickExpired}
                    onClick={() => void handlePollQuickLogin()}
                    className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-bolt-accent px-3 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-bolt-accent-hover disabled:opacity-50"
                  >
                    <RefreshCw className={`size-3.5 ${pollingQuick ? "animate-spin" : ""}`} />
                    {t("accounts.poll")}
                  </button>
                  <button
                    type="button"
                    disabled={startingQuick}
                    onClick={() => void handleStartQuickLogin()}
                    className="rounded-xl border border-bolt-border bg-bolt-card px-3 py-2 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-600 hover:text-zinc-100"
                  >
                    {t("common.retry")}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={startingQuick}
                onClick={() => void handleStartQuickLogin()}
                className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-bolt-border bg-bolt-card px-4 py-2.5 text-sm font-medium text-zinc-200 transition-colors hover:border-bolt-accent/60 hover:text-bolt-accent disabled:opacity-50"
              >
                {startingQuick ? (
                  <RefreshCw className="size-4 animate-spin" />
                ) : (
                  <KeyRound className="size-4" />
                )}
                {startingQuick ? t("common.loading") : t("accounts.quick_login")}
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Stored Accounts List */}
      <section className="rounded-2xl border border-bolt-border bg-bolt-card p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-200">
            {t("home.accounts")} ({accounts.length})
          </h2>
        </div>

        {accounts.length === 0 ? (
          <div className="rounded-xl border border-dashed border-bolt-border bg-bolt-surface/50 px-5 py-10 text-center text-sm text-zinc-400">
            {t("accounts.empty")}
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {accounts.map((acc) => (
              <article
                key={acc.userId}
                className="flex items-center gap-4 rounded-xl border border-bolt-border bg-bolt-surface p-4"
              >
                {acc.avatarUrl ? (
                  <img
                    src={acc.avatarUrl}
                    alt={acc.displayName}
                    className="size-12 shrink-0 rounded-full border border-bolt-border object-cover"
                  />
                ) : (
                  <div className="grid size-12 shrink-0 place-items-center rounded-full border border-bolt-border bg-bolt-card text-sm font-bold text-bolt-accent">
                    {acc.displayName.slice(0, 2).toUpperCase()}
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="truncate text-sm font-semibold text-zinc-100">
                      {acc.displayName}
                    </h3>
                    {acc.isValid ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                        <CheckCircle2 className="size-3" />
                        {t("common.enabled")}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium text-rose-300">
                        <ShieldAlert className="size-3" />
                        {t("accounts.invalid")}
                      </span>
                    )}
                  </div>
                  <p className="truncate text-xs text-zinc-400">@{acc.username}</p>
                  <p className="mt-1 text-[11px] text-zinc-500">
                    {t("accounts.last_used")}: {formatTimestamp(acc.lastUsedTs)}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={removingId === acc.userId}
                  onClick={() => void handleRemove(acc.userId)}
                  title={t("accounts.remove")}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-bolt-border bg-bolt-card px-2.5 py-1.5 text-xs text-zinc-400 transition-colors hover:border-rose-500/50 hover:text-rose-300 disabled:opacity-50"
                >
                  <Trash2 className="size-3.5" />
                  <span className="hidden sm:inline">{t("accounts.remove")}</span>
                </button>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
