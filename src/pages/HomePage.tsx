import {
  AlertTriangle,
  Check,
  ChevronDown,
  Clock,
  Copy,
  Layers,
  Play,
  RefreshCw,
  Rocket,
  Search,
  Shield,
  ShieldAlert,
  Users,
  X,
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
import type { TabKey } from "@/windows/MainWindow";

interface HomePageProps {
  onNavigate?: (tab: TabKey) => void;
}

/**
 * Extract a numeric Roblox PlaceId from either a raw ID or a Roblox game URL.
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

const COVER_GRADIENTS = [
  "from-amber-950/80 via-[#1f1d28] to-[#13161e]",
  "from-sky-950/80 via-[#1a2230] to-[#12161f]",
  "from-emerald-950/80 via-[#182424] to-[#12171c]",
  "from-indigo-950/80 via-[#1d1e30] to-[#13151f]",
  "from-rose-950/75 via-[#261b24] to-[#15141c]",
  "from-violet-950/80 via-[#221c2e] to-[#14151e]",
] as const;

function hashPlaceId(placeId: string): number {
  let hash = 0;
  for (let i = 0; i < placeId.length; i += 1) {
    hash = (hash * 31 + placeId.charCodeAt(i)) >>> 0;
  }
  return hash;
}

function coverGradientFor(placeId: string): string {
  const index = hashPlaceId(placeId) % COVER_GRADIENTS.length;
  return COVER_GRADIENTS[index] ?? COVER_GRADIENTS[0];
}

export default function HomePage({ onNavigate }: HomePageProps) {
  const { t } = useTranslation();
  const { error, showAppError, success } = useToast();

  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [recentGames, setRecentGames] = useState<RecentGame[]>([]);
  const [accounts, setAccounts] = useState<AccountInfo[]>([]);
  const [focusedSession, setFocusedSession] = useState<ActiveGameSession | null>(null);
  const [loading, setLoading] = useState(true);

  const [placeInput, setPlaceInput] = useState("");
  const [jobIdInput, setJobIdInput] = useState("");
  const [showJobId, setShowJobId] = useState(false);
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
      showAppError(err);
    } finally {
      setLoading(false);
    }
  }, [showAppError]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const parsedPlaceId = extractPlaceId(placeInput);
  const canLaunch =
    !launching && /^\d+$/.test(parsedPlaceId) && selectedAccountIds.length > 0;

  const handlePlaceChange = (value: string) => {
    const extracted = extractPlaceId(value);
    if (value.includes("://") && /^\d+$/.test(extracted)) {
      setPlaceInput(extracted);
      const jobMatch = value.match(/[?&](?:gameInstanceId|jobId)=([a-zA-Z0-9-]+)/i);
      if (jobMatch?.[1] && !jobIdInput.trim()) {
        setJobIdInput(jobMatch[1]);
        setShowJobId(true);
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
      error(t("profiles.place_id"));
      return;
    }
    if (selectedAccountIds.length === 0) {
      error(t("accounts.empty"));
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
      success(`${t("launch.stage_ready")} (PID: ${pids.join(", ")})`);
      await loadData();
    } catch (err) {
      showAppError(err);
    } finally {
      setLaunching(false);
    }
  };

  const handleCopyText = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      success(t("common.copied"));
    } catch (err) {
      showAppError(err);
    }
  };

  const lockedFpsIssues = health?.lockedFpsIssues ?? 0;
  const modConflictCount = health?.modConflictCount ?? 0;

  return (
    <div className="space-y-6 pb-6">
      {/* Hero Launch Card */}
      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-bolt-card via-bolt-card to-[#171a23] p-6 ring-1 ring-white/[0.07] shadow-2xl shadow-black/25">
        {/* Soft top-right amber ambient glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-20 size-80 rounded-full bg-[radial-gradient(circle,rgba(245,158,11,0.24)_0%,rgba(245,158,11,0.08)_42%,transparent_72%)] blur-2xl"
        />

        <div className="relative z-10 space-y-5">
          {/* Place URL / ID Glass Input + Optional JobId Expander */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 rounded-xl bg-bolt-bg/70 px-4 py-3 ring-1 ring-white/[0.08] backdrop-blur-md transition-all focus-within:ring-bolt-accent/60">
              <Search className="size-4 shrink-0 text-zinc-500" />
              <input
                id="quick-place-id"
                type="text"
                value={placeInput}
                onChange={(e) => handlePlaceChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && canLaunch) {
                    void handleLaunch(parsedPlaceId, jobIdInput, false);
                  }
                }}
                placeholder={`${t("profiles.place_id")} · https://www.roblox.com/games/...`}
                aria-label={t("profiles.place_id")}
                className="min-w-0 flex-1 bg-transparent text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
              />

              {placeInput ? (
                <button
                  type="button"
                  onClick={() => setPlaceInput("")}
                  aria-label={t("common.close")}
                  className="rounded-lg p-1 text-zinc-500 transition-colors hover:bg-white/[0.07] hover:text-zinc-200"
                >
                  <X className="size-3.5" />
                </button>
              ) : null}

              <button
                type="button"
                onClick={() => setShowJobId((prev) => !prev)}
                aria-expanded={showJobId}
                className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                  showJobId || jobIdInput.trim()
                    ? "bg-bolt-accent/15 text-bolt-accent"
                    : "bg-white/[0.05] text-zinc-400 hover:bg-white/[0.09] hover:text-zinc-200"
                }`}
              >
                <span>{t("home.job_id")}</span>
                <ChevronDown
                  className={`size-3.5 transition-transform duration-150 ${
                    showJobId ? "rotate-180" : ""
                  }`}
                />
              </button>
            </div>

            {showJobId ? (
              <div className="flex items-center gap-2 rounded-xl bg-bolt-bg/55 px-4 py-2.5 ring-1 ring-white/[0.06] focus-within:ring-bolt-accent/50">
                <span className="shrink-0 text-xs font-medium text-zinc-500">
                  {t("home.job_id")}
                </span>
                <input
                  id="quick-job-id"
                  type="text"
                  value={jobIdInput}
                  onChange={(e) => setJobIdInput(e.target.value)}
                  placeholder="UUID"
                  className="min-w-0 flex-1 bg-transparent font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
                />
                {jobIdInput ? (
                  <button
                    type="button"
                    onClick={() => setJobIdInput("")}
                    aria-label={t("common.close")}
                    className="rounded-md p-1 text-zinc-500 hover:text-zinc-200"
                  >
                    <X className="size-3" />
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Bottom Row: Account Avatar Capsules (Left) + Launch Actions (Right) */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {accounts.length === 0 ? (
                <button
                  type="button"
                  onClick={() => onNavigate?.("accounts")}
                  className="inline-flex items-center gap-2 rounded-full bg-white/[0.05] px-3.5 py-2 text-xs font-medium text-zinc-400 ring-1 ring-white/[0.06] transition-colors hover:bg-white/[0.09] hover:text-zinc-200"
                >
                  <Users className="size-3.5 text-bolt-accent" />
                  <span>{t("accounts.empty")}</span>
                </button>
              ) : (
                accounts.map((acc) => {
                  const selected = selectedAccountIds.includes(acc.userId);
                  return (
                    <button
                      key={acc.userId}
                      type="button"
                      onClick={() => toggleAccountSelection(acc.userId)}
                      title={`${acc.displayName} (@${acc.username})`}
                      className={`group inline-flex items-center gap-2 rounded-full py-1 pr-3 pl-1 text-xs font-medium transition-all active:scale-[0.98] ${
                        selected
                          ? "bg-bolt-accent/15 text-zinc-100 ring-1 ring-bolt-accent/70 shadow-sm shadow-bolt-accent/15"
                          : "bg-white/[0.04] text-zinc-400 ring-1 ring-white/[0.06] hover:bg-white/[0.08] hover:text-zinc-200"
                      }`}
                    >
                      <span className="relative inline-block size-8 shrink-0">
                        {acc.avatarUrl ? (
                          <img
                            src={acc.avatarUrl}
                            alt={acc.displayName}
                            className="size-8 rounded-full object-cover"
                          />
                        ) : (
                          <span className="grid size-8 place-items-center rounded-full bg-bolt-surface text-[11px] font-bold text-bolt-accent">
                            {acc.displayName.slice(0, 2).toUpperCase()}
                          </span>
                        )}
                        {selected ? (
                          <span className="absolute -right-0.5 -bottom-0.5 grid size-3.5 place-items-center rounded-full bg-bolt-accent text-zinc-950 ring-2 ring-bolt-card">
                            <Check className="size-2.5 stroke-[3]" />
                          </span>
                        ) : null}
                        {!acc.isValid ? (
                          <span
                            title={t("accounts.invalid")}
                            className="absolute -top-0.5 -right-0.5 grid size-3.5 place-items-center rounded-full bg-rose-500 text-white ring-2 ring-bolt-card"
                          >
                            <ShieldAlert className="size-2.5" />
                          </span>
                        ) : null}
                      </span>
                      <span className="max-w-[110px] truncate">{acc.displayName}</span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {focusedSession?.jobId ? (
                <button
                  type="button"
                  onClick={() => void handleCopyText(focusedSession.jobId!)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.05] px-3.5 py-2.5 text-xs font-medium text-zinc-300 ring-1 ring-white/[0.07] transition-all hover:bg-white/[0.09] hover:text-zinc-100 active:scale-[0.98]"
                >
                  <Copy className="size-3.5" />
                  <span>{t("home.copy_job_id")}</span>
                </button>
              ) : null}

              <button
                type="button"
                disabled={!canLaunch}
                onClick={() => void handleLaunch(parsedPlaceId, jobIdInput, false)}
                className="inline-flex items-center gap-2 rounded-full bg-bolt-accent px-6 py-2.5 text-sm font-semibold text-zinc-950 shadow-lg shadow-bolt-accent/25 transition-all hover:bg-bolt-accent-hover active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none"
              >
                <Rocket className="size-4" />
                <span>
                  {launching
                    ? t("home.launching")
                    : selectedAccountIds.length > 1
                      ? t("picker.launch_selected", {
                          count: selectedAccountIds.length,
                        })
                      : t("home.launch")}
                </span>
              </button>

              <button
                type="button"
                disabled={!canLaunch}
                onClick={() => void handleLaunch(parsedPlaceId, jobIdInput, true)}
                className="inline-flex items-center gap-2 rounded-full bg-white/[0.06] px-4 py-2.5 text-sm font-medium text-zinc-200 ring-1 ring-white/[0.08] transition-all hover:bg-white/[0.11] hover:text-zinc-50 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Shield className="size-4 text-zinc-400" />
                <span>{t("home.safe_mode")}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Compact Single-Row System Status Capsule Bar */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-bolt-surface px-4 py-2.5 ring-1 ring-white/[0.06]">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Protocol Status */}
          <div className="inline-flex items-center gap-2 text-xs">
            <span
              className={`size-2 rounded-full ${
                health
                  ? health.protocolHandlerOk
                    ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]"
                    : "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.75)]"
                  : "bg-zinc-600"
              }`}
            />
            <span className="font-medium text-zinc-300">
              {health
                ? health.protocolHandlerOk
                  ? t("home.protocol_ok")
                  : t("home.protocol_missing")
                : t("common.loading")}
            </span>
          </div>

          {/* Conditional Amber Warning Pills */}
          {lockedFpsIssues > 0 ? (
            <button
              type="button"
              onClick={() => onNavigate?.("engine")}
              className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-300 ring-1 ring-amber-500/30 transition-colors hover:bg-amber-500/25"
            >
              <Zap className="size-3" />
              <span>
                {t("home.locked_fps")} ({lockedFpsIssues})
              </span>
            </button>
          ) : null}

          {modConflictCount > 0 ? (
            <button
              type="button"
              onClick={() => onNavigate?.("mods")}
              className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-300 ring-1 ring-amber-500/30 transition-colors hover:bg-amber-500/25"
            >
              <Layers className="size-3" />
              <span>
                {t("home.mod_conflicts")} ({modConflictCount})
              </span>
            </button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-400">
          {/* Roblox Version */}
          <div className="inline-flex items-center gap-1.5">
            <span className="text-zinc-500">{t("home.roblox_version")}:</span>
            <span className="font-mono text-zinc-200">
              {health?.robloxVersion ?? "—"}
            </span>
            {health?.updateAvailable ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-bolt-accent/15 px-2 py-0.5 text-[11px] font-medium text-bolt-accent">
                <AlertTriangle className="size-3" />
                {t("home.update_available")}
              </span>
            ) : null}
          </div>

          <span className="h-3.5 w-px bg-white/[0.08]" aria-hidden="true" />

          {/* Stored Accounts Pill */}
          <button
            type="button"
            onClick={() => onNavigate?.("accounts")}
            className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.04] px-2.5 py-0.5 text-zinc-300 transition-colors hover:bg-white/[0.08] hover:text-zinc-100"
          >
            <Users className="size-3 text-zinc-400" />
            <span>
              {t("home.accounts")}:{" "}
              <strong className="font-semibold text-zinc-100">
                {health?.accountsCount ?? accounts.length}
              </strong>
            </span>
          </button>

          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            title={t("common.refresh")}
            aria-label={t("common.refresh")}
            className="rounded-lg p-1 text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-100 disabled:opacity-40"
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </section>

      {/* Recently Played Cover Grid */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold tracking-tight text-zinc-100">
            {t("home.recent")}
          </h2>
          {recentGames.length > 0 ? (
            <span className="font-mono text-xs text-zinc-500">
              {recentGames.length}
            </span>
          ) : null}
        </div>

        {recentGames.length === 0 ? (
          <div className="rounded-2xl bg-bolt-surface/65 px-6 py-14 text-center ring-1 ring-white/[0.05]">
            <p className="text-sm text-zinc-400">{t("home.no_recent")}</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {recentGames.map((game) => {
              const matchingJobId =
                focusedSession?.placeId === game.placeId
                  ? focusedSession.jobId
                  : null;
              const copyTarget = matchingJobId ?? (jobIdInput.trim() || game.placeId);
              const initialLetter =
                game.name.trim().charAt(0).toUpperCase() || "R";

              return (
                <article
                  key={game.placeId}
                  className="group overflow-hidden rounded-2xl bg-bolt-card ring-1 ring-white/[0.06] transition-all duration-200 hover:-translate-y-0.5 hover:bg-bolt-card-hover hover:ring-white/[0.12] hover:shadow-xl hover:shadow-black/30"
                >
                  {/* 16:9 Cover Visual */}
                  <div className="relative aspect-video w-full overflow-hidden bg-bolt-surface">
                    {game.iconUrl ? (
                      <img
                        src={game.iconUrl}
                        alt={game.name}
                        className="size-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <div
                        className={`relative flex size-full items-center justify-center bg-gradient-to-br ${coverGradientFor(game.placeId)}`}
                      >
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 opacity-20"
                          style={{
                            backgroundImage:
                              "radial-gradient(rgba(255,255,255,0.22) 1px, transparent 1px)",
                            backgroundSize: "16px 16px",
                          }}
                        />
                        <span className="select-none text-6xl font-black tracking-tighter text-white/[0.12] transition-transform duration-300 group-hover:scale-110">
                          {initialLetter}
                        </span>
                      </div>
                    )}

                    {/* Bottom readability scrim */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-gradient-to-t from-bolt-card via-black/15 to-transparent opacity-80"
                    />

                    {/* Subtle PlaceId badge on hover */}
                    <span className="pointer-events-none absolute top-2.5 left-2.5 rounded-full bg-black/50 px-2 py-0.5 font-mono text-[10px] text-zinc-300 opacity-0 backdrop-blur-sm transition-opacity duration-200 group-hover:opacity-100">
                      #{game.placeId}
                    </span>

                    {/* Hover Play Button Overlay */}
                    <button
                      type="button"
                      disabled={launching || selectedAccountIds.length === 0}
                      onClick={() =>
                        void handleLaunch(game.placeId, matchingJobId, false)
                      }
                      title={t("home.launch")}
                      aria-label={`${t("home.launch")} ${game.name}`}
                      className="absolute inset-0 grid place-items-center bg-black/25 opacity-0 backdrop-blur-[2px] transition-all duration-200 group-hover:opacity-100 focus-visible:opacity-100 disabled:cursor-not-allowed"
                    >
                      <span className="grid size-12 scale-95 place-items-center rounded-full bg-bolt-accent text-zinc-950 shadow-lg shadow-black/40 transition-transform duration-200 group-hover:scale-100 active:scale-95">
                        <Play className="ml-0.5 size-5 fill-current" />
                      </span>
                    </button>
                  </div>

                  {/* Card Footer Info */}
                  <div className="flex items-center justify-between gap-2.5 p-3.5">
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate text-sm font-semibold text-zinc-100">
                        {game.name}
                      </h3>
                      <div className="mt-1 flex items-center gap-2.5 text-xs text-zinc-400">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="size-3 text-zinc-500" />
                          {formatPlaytime(game.playtimeSeconds)}
                        </span>
                        {game.lastAccountUsername ? (
                          <span className="truncate text-zinc-500">
                            @{game.lastAccountUsername}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleCopyText(copyTarget)}
                      title={t("home.copy_job_id")}
                      aria-label={t("home.copy_job_id")}
                      className="shrink-0 rounded-lg bg-white/[0.04] p-2 text-zinc-400 transition-colors hover:bg-white/[0.1] hover:text-zinc-100 active:scale-95"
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
