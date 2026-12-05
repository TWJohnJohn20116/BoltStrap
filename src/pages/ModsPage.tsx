import { open, save } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Download,
  FileArchive,
  FolderInput,
  Package,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { useToast } from "@/components/ToastProvider";
import {
  ipc,
  type BoltPackManifest,
  type ModCategory,
  type ModConflict,
  type ModPack,
} from "@/lib/ipc";

const CATEGORIES: ModCategory[] = ["bundle", "cursor", "font", "sound", "skybox"];

export default function ModsPage() {
  const { t } = useTranslation();
  const toast = useToast();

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
      toast.showAppError(err);
    } finally {
      setLoading(false);
    }
  }, [toast]);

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
      toast.success(imported.name);
      await loadMods();
    } catch (err) {
      toast.showAppError(err);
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
      toast.success(imported.name);
      await loadMods();
    } catch (err) {
      toast.showAppError(err);
    } finally {
      setImporting(false);
    }
  };

  const handleToggle = async (mod: ModPack) => {
    setBusyId(mod.id);
    try {
      const freshConflicts = await ipc.toggleMod(mod.id, !mod.enabled);
      setMods((prev) =>
        prev.map((item) =>
          item.id === mod.id ? { ...item, enabled: !item.enabled } : item,
        ),
      );
      setConflicts(freshConflicts);
    } catch (err) {
      toast.showAppError(err);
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
      toast.showAppError(err);
      await loadMods();
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (modId: string) => {
    setBusyId(modId);
    try {
      await ipc.deleteMod(modId);
      toast.success(t("mods.delete"));
      await loadMods();
    } catch (err) {
      toast.showAppError(err);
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
      toast.error(t("mods.empty"));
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
      toast.success(t("mods.export"));
    } catch (err) {
      toast.showAppError(err);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">
            {t("mods.title")}
          </h1>
          <p className="mt-1 text-xs text-zinc-400">{t("mods.drop_hint")}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={importing}
            onClick={() => void handleImportFile()}
            className="inline-flex items-center gap-2 rounded-xl bg-bolt-accent px-3.5 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-bolt-accent-hover disabled:opacity-50"
          >
            <FileArchive className="size-3.5" />
            {t("mods.import")} (.boltpack)
          </button>

          <button
            type="button"
            disabled={importing}
            onClick={() => void handleImportFolder()}
            className="inline-flex items-center gap-2 rounded-xl border border-bolt-border bg-bolt-card px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-bolt-accent/60 hover:text-bolt-accent disabled:opacity-50"
          >
            <FolderInput className="size-3.5" />
            {t("mods.import")} (Modifications)
          </button>

          <button
            type="button"
            disabled={mods.length === 0}
            onClick={openExportModal}
            className="inline-flex items-center gap-2 rounded-xl border border-bolt-border bg-bolt-card px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-600 hover:text-zinc-100 disabled:opacity-40"
          >
            <Download className="size-3.5" />
            {t("mods.export")}
          </button>

          <button
            type="button"
            onClick={() => void loadMods()}
            disabled={loading}
            aria-label={t("common.refresh")}
            className="rounded-xl border border-bolt-border bg-bolt-card p-2 text-zinc-400 transition-colors hover:border-zinc-600 hover:text-zinc-100 disabled:opacity-50"
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </header>

      {/* Conflict Banner */}
      {conflicts.length > 0 ? (
        <section className="rounded-2xl border border-amber-500/40 bg-amber-500/5 p-5">
          <div className="mb-3 flex items-center gap-2 text-amber-300">
            <AlertTriangle className="size-4 shrink-0" />
            <h2 className="text-sm font-semibold">
              {t("mods.conflicts")} ({conflicts.length})
            </h2>
          </div>
          <p className="mb-3 text-xs text-amber-200/80">{t("mods.conflict_hint")}</p>

          <div className="space-y-2">
            {conflicts.map((conflict) => (
              <div
                key={conflict.relativePath}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-bolt-bg/80 px-3.5 py-2.5 text-xs"
              >
                <span className="font-mono text-zinc-200">
                  {conflict.relativePath}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 font-medium text-emerald-300">
                    ✓ {modNameById.get(conflict.winnerModId) ?? conflict.winnerModId}
                  </span>
                  <span className="text-zinc-500">→</span>
                  {conflict.shadowedModIds.map((shadowedId) => (
                    <span
                      key={shadowedId}
                      className="rounded-md bg-zinc-800 px-2 py-0.5 text-zinc-400 line-through"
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

      {/* Mod Cards List */}
      <section className="rounded-2xl border border-bolt-border bg-bolt-card p-5">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Package className="size-4 text-bolt-accent" />
            <h2 className="text-sm font-semibold text-zinc-200">
              {t("mods.title")} ({mods.length})
            </h2>
          </div>
          <p className="text-xs text-zinc-500">{t("mods.conflict_hint")}</p>
        </div>

        {mods.length === 0 ? (
          <div className="rounded-xl border border-dashed border-bolt-border bg-bolt-surface/50 px-5 py-12 text-center">
            <p className="text-sm font-medium text-zinc-300">{t("mods.empty")}</p>
            <p className="mt-1.5 text-xs text-zinc-500">{t("mods.drop_hint")}</p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {mods.map((mod, index) => {
              const isBusy = busyId === mod.id;
              return (
                <article
                  key={mod.id}
                  className={`flex flex-wrap items-center gap-4 rounded-xl border p-4 transition-colors ${
                    mod.enabled
                      ? "border-bolt-border bg-bolt-surface"
                      : "border-bolt-border/60 bg-bolt-surface/50 opacity-75"
                  }`}
                >
                  {/* Priority Badge & Move Controls */}
                  <div className="flex items-center gap-1.5">
                    <span className="grid size-8 place-items-center rounded-lg border border-bolt-border bg-bolt-card font-mono text-xs font-bold text-bolt-accent">
                      #{index}
                    </span>
                    <div className="flex flex-col gap-1">
                      <button
                        type="button"
                        disabled={index === 0 || isBusy}
                        onClick={() => void handleMove(index, -1)}
                        aria-label={`${t("mods.priority")} -1`}
                        className="rounded border border-bolt-border bg-bolt-card p-0.5 text-zinc-400 transition-colors hover:border-bolt-accent/60 hover:text-bolt-accent disabled:opacity-30"
                      >
                        <ArrowUp className="size-3" />
                      </button>
                      <button
                        type="button"
                        disabled={index === mods.length - 1 || isBusy}
                        onClick={() => void handleMove(index, 1)}
                        aria-label={`${t("mods.priority")} +1`}
                        className="rounded border border-bolt-border bg-bolt-card p-0.5 text-zinc-400 transition-colors hover:border-bolt-accent/60 hover:text-bolt-accent disabled:opacity-30"
                      >
                        <ArrowDown className="size-3" />
                      </button>
                    </div>
                  </div>

                  {/* Metadata */}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="truncate text-sm font-semibold text-zinc-100">
                        {mod.name}
                      </h3>
                      <span className="rounded-full border border-bolt-border bg-bolt-card px-2 py-0.5 font-mono text-[11px] text-zinc-400">
                        {mod.category}
                      </span>
                      <span className="font-mono text-[11px] text-zinc-500">
                        v{mod.version}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-zinc-400">
                      <span>{mod.author}</span>
                      <span>
                        {t("mods.files")}: {mod.fileCount}
                      </span>
                    </div>
                  </div>

                  {/* Enable Toggle & Delete */}
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleToggle(mod)}
                      className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                        mod.enabled
                          ? "border-bolt-accent bg-bolt-accent/15 text-bolt-accent"
                          : "border-bolt-border bg-bolt-card text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {mod.enabled ? t("common.enabled") : t("common.disabled")}
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDelete(mod.id)}
                      title={t("mods.delete")}
                      aria-label={t("mods.delete")}
                      className="rounded-lg border border-bolt-border bg-bolt-card p-2 text-zinc-400 transition-colors hover:border-rose-500/50 hover:text-rose-400 disabled:opacity-50"
                    >
                      <Trash2 className="size-3.5" />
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
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-bolt-border bg-bolt-card p-5 shadow-2xl">
            <h3 className="text-base font-semibold text-zinc-100">
              {t("mods.export")}
            </h3>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs text-zinc-400">
                  {t("profiles.display_name")}
                </label>
                <input
                  type="text"
                  value={exportName}
                  onChange={(e) => setExportName(e.target.value)}
                  className="w-full rounded-xl border border-bolt-border bg-bolt-surface px-3 py-2 text-xs text-zinc-100 focus:border-bolt-accent focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-zinc-400">Author</label>
                <input
                  type="text"
                  value={exportAuthor}
                  onChange={(e) => setExportAuthor(e.target.value)}
                  className="w-full rounded-xl border border-bolt-border bg-bolt-surface px-3 py-2 text-xs text-zinc-100 focus:border-bolt-accent focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-zinc-400">Version</label>
                <input
                  type="text"
                  value={exportVersion}
                  onChange={(e) => setExportVersion(e.target.value)}
                  className="w-full rounded-xl border border-bolt-border bg-bolt-surface px-3 py-2 font-mono text-xs text-zinc-100 focus:border-bolt-accent focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs text-zinc-400">Category</label>
                <select
                  value={exportCategory}
                  onChange={(e) => setExportCategory(e.target.value as ModCategory)}
                  className="w-full rounded-xl border border-bolt-border bg-bolt-surface px-3 py-2 text-xs text-zinc-100 focus:border-bolt-accent focus:outline-none"
                >
                  {CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <p className="mb-2 text-xs text-zinc-400">
                {t("mods.title")} ({exportSelectedIds.length})
              </p>
              <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-xl border border-bolt-border bg-bolt-surface p-2.5">
                {mods.map((mod) => (
                  <label
                    key={mod.id}
                    className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-xs text-zinc-200 hover:bg-bolt-card"
                  >
                    <input
                      type="checkbox"
                      checked={exportSelectedIds.includes(mod.id)}
                      onChange={() => toggleExportSelection(mod.id)}
                      className="size-3.5 accent-bolt-accent"
                    />
                    <span className="truncate">{mod.name}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowExportModal(false)}
                className="rounded-xl border border-bolt-border bg-bolt-surface px-4 py-2 text-xs font-medium text-zinc-300 hover:text-zinc-100"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                disabled={exporting || exportSelectedIds.length === 0}
                onClick={() => void handleConfirmExport()}
                className="rounded-xl bg-bolt-accent px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-bolt-accent-hover disabled:opacity-50"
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
