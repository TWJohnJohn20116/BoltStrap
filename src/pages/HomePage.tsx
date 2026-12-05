import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Layers,
  Play,
  RefreshCw,
  Shield,
  ShieldAlert,
  Users,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { useToast } from "@/components/ToastProvider";
import {
  ipc,
  type AccountInfo,
  type ActiveGameSession,
  type RecentGame,
  type SystemHealth,
} from "@/lib/ipc";

/**
 * Extract a numeric Roblox PlaceId from either a raw ID or a Roblox game URL.
 * Supports:
 * - "1818"
 * - "https://www.roblox.com/games/1818/Classic-Crossroads"
 * - "https://www.roblox.com/games/start?placeId=1818"
 * - "roblox://experiences/start?placeId=1818"
 */
function extractPlaceId(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return "";
  }
  if (/^\d+$/.test(trimmed)) {
    return trimmed;
  }
  const gamesPathMatch = trimmed.match(/\/games\/(\d+)/i);
  if (gamesPathMatch?.[1]) {
    return gamesPathMatch[1];
  }
  const queryMatch = trimmed.match(/[?&]placeId=(\d+)/i);
  if (queryMatch?.[1]) {
    return queryMatch[1];
  }
  return trimmed;
}

function formatPlaytime(seconds: number): string {
  if (seconds <= 0) {
    return "0m";
  }
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  return `${Math.max(1, minutes)}m`;
}

export default function HomePage() {
  const { t } = useTranslation();
  const toast = useToast();

  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [recentGames, setRecentGames] = useState<RecentGame[]>([]);
  const [accounts, setAccounts] = useState<AccountInfo[]>([]);
  const [focusedSession, setFocusedSession] = useState<ActiveGameSession | null>(null);
  const [loading, setLoading] = useState(true);

  const [placeInput, setPlaceInput] = useState("");
  const [jobIdInput, setJobIdInput] = useState("");
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [launching, setLaunching] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [healthRes, recentRes, accountsRes, sessionRes] = await Promise.all([
        ipc.getSystemHealth(),
        ipc.getRecentGames(),
        ipc.listAccounts(),
        ipc.getFocusedSession().catch(() => null),
      ]);
      setHealth(healthRes);
      setRecentGames(recentRes);
      setAccounts(accountsRes);
      setFocusedSession(sessionRes);

      setSelectedAccountIds((prev) => {
        const validExisting = prev.filter((id) =>
          accountsRes.some((acc) => acc.userId === id),
        );
        if (validExisting.length > 0) {
          return validExisting;
        }
        const firstValid = accountsRes.find((acc) => acc.isValid) ?? accountsRes[0];
        return firstValid ? [firstValid.userId] : [];
      });
    } catch (err) {
      toast.showAppError(err);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const parsedPlaceId = extractPlaceId(placeInput);

  const handlePlaceChange = (value: string) => {
    const extracted = extractPlaceId(value);
    // If user pasted a URL that yields a clean numeric PlaceId, auto-extract it.
    if (value.includes("://") && /^\d+$/.test(extracted)) {
      setPlaceInput(extracted);
      const jobMatch = value.match(/[?&](?:gameInstanceId|jobId)=([a-zA-Z0-9-]+)/i);
      if (jobMatch?.[1] && !jobIdInput.trim()) {
        setJobIdInput(jobMatch[1]);
      }
      return;
    }
    setPlaceInput(value);
  };

  const toggleAccountSelection = (userId: string) => {
    setSelectedAccountIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId],
    );
  };

  const handleLaunch = async (
    targetPlaceId: string,
    targetJobId: string | null,
    safeMode: boolean,
  ) => {
    const cleanPlaceId = extractPlaceId(targetPlaceId);
    if (!/^\d+$/.test(cleanPlaceId)) {
      toast.error(t("profiles.place_id"));
      return;
    }
    if (selectedAccountIds.length === 0) {
      toast.error(t("accounts.empty"));
      return;
    }

    setLaunching(true);
    try {
      const pids = await ipc.launchGame({
        placeId: cleanPlaceId,
        jobId: targetJobId?.trim() ? targetJobId.trim() : null,
        accountIds: selectedAccountIds,
        safeMode,
      });
      toast.success(
        `${t("launch.stage_ready")} (PID: ${pids.join(", ")})`,
      );
      await loadData();
    } catch (err) {
      toast.showAppError(err);
    } finally {
      setLaunching(false);
    }
  };

  const handleCopyText = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(t("common.copied"));
    } catch (err) {
      toast.showAppError(err);
    }
  };

  return (
    <div className="space-y-6">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">
          {t("home.title")}
        </h1>
        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg border border-bolt-border bg-bolt-card px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-600 hover:text-zinc-100 disabled:opacity-50"
        >
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          {t("common.refresh")}
        </button>
      </header>

      {/* System Health Card */}
      <section className="rounded-2xl border border-bolt-border bg-bolt-card p-5">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="size-4 text-bolt-accent" />
            <h2 className="text-sm font-semibold text-zinc-200">
              {t("home.system_health")}
            </h2>
          </div>
          {health ? (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                health.protocolHandlerOk
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : "border-amber-500/30 bg-amber-500/10 text-amber-300"
              }`}
            >
              {health.protocolHandlerOk ? (
                <CheckCircle2 className="size-3.5" />
              ) : (
                <AlertTriangle className="size-3.5" />
              )}
              {health.protocolHandlerOk
                ? t("home.protocol_ok")
                : t("home.protocol_missing")}
            </span>
          ) : (
            <span className="text-xs text-zinc-500">{t("common.loading")}</span>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-bolt-border bg-bolt-surface p-3.5">
            <p className="text-xs text-zinc-400">{t("home.roblox_version")}</p>
            <p className="mt-1.5 truncate font-mono text-sm font-semibold text-zinc-100">
              {health?.robloxVersion ?? "—"}
            </p>
            {health?.updateAvailable ? (
              <span className="mt-1 inline-block rounded bg-bolt-accent/15 px-1.5 py-0.5 text-[11px] font-medium text-bolt-accent">
                {t("home.update_available")}
              </span>
            ) : null}
          </div>

          <div className="rounded-xl border border-bolt-border bg-bolt-surface p-3.5">
            <p className="flex items-center gap-1.5 text-xs text-zinc-400">
              <Zap className="size-3.5 text-bolt-accent" />
              {t("home.locked_fps")}
            </p>
            <p
              className={`mt-1.5 text-xl font-bold ${
                (health?.lockedFpsIssues ?? 0) > 0 ? "text-amber-400" : "text-emerald-400"
              }`}
            >
              {health?.lockedFpsIssues ?? 0}
            </p>
          </div>

          <div className="rounded-xl border border-bolt-border bg-bolt-surface p-3.5">
            <p className="flex items-center gap-1.5 text-xs text-zinc-400">
              <Layers className="size-3.5 text-bolt-accent" />
              {t("home.mod_conflicts")}
            </p>
            <p
              className={`mt-1.5 text-xl font-bold ${
                (health?.modConflictCount ?? 0) > 0 ? "text-amber-400" : "text-emerald-400"
              }`}
            >
              {health?.modConflictCount ?? 0}
            </p>
          </div>

          <div className="rounded-xl border border-bolt-border bg-bolt-surface p-3.5">
            <p className="flex items-center gap-1.5 text-xs text-zinc-400">
              <Users className="size-3.5 text-bolt-accent" />
              {t("home.accounts")}
            </p>
            <p className="mt-1.5 text-xl font-bold text-zinc-100">
              {health?.accountsCount ?? accounts.length}
            </p>
          </div>
        </div>
      </section>

      {/* Quick Launch Bar */}
      <section className="rounded-2xl border border-bolt-border bg-bolt-card p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-200">{t("home.launch")}</h2>
          {focusedSession?.jobId ? (
            <button
              type="button"
              onClick={() => void handleCopyText(focusedSession.jobId!)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-bolt-border bg-bolt-surface px-2.5 py-1 text-xs text-zinc-300 transition-colors hover:border-bolt-accent/60 hover:text-bolt-accent"
            >
              <Copy className="size-3" />
              {t("home.copy_job_id")}
            </button>
          ) : null}
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <div>
            <label
              htmlFor="quick-place-id"
              className="mb-1.5 block text-xs font-medium text-zinc-400"
            >
              {t("profiles.place_id")}
            </label>
            <input
              id="quick-place-id"
              type="text"
              value={placeInput}
              onChange={(e) => handlePlaceChange(e.target.value)}
              placeholder="1818 / https://www.roblox.com/games/..."
              className="w-full rounded-xl border border-bolt-border bg-bolt-surface px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-bolt-accent focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="quick-job-id"
              className="mb-1.5 block text-xs font-medium text-zinc-400"
            >
              {t("home.job_id")}
            </label>
            <input
              id="quick-job-id"
              type="text"
              value={jobIdInput}
              onChange={(e) => setJobIdInput(e.target.value)}
              placeholder="UUID (optional)"
              className="w-full rounded-xl border border-bolt-border bg-bolt-surface px-3.5 py-2.5 font-mono text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-bolt-accent focus:outline-none"
            />
          </div>
        </div>

        {/* Account Multi-Select */}
        <div className="mt-4">
          <p className="mb-2 text-xs font-medium text-zinc-400">
            {t("picker.title")} ({selectedAccountIds.length})
          </p>
          {accounts.length === 0 ? (
            <p className="rounded-xl border border-dashed border-bolt-border bg-bolt-surface/60 px-4 py-3 text-xs text-zinc-500">
              {t("accounts.empty")}
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {accounts.map((acc) => {
                const selected = selectedAccountIds.includes(acc.userId);
                return (
                  <button
                    key={acc.userId}
                    type="button"
                    onClick={() => toggleAccountSelection(acc.userId)}
                    className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition-colors ${
                      selected
                        ? "border-bolt-accent bg-bolt-accent/15 text-bolt-accent"
                        : "border-bolt-border bg-bolt-surface text-zinc-300 hover:border-zinc-600"
                    }`}
                  >
                    <span
                      className={`grid size-4 place-items-center rounded border ${
                        selected
                          ? "border-bolt-accent bg-bolt-accent text-zinc-950"
                          : "border-zinc-600"
                      }`}
                    >
                      {selected ? <Check className="size-3 stroke-[3]" /> : null}
                    </span>
                    <span>{acc.displayName}</span>
                    <span className="text-zinc-500">@{acc.username}</span>
                    {!acc.isValid ? (
                      <ShieldAlert className="size-3.5 text-rose-400" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={launching || !/^\d+$/.test(parsedPlaceId) || selectedAccountIds.length === 0}
            onClick={() => void handleLaunch(parsedPlaceId, jobIdInput, false)}
            className="inline-flex items-center gap-2 rounded-xl bg-bolt-accent px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-bolt-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Play className="size-4 fill-current" />
            {launching
              ? t("home.launching")
              : selectedAccountIds.length > 1
                ? t("picker.launch_selected", { count: selectedAccountIds.length })
                : t("home.launch")}
          </button>

          <button
            type="button"
            disabled={launching || !/^\d+$/.test(parsedPlaceId) || selectedAccountIds.length === 0}
            onClick={() => void handleLaunch(parsedPlaceId, jobIdInput, true)}
            className="inline-flex items-center gap-2 rounded-xl border border-bolt-border bg-bolt-surface px-4 py-2.5 text-sm font-medium text-zinc-200 transition-colors hover:border-bolt-accent/60 hover:text-bolt-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Shield className="size-4" />
            {t("home.safe_mode")}
          </button>
        </div>
      </section>

      {/* Recently Played */}
      <section className="rounded-2xl border border-bolt-border bg-bolt-card p-5">
        <h2 className="mb-4 text-sm font-semibold text-zinc-200">{t("home.recent")}</h2>

        {recentGames.length === 0 ? (
          <div className="rounded-xl border border-dashed border-bolt-border bg-bolt-surface/50 px-5 py-8 text-center text-sm text-zinc-400">
            {t("home.no_recent")}
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {recentGames.map((game) => {
              const matchingJobId =
                focusedSession?.placeId === game.placeId
                  ? focusedSession.jobId
                  : null;
              const copyTarget = matchingJobId ?? (jobIdInput.trim() || game.placeId);

              return (
                <article
                  key={game.placeId}
                  className="flex items-center gap-3.5 rounded-xl border border-bolt-border bg-bolt-surface p-3.5 transition-colors hover:border-zinc-700"
                >
                  {game.iconUrl ? (
                    <img
                      src={game.iconUrl}
                      alt={game.name}
                      className="size-12 shrink-0 rounded-lg border border-bolt-border object-cover"
                    />
                  ) : (
                    <div className="grid size-12 shrink-0 place-items-center rounded-lg border border-bolt-border bg-bolt-card font-mono text-xs font-semibold text-bolt-accent">
                      RBLX
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-sm font-semibold text-zinc-100">
                      {game.name}
                    </h3>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-zinc-400">
                      <span className="font-mono">#{game.placeId}</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="size-3" />
                        {formatPlaytime(game.playtimeSeconds)}
                      </span>
                      {game.lastAccountUsername ? (
                        <span className="truncate text-zinc-500">
                          @{game.lastAccountUsername}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={launching || selectedAccountIds.length === 0}
                      onClick={() => void handleLaunch(game.placeId, matchingJobId, false)}
                      title={t("home.launch")}
                      className="inline-flex items-center gap-1 rounded-lg bg-bolt-accent px-3 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-bolt-accent-hover disabled:opacity-50"
                    >
                      <Play className="size-3.5 fill-current" />
                      {t("home.launch")}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyText(copyTarget)}
                      title={t("home.copy_job_id")}
                      aria-label={t("home.copy_job_id")}
                      className="rounded-lg border border-bolt-border bg-bolt-card p-1.5 text-zinc-400 transition-colors hover:border-zinc-600 hover:text-zinc-100"
                    >
                      <Copy className="size-3.5" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
