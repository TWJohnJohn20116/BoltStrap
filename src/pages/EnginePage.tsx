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
  const toast = useToast();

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
      toast.showAppError(err);
    } finally {
      setScanning(false);
    }
  }, [toast]);

  const handleSyncFflags = useCallback(async () => {
    setSyncingFflags(true);
    try {
      const list = await ipc.syncFflagAllowlist();
      setFflags(list);
    } catch (err) {
      toast.showAppError(err);
    } finally {
      setSyncingFflags(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadGlobalProfile();
    void handleSyncFflags();
  }, [loadGlobalProfile, handleSyncFflags]);

  const handleFixIssue = async (issueId: string) => {
    setFixingId(issueId);
    try {
      await ipc.fixDiagnosticIssue(issueId);
      toast.success(t("engine.fix"));
      await handleRunDiagnostics();
    } catch (err) {
      toast.showAppError(err);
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
      toast.success(`${def.name} → ${t("profiles.global")}`);
    } catch (err) {
      toast.showAppError(err);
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
    <div className="space-y-6">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">
          {t("engine.title")}
        </h1>
      </header>

      {/* Top Half: Diagnostics */}
      <section className="rounded-2xl border border-bolt-border bg-bolt-card p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Stethoscope className="size-4 text-bolt-accent" />
            <h2 className="text-sm font-semibold text-zinc-200">
              {t("engine.diagnostics")}
            </h2>
          </div>

          <button
            type="button"
            disabled={scanning}
            onClick={() => void handleRunDiagnostics()}
            className="inline-flex items-center gap-2 rounded-xl bg-bolt-accent px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-bolt-accent-hover disabled:opacity-50"
          >
            <RefreshCw className={`size-3.5 ${scanning ? "animate-spin" : ""}`} />
            {scanning ? t("common.loading") : t("engine.run")}
          </button>
        </div>

        {!hasScanned ? (
          <div className="rounded-xl border border-dashed border-bolt-border bg-bolt-surface/50 px-5 py-8 text-center text-xs text-zinc-400">
            {t("engine.diagnostics")} · {t("engine.run")}
          </div>
        ) : issues.length === 0 ? (
          <div className="flex items-center justify-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-5 py-6 text-sm font-medium text-emerald-300">
            <CheckCircle2 className="size-4" />
            {t("engine.no_issues")}
          </div>
        ) : (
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
                  ? "border-rose-500/35 bg-rose-500/10 text-rose-300"
                  : issue.severity === "warning"
                    ? "border-amber-500/35 bg-amber-500/10 text-amber-300"
                    : "border-sky-500/35 bg-sky-500/10 text-sky-300";

              return (
                <article
                  key={issue.id}
                  className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-bolt-border bg-bolt-surface p-4"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <span
                      className={`mt-0.5 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium uppercase ${severityClass}`}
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
                              : "bg-zinc-800 text-zinc-400"
                          }`}
                        >
                          {issue.fixable
                            ? t("engine.fixable")
                            : t("engine.not_fixable")}
                        </span>
                      </div>
                      {issue.descriptionKey ? (
                        <p className="mt-1 text-xs leading-relaxed text-zinc-400">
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
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-bolt-accent px-3.5 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-bolt-accent-hover disabled:opacity-50"
                    >
                      <Wrench className="size-3.5" />
                      {fixingId === issue.id ? t("common.loading") : t("engine.fix")}
                    </button>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Bottom Half: Official Allowlisted FFlags */}
      <section className="rounded-2xl border border-bolt-border bg-bolt-card p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Cpu className="size-4 text-bolt-accent" />
            <h2 className="text-sm font-semibold text-zinc-200">
              {t("profiles.fflags")} ({filteredFflags.length})
            </h2>
          </div>

          <button
            type="button"
            disabled={syncingFflags}
            onClick={() => void handleSyncFflags()}
            className="inline-flex items-center gap-2 rounded-xl border border-bolt-border bg-bolt-surface px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-bolt-accent/60 hover:text-bolt-accent disabled:opacity-50"
          >
            <RefreshCw className={`size-3.5 ${syncingFflags ? "animate-spin" : ""}`} />
            {t("engine.sync_fflags")}
          </button>
        </div>

        {/* Search + Category Pills */}
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("common.search")}
              className="w-full rounded-xl border border-bolt-border bg-bolt-surface py-2 pr-3 pl-9 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-bolt-accent focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setActiveCategory(cat)}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                  activeCategory === cat
                    ? "border-bolt-accent bg-bolt-accent/15 text-bolt-accent"
                    : "border-bolt-border bg-bolt-surface text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {filteredFflags.length === 0 ? (
          <div className="rounded-xl border border-dashed border-bolt-border bg-bolt-surface/50 px-5 py-10 text-center text-xs text-zinc-400">
            {t("common.empty")}
          </div>
        ) : (
          <div className="space-y-2.5">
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
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-bolt-border bg-bolt-surface p-3.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-zinc-100">
                        {def.name}
                      </span>
                      <span className="rounded-full border border-bolt-border bg-bolt-card px-2 py-0.5 text-[10px] font-medium text-zinc-400">
                        {def.category}
                      </span>
                      <span className="rounded-full bg-bolt-card px-2 py-0.5 font-mono text-[10px] text-zinc-400">
                        {def.valueType} = {JSON.stringify(def.defaultValue)}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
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
                    <p className="mt-1 text-xs text-zinc-300">{description}</p>
                  </div>

                  <button
                    type="button"
                    disabled={!def.allowlisted || addingFlag === def.name}
                    onClick={() => void handleAddToGlobalProfile(def)}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-40 ${
                      inGlobal
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:border-bolt-accent/60 hover:text-bolt-accent"
                        : "border-bolt-border bg-bolt-card text-zinc-200 hover:border-bolt-accent/60 hover:text-bolt-accent"
                    }`}
                  >
                    {inGlobal ? (
                      <Check className="size-3.5" />
                    ) : (
                      <Plus className="size-3.5" />
                    )}
                    {t("profiles.global")}
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
