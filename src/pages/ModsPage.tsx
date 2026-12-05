import { open, save } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  CloudSun,
  Download,
  FileArchive,
  FolderInput,
  MousePointer,
  Package,
  RefreshCw,
  Trash2,
  Type,
  Volume2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { useToast } from "@/components/ToastProvider";
import { ToggleSwitch } from "@/components/ToggleSwitch";
import {
  ipc,
  type BoltPackManifest,
  type ModCategory,
  type ModConflict,
  type ModPack,
} from "@/lib/ipc";

const CATEGORIES: ModCategory[] = ["bundle", "cursor", "font", "sound", "skybox"];

function categoryIconFor(category: ModCategory) {
  switch (category) {
    case "cursor":
      return MousePointer;
    case "font":
      return Type;
    case "sound":
      return Volume2;
    case "skybox":
      return CloudSun;
    default:
      return Package;
  }
}

export default function ModsPage() {
  const { t } = useTranslation();
  const { error, showAppError, success } = useToast();

  const [mods, setMods] = useState<ModPack[]>([]);
  const [conflicts, setConflicts] = useState<ModConflict[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  // Export modal state
  const [showExportModal, setShowExportModal] = useState(false);
  const [exportSelectedIds, setExportSelectedIds] = useState<string[]>([]);
  const [exportName, setExportName] = useState("My BoltPack");
  const [exportAuthor, setExportAuthor] = useState("BoltStrap User");
  const [exportVersion, setExportVersion] = useState("1.0.0");
  const [exportCategory, setExportCategory] = useState<ModCategory>("bundle");
  const [exporting, setExporting] = useState(false);

  const modNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const mod of mods) {
      map.set(mod.id, mod.name);
    }
    return map;
  }, [mods]);

  const loadMods = useCallback(async () => {
    setLoading(true);
    try {
      const [list, health] = await Promise.all([
        ipc.listMods(),
        ipc.getSystemHealth().catch(() => null),
      ]);
      setMods(list);

      if (health && health.modConflictCount > 0 && list.length > 1) {
        const freshConflicts = await ipc
          .reorderMods(list.map((m) => m.id))
          .catch(() => [] as ModConflict[]);
        setConflicts(freshConflicts);
      } else if (health && health.modConflictCount === 0) {
        setConflicts([]);
      }
    } catch (err) {
      showAppError(err);
    } finally {
      setLoading(false);
    }
  }, [showAppError]);

  useEffect(() => {
    void loadMods();
  }, [loadMods]);

  const handleImportFile = async () => {
    try {
      const selected = await open({
        multiple: false,
        directory: false,
        filters: [{ name: "BoltPack", extensions: ["boltpack", "zip"] }],
      });
      if (!selected || typeof selected !== "string") {
        return;
      }
      setImporting(true);
      const imported = await ipc.importModPackage(selected);
      success(imported.name);
      await loadMods();
    } catch (err) {
      showAppError(err);
    } finally {
      setImporting(false);
    }
  };

  const handleImportFolder = async () => {
    try {
      const selected = await open({
        multiple: false,
        directory: true,
      });
      if (!selected || typeof selected !== "string") {
        return;
      }
      setImporting(true);
      const imported = await ipc.importModPackage(selected);
      success(imported.name);
      await loadMods();
    } catch (err) {
      showAppError(err);
    } finally {
      setImporting(false);
    }
  };

  const handleToggle = async (mod: ModPack, nextEnabled: boolean) => {
    setBusyId(mod.id);
    try {
      const freshConflicts = await ipc.toggleMod(mod.id, nextEnabled);
      setMods((prev) =>
        prev.map((item) =>
          item.id === mod.id ? { ...item, enabled: nextEnabled } : item,
        ),
      );
      setConflicts(freshConflicts);
    } catch (err) {
      showAppError(err);
    } finally {
      setBusyId(null);
    }
  };

  const handleMove = async (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= mods.length) {
      return;
    }

    const next = [...mods];
    const [moved] = next.splice(index, 1);
    if (!moved) {
      return;
    }
    next.splice(target, 0, moved);
    const reindexed = next.map((item, idx) => ({ ...item, priority: idx }));

    setMods(reindexed);
    setBusyId(moved.id);
    try {
      const freshConflicts = await ipc.reorderMods(reindexed.map((m) => m.id));
      setConflicts(freshConflicts);
    } catch (err) {
      showAppError(err);
      await loadMods();
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (modId: string) => {
    setBusyId(modId);
    try {
      await ipc.deleteMod(modId);
      success(t("mods.delete"));
      await loadMods();
    } catch (err) {
      showAppError(err);
    } finally {
      setBusyId(null);
    }
  };

  const openExportModal = () => {
    const defaultSelection = mods.filter((m) => m.enabled).map((m) => m.id);
    setExportSelectedIds(
      defaultSelection.length > 0 ? defaultSelection : mods.map((m) => m.id),
    );
    setShowExportModal(true);
  };

  const toggleExportSelection = (modId: string) => {
    setExportSelectedIds((prev) =>
      prev.includes(modId) ? prev.filter((id) => id !== modId) : [...prev, modId],
    );
  };

  const handleConfirmExport = async () => {
    if (exportSelectedIds.length === 0) {
      error(t("mods.empty"));
      return;
    }

    try {
      const outputPath = await save({
        defaultPath: `${exportName.trim().toLowerCase().replace(/\s+/g, "-") || "pack"}.boltpack`,
        filters: [{ name: "BoltPack", extensions: ["boltpack"] }],
      });
      if (!outputPath) {
        return;
      }

      setExporting(true);
      const meta: BoltPackManifest = {
        schemaVersion: 1,
        id: "",
        name: exportName.trim() || "BoltPack",
        author: exportAuthor.trim() || "Unknown",
        version: exportVersion.trim() || "1.0.0",
        description: null,
        category: exportCategory,
        previewImage: null,
        homepage: null,
        minLauncherVersion: null,
        files: [],
        createdAtTs: null,
      };

      await ipc.exportBoltpack({
        modIds: exportSelectedIds,
        outputPath,
        meta,
      });
      setShowExportModal(false);
      success(t("mods.export"));
    } catch (err) {
      showAppError(err);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6 pb-6">
      {/* Header & Actions */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-50">
            {t("mods.title")}
          </h1>
          <p className="mt-1 text-xs text-zinc-400">{t("mods.drop_hint")}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={importing}
            onClick={() => void handleImportFile()}
            className="inline-flex items-center gap-2 rounded-xl bg-bolt-accent px-4 py-2 text-xs font-semibold text-zinc-950 shadow-sm shadow-bolt-accent/20 transition-all hover:bg-bolt-accent-hover active:scale-[0.98] disabled:opacity-50"
          >
            <FileArchive className="size-3.5" />
            <span>{t("mods.import")} (.boltpack)</span>
          </button>

          <button
            type="button"
            disabled={importing}
            onClick={() => void handleImportFolder()}
            className="inline-flex items-center gap-2 rounded-xl bg-bolt-card px-3.5 py-2 text-xs font-medium text-zinc-200 ring-1 ring-white/[0.08] transition-colors hover:bg-bolt-card-hover hover:text-zinc-50 disabled:opacity-50"
          >
            <FolderInput className="size-3.5 text-bolt-accent" />
            <span>{t("mods.import")} (Modifications)</span>
          </button>

          <button
            type="button"
            disabled={mods.length === 0}
            onClick={openExportModal}
            className="inline-flex items-center gap-2 rounded-xl bg-bolt-card px-3.5 py-2 text-xs font-medium text-zinc-200 ring-1 ring-white/[0.08] transition-colors hover:bg-bolt-card-hover hover:text-zinc-50 disabled:opacity-40"
          >
            <Download className="size-3.5" />
            <span>{t("mods.export")}</span>
          </button>

          <button
            type="button"
            onClick={() => void loadMods()}
            disabled={loading}
            title={t("common.refresh")}
            aria-label={t("common.refresh")}
            className="rounded-xl bg-bolt-card p-2 text-zinc-400 ring-1 ring-white/[0.07] transition-colors hover:bg-bolt-card-hover hover:text-zinc-100 disabled:opacity-45"
          >
            <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </header>

      {/* Soft Amber Conflict Notification Strip */}
      {conflicts.length > 0 ? (
        <section className="rounded-2xl bg-amber-500/[0.08] p-4 ring-1 ring-amber-500/20">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-300">
              <AlertTriangle className="size-4 shrink-0" />
              <h2 className="text-sm font-semibold">
                {t("mods.conflicts")} ({conflicts.length})
              </h2>
            </div>
            <p className="text-xs text-amber-200/75">{t("mods.conflict_hint")}</p>
          </div>

          <div className="mt-3 space-y-2">
            {conflicts.map((conflict) => (
              <div
                key={conflict.relativePath}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-bolt-bg/60 px-3.5 py-2 text-xs"
              >
                <span className="font-mono text-zinc-200">
                  {conflict.relativePath}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-medium text-emerald-300">
                    ✓ {modNameById.get(conflict.winnerModId) ?? conflict.winnerModId}
                  </span>
                  <span className="text-zinc-500">→</span>
                  {conflict.shadowedModIds.map((shadowedId) => (
                    <span
                      key={shadowedId}
                      className="rounded-full bg-white/[0.06] px-2.5 py-0.5 text-zinc-400 line-through"
                    >
                      {modNameById.get(shadowedId) ?? shadowedId}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Modrinth-style Horizontal Mod List */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
          <span className="font-medium text-zinc-300">
            {t("mods.title")} ({mods.length})
          </span>
          <span className="text-zinc-500">{t("mods.conflict_hint")}</span>
        </div>

        {mods.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl bg-bolt-surface/70 px-6 py-16 text-center ring-1 ring-white/[0.06]">
            <span className="grid size-12 place-items-center rounded-2xl bg-bolt-card text-bolt-accent ring-1 ring-white/[0.07]">
              <Package className="size-5" />
            </span>
            <p className="mt-4 text-sm font-medium text-zinc-300">
              {t("mods.empty")}
            </p>
            <p className="mt-1 text-xs text-zinc-500">{t("mods.drop_hint")}</p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {mods.map((mod, index) => {
              const isBusy = busyId === mod.id;
              const CategoryIcon = categoryIconFor(mod.category);

              return (
                <article
                  key={mod.id}
                  className={`flex flex-wrap items-center gap-4 rounded-2xl bg-bolt-card p-4 ring-1 ring-white/[0.06] transition-all duration-150 hover:bg-bolt-card-hover hover:ring-white/[0.11] ${
                    mod.enabled ? "" : "opacity-65"
                  }`}
                >
                  {/* Left Icon Placeholder + Priority Badge */}
                  <div className="relative shrink-0">
                    <div className="grid size-12 place-items-center rounded-xl bg-bolt-surface text-bolt-accent ring-1 ring-white/[0.07]">
                      <CategoryIcon className="size-5" />
                    </div>
                    <span
                      title={t("mods.priority")}
                      className="absolute -top-1.5 -left-1.5 rounded-md bg-bolt-bg px-1.5 py-0.5 font-mono text-[10px] font-semibold text-zinc-300 ring-1 ring-white/[0.1]"
                    >
                      #{index}
                    </span>
                  </div>

                  {/* Metadata */}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="truncate text-sm font-semibold text-zinc-100">
                        {mod.name}
                      </h3>
                      <span className="rounded-full bg-white/[0.06] px-2 py-0.5 font-mono text-[11px] text-zinc-300">
                        {mod.category}
                      </span>
                      <span className="font-mono text-[11px] text-zinc-500">
                        v{mod.version}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-zinc-400">
                      <span>{mod.author}</span>
                      <span className="text-zinc-600">·</span>
                      <span>
                        {t("mods.files")}: {mod.fileCount}
                      </span>
                    </div>
                  </div>

                  {/* Right Controls: Modern Switch + Compact Priority Arrows + Delete */}
                  <div className="flex items-center gap-3">
                    <ToggleSwitch
                      checked={mod.enabled}
                      disabled={isBusy}
                      onChange={(checked) => void handleToggle(mod, checked)}
                      ariaLabel={`${mod.name} ${
                        mod.enabled ? t("common.enabled") : t("common.disabled")
                      }`}
                    />

                    <div className="flex items-center gap-1 rounded-xl bg-bolt-surface p-1 ring-1 ring-white/[0.06]">
                      <button
                        type="button"
                        disabled={index === 0 || isBusy}
                        onClick={() => void handleMove(index, -1)}
                        aria-label={`${t("mods.priority")} -1`}
                        className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-zinc-100 disabled:opacity-25"
                      >
                        <ArrowUp className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={index === mods.length - 1 || isBusy}
                        onClick={() => void handleMove(index, 1)}
                        aria-label={`${t("mods.priority")} +1`}
                        className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-zinc-100 disabled:opacity-25"
                      >
                        <ArrowDown className="size-3.5" />
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDelete(mod.id)}
                      title={t("mods.delete")}
                      aria-label={t("mods.delete")}
                      className="rounded-xl bg-white/[0.04] p-2 text-zinc-400 transition-colors hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-45"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Export .boltpack Modal */}
      {showExportModal ? (
        <div className="fixed inset-0 z-40 grid place-items-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md space-y-5 rounded-2xl bg-bolt-card p-6 ring-1 ring-white/[0.1] shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-zinc-100">
                {t("mods.export")}
              </h3>
              <button
                type="button"
                onClick={() => setShowExportModal(false)}
                aria-label={t("common.close")}
                className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-100"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                  {t("profiles.display_name")}
                </label>
                <input
                  type="text"
                  value={exportName}
                  onChange={(e) => setExportName(e.target.value)}
                  className="w-full rounded-xl bg-bolt-surface px-3.5 py-2 text-xs text-zinc-100 ring-1 ring-white/[0.07] focus:ring-bolt-accent/60 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                  Author
                </label>
                <input
                  type="text"
                  value={exportAuthor}
                  onChange={(e) => setExportAuthor(e.target.value)}
                  className="w-full rounded-xl bg-bolt-surface px-3.5 py-2 text-xs text-zinc-100 ring-1 ring-white/[0.07] focus:ring-bolt-accent/60 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                  Version
                </label>
                <input
                  type="text"
                  value={exportVersion}
                  onChange={(e) => setExportVersion(e.target.value)}
                  className="w-full rounded-xl bg-bolt-surface px-3.5 py-2 font-mono text-xs text-zinc-100 ring-1 ring-white/[0.07] focus:ring-bolt-accent/60 focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                  Category
                </label>
                <select
                  value={exportCategory}
                  onChange={(e) => setExportCategory(e.target.value as ModCategory)}
                  className="w-full rounded-xl bg-bolt-surface px-3.5 py-2 text-xs text-zinc-100 ring-1 ring-white/[0.07] focus:ring-bolt-accent/60 focus:outline-none"
                >
                  {CATEGORIES.map((cat) => (
                    <option key={cat} value={cat} className="bg-bolt-card">
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <p className="mb-2 text-xs font-medium text-zinc-400">
                {t("mods.title")} ({exportSelectedIds.length})
              </p>
              <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-xl bg-bolt-surface p-2 ring-1 ring-white/[0.06]">
                {mods.map((mod) => {
                  const selected = exportSelectedIds.includes(mod.id);
                  return (
                    <button
                      key={mod.id}
                      type="button"
                      onClick={() => toggleExportSelection(mod.id)}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                        selected
                          ? "bg-bolt-accent/15 text-zinc-100"
                          : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
                      }`}
                    >
                      <span
                        className={`grid size-4 shrink-0 place-items-center rounded-md ${
                          selected
                            ? "bg-bolt-accent text-zinc-950"
                            : "bg-white/[0.08]"
                        }`}
                      >
                        {selected ? <Check className="size-3 stroke-[3]" /> : null}
                      </span>
                      <span className="truncate">{mod.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowExportModal(false)}
                className="rounded-xl bg-white/[0.06] px-4 py-2 text-xs font-medium text-zinc-300 transition-colors hover:bg-white/[0.1] hover:text-zinc-100"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                disabled={exporting || exportSelectedIds.length === 0}
                onClick={() => void handleConfirmExport()}
                className="rounded-xl bg-bolt-accent px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-bolt-accent-hover disabled:opacity-45"
              >
                {exporting ? t("common.loading") : t("mods.export")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
