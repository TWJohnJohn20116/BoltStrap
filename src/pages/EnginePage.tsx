import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Cpu,
  Info,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Stethoscope,
  Wrench,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { useToast } from "@/components/ToastProvider";
import {
  ipc,
  type DiagnosticIssue,
  type FFlagDefinition,
  type GameProfile,
} from "@/lib/ipc";

export default function EnginePage() {
  const { t, i18n } = useTranslation();
  const { showAppError, success } = useToast();

  // Diagnostics state
  const [issues, setIssues] = useState<DiagnosticIssue[]>([]);
  const [hasScanned, setHasScanned] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [fixingId, setFixingId] = useState<string | null>(null);

  // FFlag allowlist state
  const [fflags, setFflags] = useState<FFlagDefinition[]>([]);
  const [syncingFflags, setSyncingFflags] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState<string>("all");
  const [globalProfile, setGlobalProfile] = useState<GameProfile | null>(null);
  const [addingFlag, setAddingFlag] = useState<string | null>(null);

  const loadGlobalProfile = useCallback(async () => {
    try {
      const profiles = await ipc.listProfiles();
      const global = profiles.find((p) => p.placeId === null) ?? null;
      setGlobalProfile(global);
    } catch {
      // Non-fatal here; surface errors on explicit action.
    }
  }, []);

  const handleRunDiagnostics = useCallback(async () => {
    setScanning(true);
    try {
      const result = await ipc.runDiagnostics();
      setIssues(result);
      setHasScanned(true);
    } catch (err) {
      showAppError(err);
    } finally {
      setScanning(false);
    }
  }, [showAppError]);

  const handleSyncFflags = useCallback(async () => {
    setSyncingFflags(true);
    try {
      const list = await ipc.syncFflagAllowlist();
      setFflags(list);
    } catch (err) {
      showAppError(err);
    } finally {
      setSyncingFflags(false);
    }
  }, [showAppError]);

  useEffect(() => {
    void loadGlobalProfile();
    void handleSyncFflags();
  }, [loadGlobalProfile, handleSyncFflags]);

  const handleFixIssue = async (issueId: string) => {
    setFixingId(issueId);
    try {
      await ipc.fixDiagnosticIssue(issueId);
      success(t("engine.fix"));
      await handleRunDiagnostics();
    } catch (err) {
      showAppError(err);
    } finally {
      setFixingId(null);
    }
  };

  const handleAddToGlobalProfile = async (def: FFlagDefinition) => {
    setAddingFlag(def.name);
    try {
      const profiles = await ipc.listProfiles();
      const currentGlobal: GameProfile = profiles.find((p) => p.placeId === null) ?? {
        placeId: null,
        displayName: "Global",
        enabledModIds: null,
        fflags: {},
      };
      const updated: GameProfile = {
        ...currentGlobal,
        fflags: {
          ...currentGlobal.fflags,
          [def.name]: def.defaultValue,
        },
      };
      await ipc.saveProfile(updated);
      setGlobalProfile(updated);
      success(`${def.name} → ${t("profiles.global")}`);
    } catch (err) {
      showAppError(err);
    } finally {
      setAddingFlag(null);
    }
  };

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const item of fflags) {
      if (item.category) {
        set.add(item.category);
      }
    }
    return ["all", ...Array.from(set).sort()];
  }, [fflags]);

  const filteredFflags = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return fflags.filter((item) => {
      if (activeCategory !== "all" && item.category !== activeCategory) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        (item.descriptionEn?.toLowerCase().includes(q) ?? false) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [fflags, searchQuery, activeCategory]);

  return (
    <div className="space-y-8 pb-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-50">
          {t("engine.title")}
        </h1>
      </header>

      {/* Compact Diagnostics Status Banner */}
      <section className="space-y-3">
        {hasScanned && issues.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-emerald-500/[0.08] px-5 py-3.5 ring-1 ring-emerald-500/20">
            <div className="flex items-center gap-2.5 text-sm font-medium text-emerald-300">
              <CheckCircle2 className="size-4 shrink-0" />
              <span>{t("engine.no_issues")}</span>
            </div>

            <button
              type="button"
              disabled={scanning}
              onClick={() => void handleRunDiagnostics()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/15 px-3.5 py-1.5 text-xs font-medium text-emerald-200 transition-colors hover:bg-emerald-500/25 disabled:opacity-50"
            >
              <RefreshCw className={`size-3.5 ${scanning ? "animate-spin" : ""}`} />
              <span>{scanning ? t("common.loading") : t("engine.run")}</span>
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-bolt-card px-5 py-4 ring-1 ring-white/[0.06]">
            <div className="flex items-center gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-bolt-accent/15 text-bolt-accent">
                <Stethoscope className="size-4" />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-zinc-100">
                  {t("engine.diagnostics")}
                </h2>
                {hasScanned && issues.length > 0 ? (
                  <p className="mt-0.5 text-xs text-amber-300">
                    {issues.length}
                  </p>
                ) : null}
              </div>
            </div>

            <button
              type="button"
              disabled={scanning}
              onClick={() => void handleRunDiagnostics()}
              className="inline-flex items-center gap-2 rounded-xl bg-bolt-accent px-4 py-2 text-xs font-semibold text-zinc-950 shadow-sm shadow-bolt-accent/20 transition-all hover:bg-bolt-accent-hover active:scale-[0.98] disabled:opacity-50"
            >
              <RefreshCw className={`size-3.5 ${scanning ? "animate-spin" : ""}`} />
              <span>{scanning ? t("common.loading") : t("engine.run")}</span>
            </button>
          </div>
        )}

        {hasScanned && issues.length > 0 ? (
          <div className="space-y-2.5">
            {issues.map((issue) => {
              const SeverityIcon =
                issue.severity === "error"
                  ? ShieldAlert
                  : issue.severity === "warning"
                    ? AlertTriangle
                    : Info;

              const severityClass =
                issue.severity === "error"
                  ? "bg-rose-500/15 text-rose-300"
                  : issue.severity === "warning"
                    ? "bg-amber-500/15 text-amber-300"
                    : "bg-sky-500/15 text-sky-300";

              return (
                <article
                  key={issue.id}
                  className="flex flex-wrap items-start justify-between gap-4 rounded-2xl bg-bolt-card p-4 ring-1 ring-white/[0.06]"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <span
                      className={`mt-0.5 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium uppercase ${severityClass}`}
                    >
                      <SeverityIcon className="size-3" />
                      {issue.severity}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-zinc-100">
                          {t(issue.titleKey, { defaultValue: issue.id })}
                        </h3>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                            issue.fixable
                              ? "bg-emerald-500/15 text-emerald-300"
                              : "bg-white/[0.07] text-zinc-400"
                          }`}
                        >
                          {issue.fixable
                            ? t("engine.fixable")
                            : t("engine.not_fixable")}
                        </span>
                      </div>
                      {issue.descriptionKey ? (
                        <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                          {t(issue.descriptionKey, { defaultValue: "" })}
                        </p>
                      ) : null}
                      <p className="mt-1 text-xs text-zinc-300">{issue.detail}</p>
                      {issue.relatedPath ? (
                        <p className="mt-1 truncate font-mono text-[11px] text-zinc-500">
                          {issue.relatedPath}
                        </p>
                      ) : null}
                    </div>
                  </div>

                  {issue.fixable ? (
                    <button
                      type="button"
                      disabled={fixingId === issue.id}
                      onClick={() => void handleFixIssue(issue.id)}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-bolt-accent px-4 py-2 text-xs font-semibold text-zinc-950 transition-all hover:bg-bolt-accent-hover active:scale-[0.98] disabled:opacity-50"
                    >
                      <Wrench className="size-3.5" />
                      <span>
                        {fixingId === issue.id ? t("common.loading") : t("engine.fix")}
                      </span>
                    </button>
                  ) : null}
                </article>
              );
            })}
          </div>
        ) : null}
      </section>

      {/* Official Allowlisted FFlags Browser */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Cpu className="size-4 text-bolt-accent" />
            <h2 className="text-base font-semibold tracking-tight text-zinc-100">
              {t("profiles.fflags")}
            </h2>
            <span className="rounded-full bg-white/[0.06] px-2.5 py-0.5 font-mono text-xs text-zinc-400">
              {filteredFflags.length}
            </span>
          </div>

          <button
            type="button"
            disabled={syncingFflags}
            onClick={() => void handleSyncFflags()}
            className="inline-flex items-center gap-2 rounded-xl bg-bolt-card px-3.5 py-2 text-xs font-medium text-zinc-200 ring-1 ring-white/[0.07] transition-colors hover:bg-bolt-card-hover hover:text-zinc-50 disabled:opacity-50"
          >
            <RefreshCw className={`size-3.5 ${syncingFflags ? "animate-spin" : ""}`} />
            <span>{t("engine.sync_fflags")}</span>
          </button>
        </div>

        {/* Clean Search Bar + Category Capsules */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-[240px] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("common.search")}
              className="w-full rounded-xl bg-bolt-card py-2.5 pr-9 pl-10 text-xs text-zinc-100 ring-1 ring-white/[0.07] placeholder:text-zinc-500 focus:ring-bolt-accent/60 focus:outline-none"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label={t("common.close")}
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-md p-1 text-zinc-500 hover:text-zinc-200"
              >
                <X className="size-3.5" />
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {categories.map((cat) => {
              const active = activeCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setActiveCategory(cat)}
                  className={`rounded-full px-3 py-1.5 text-xs font-medium transition-all ${
                    active
                      ? "bg-bolt-accent/15 text-bolt-accent ring-1 ring-bolt-accent/40"
                      : "bg-bolt-card text-zinc-400 ring-1 ring-white/[0.06] hover:bg-bolt-card-hover hover:text-zinc-200"
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </div>

        {/* Clean Two-Column FFlag Cards */}
        {filteredFflags.length === 0 ? (
          <div className="rounded-2xl bg-bolt-surface/65 px-5 py-12 text-center text-xs text-zinc-400 ring-1 ring-white/[0.05]">
            {t("common.empty")}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {filteredFflags.map((def) => {
              const inGlobal =
                globalProfile !== null &&
                Object.prototype.hasOwnProperty.call(globalProfile.fflags, def.name);
              const description =
                i18n.language === "en" && def.descriptionEn
                  ? def.descriptionEn
                  : def.description;

              return (
                <article
                  key={def.name}
                  className="flex flex-col justify-between gap-3 rounded-2xl bg-bolt-card p-4 ring-1 ring-white/[0.06] transition-all duration-150 hover:bg-bolt-card-hover hover:ring-white/[0.11]"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="break-all font-mono text-xs font-semibold text-zinc-100">
                        {def.name}
                      </h3>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                          def.allowlisted
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-rose-500/15 text-rose-300"
                        }`}
                      >
                        {def.allowlisted
                          ? t("engine.allowlisted")
                          : t("engine.blocked")}
                      </span>
                    </div>

                    <p className="text-xs leading-relaxed text-zinc-400">
                      {description}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[10px] font-medium text-zinc-300">
                        {def.category}
                      </span>
                      <span className="rounded-full bg-bolt-surface px-2.5 py-0.5 font-mono text-[10px] text-zinc-400">
                        {def.valueType} = {JSON.stringify(def.defaultValue)}
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={!def.allowlisted || addingFlag === def.name}
                      onClick={() => void handleAddToGlobalProfile(def)}
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-all disabled:opacity-40 ${
                        inGlobal
                          ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30 hover:bg-bolt-accent/15 hover:text-bolt-accent hover:ring-bolt-accent/40"
                          : "bg-white/[0.06] text-zinc-200 ring-1 ring-white/[0.07] hover:bg-bolt-accent/15 hover:text-bolt-accent hover:ring-bolt-accent/40"
                      }`}
                    >
                      {inGlobal ? (
                        <Check className="size-3.5" />
                      ) : (
                        <Plus className="size-3.5" />
                      )}
                      <span>{t("profiles.global")}</span>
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
