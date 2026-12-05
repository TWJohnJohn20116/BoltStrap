import {
  Check,
  Gamepad2,
  Globe,
  Package,
  Plus,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { useToast } from "@/components/ToastProvider";
import {
  ipc,
  type FFlagDefinition,
  type GameProfile,
  type JsonValue,
  type ModPack,
} from "@/lib/ipc";

const GLOBAL_KEY = "__global__";

function profileKey(profile: GameProfile): string {
  return profile.placeId ?? GLOBAL_KEY;
}

function parseValueByHint(raw: string, hintType?: string): JsonValue {
  const trimmed = raw.trim();
  if (hintType === "bool") {
    return trimmed.toLowerCase() === "true";
  }
  if (hintType === "int") {
    const parsed = Number.parseInt(trimmed, 10);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (hintType === "float") {
    const parsed = Number.parseFloat(trimmed);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (trimmed === "true") {
    return true;
  }
  if (trimmed === "false") {
    return false;
  }
  if (trimmed !== "" && !Number.isNaN(Number(trimmed))) {
    return Number(trimmed);
  }
  return raw;
}

export default function ProfilesPage() {
  const { t, i18n } = useTranslation();
  const { error, showAppError, success } = useToast();

  const [profiles, setProfiles] = useState<GameProfile[]>([]);
  const [mods, setMods] = useState<ModPack[]>([]);
  const [allowlist, setAllowlist] = useState<FFlagDefinition[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [selectedKey, setSelectedKey] = useState<string>(GLOBAL_KEY);
  const [draft, setDraft] = useState<GameProfile | null>(null);

  // Create per-game profile form
  const [showNewForm, setShowNewForm] = useState(false);
  const [newPlaceId, setNewPlaceId] = useState("");
  const [newDisplayName, setNewDisplayName] = useState("");

  // Add FFlag form
  const [selectedAllowlistFlag, setSelectedAllowlistFlag] = useState("");
  const [customFlagKey, setCustomFlagKey] = useState("");
  const [customFlagValue, setCustomFlagValue] = useState("");

  // Delete confirmation state
  const [confirmDeletePlaceId, setConfirmDeletePlaceId] = useState<string | null>(null);

  const allowlistMap = useMemo(() => {
    const map = new Map<string, FFlagDefinition>();
    for (const def of allowlist) {
      map.set(def.name, def);
    }
    return map;
  }, [allowlist]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [profileList, modList, fflagList] = await Promise.all([
        ipc.listProfiles(),
        ipc.listMods(),
        ipc.syncFflagAllowlist().catch(() => [] as FFlagDefinition[]),
      ]);
      setProfiles(profileList);
      setMods(modList);
      setAllowlist(fflagList);
    } catch (err) {
      showAppError(err);
    } finally {
      setLoading(false);
    }
  }, [showAppError]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Keep draft synced when selectedKey or profiles list changes.
  useEffect(() => {
    const found =
      profiles.find((p) => profileKey(p) === selectedKey) ?? profiles[0] ?? null;
    if (found) {
      const nextKey = profileKey(found);
      if (nextKey !== selectedKey) {
        setSelectedKey(nextKey);
      }
      setDraft({
        ...found,
        enabledModIds: found.enabledModIds ? [...found.enabledModIds] : null,
        fflags: { ...found.fflags },
      });
    } else {
      setDraft(null);
    }
  }, [profiles, selectedKey]);

  const globalProfile = profiles.find((p) => p.placeId === null) ?? null;
  const gameProfiles = profiles.filter((p) => p.placeId !== null);

  const handleCreateProfile = async () => {
    const placeId = newPlaceId.trim();
    const displayName = newDisplayName.trim() || `Place ${placeId}`;
    if (!placeId) {
      error(t("profiles.place_id"));
      return;
    }

    const created: GameProfile = {
      placeId,
      displayName,
      enabledModIds: null,
      fflags: {},
    };

    try {
      await ipc.saveProfile(created);
      setShowNewForm(false);
      setNewPlaceId("");
      setNewDisplayName("");
      setSelectedKey(placeId);
      await loadData();
      success(t("common.save"));
    } catch (err) {
      showAppError(err);
    }
  };

  const handleDeleteProfile = async (placeId: string) => {
    try {
      await ipc.deleteProfile(placeId);
      setConfirmDeletePlaceId(null);
      if (selectedKey === placeId) {
        setSelectedKey(GLOBAL_KEY);
      }
      await loadData();
      success(t("common.delete"));
    } catch (err) {
      showAppError(err);
    }
  };

  const handleAddFromAllowlist = () => {
    if (!draft || !selectedAllowlistFlag) {
      return;
    }
    const def = allowlistMap.get(selectedAllowlistFlag);
    if (!def) {
      return;
    }
    setDraft({
      ...draft,
      fflags: {
        ...draft.fflags,
        [def.name]: def.defaultValue,
      },
    });
    setSelectedAllowlistFlag("");
  };

  const handleAddCustomFlag = () => {
    if (!draft) {
      return;
    }
    const key = customFlagKey.trim();
    if (!key) {
      return;
    }
    const def = allowlistMap.get(key);
    const val = parseValueByHint(customFlagValue, def?.valueType);
    setDraft({
      ...draft,
      fflags: {
        ...draft.fflags,
        [key]: val,
      },
    });
    setCustomFlagKey("");
    setCustomFlagValue("");
  };

  const handleUpdateFlagValue = (key: string, nextValue: JsonValue) => {
    if (!draft) {
      return;
    }
    setDraft({
      ...draft,
      fflags: {
        ...draft.fflags,
        [key]: nextValue,
      },
    });
  };

  const handleRemoveFlag = (key: string) => {
    if (!draft) {
      return;
    }
    const nextFlags = { ...draft.fflags };
    delete nextFlags[key];
    setDraft({
      ...draft,
      fflags: nextFlags,
    });
  };

  const handleToggleModOverrideMode = (overrideEnabled: boolean) => {
    if (!draft) {
      return;
    }
    setDraft({
      ...draft,
      enabledModIds: overrideEnabled
        ? mods.filter((m) => m.enabled).map((m) => m.id)
        : null,
    });
  };

  const handleToggleModId = (modId: string) => {
    if (!draft || draft.enabledModIds === null) {
      return;
    }
    const exists = draft.enabledModIds.includes(modId);
    setDraft({
      ...draft,
      enabledModIds: exists
        ? draft.enabledModIds.filter((id) => id !== modId)
        : [...draft.enabledModIds, modId],
    });
  };

  const handleSave = async () => {
    if (!draft) {
      return;
    }
    setSaving(true);
    try {
      await ipc.saveProfile(draft);
      await loadData();
      success(t("common.save"));
    } catch (err) {
      showAppError(err);
    } finally {
      setSaving(false);
    }
  };

  const fflagEntries = draft ? Object.entries(draft.fflags) : [];

  return (
    <div className="space-y-6">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">
          {t("profiles.title")}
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

      <div className="grid gap-5 lg:grid-cols-[260px_1fr]">
        {/* Left Profile Selector */}
        <aside className="flex flex-col gap-4 rounded-2xl border border-bolt-border bg-bolt-card p-4">
          {/* Global */}
          <div>
            <p className="mb-2 px-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              {t("profiles.global")}
            </p>
            {globalProfile ? (
              <button
                type="button"
                onClick={() => setSelectedKey(GLOBAL_KEY)}
                className={`flex w-full items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-sm transition-colors ${
                  selectedKey === GLOBAL_KEY
                    ? "border-bolt-accent/70 bg-bolt-accent/10 text-bolt-accent"
                    : "border-transparent bg-bolt-surface text-zinc-300 hover:border-bolt-border hover:text-zinc-100"
                }`}
              >
                <Globe className="size-4 shrink-0" />
                <span className="truncate font-medium">{t("profiles.global")}</span>
              </button>
            ) : null}
          </div>

          {/* Per-Game Profiles */}
          <div className="flex flex-1 flex-col">
            <div className="mb-2 flex items-center justify-between px-1">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                {t("profiles.per_game")}
              </p>
              <button
                type="button"
                onClick={() => setShowNewForm((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded-md border border-bolt-border bg-bolt-surface px-2 py-0.5 text-[11px] font-medium text-zinc-300 transition-colors hover:border-bolt-accent/60 hover:text-bolt-accent"
              >
                <Plus className="size-3" />
                {t("profiles.new")}
              </button>
            </div>

            {showNewForm ? (
              <div className="mb-3 space-y-2 rounded-xl border border-bolt-border bg-bolt-surface p-3">
                <input
                  type="text"
                  value={newPlaceId}
                  onChange={(e) => setNewPlaceId(e.target.value)}
                  placeholder={t("profiles.place_id")}
                  className="w-full rounded-lg border border-bolt-border bg-bolt-bg px-2.5 py-1.5 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-bolt-accent focus:outline-none"
                />
                <input
                  type="text"
                  value={newDisplayName}
                  onChange={(e) => setNewDisplayName(e.target.value)}
                  placeholder={t("profiles.display_name")}
                  className="w-full rounded-lg border border-bolt-border bg-bolt-bg px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-bolt-accent focus:outline-none"
                />
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleCreateProfile()}
                    className="flex-1 rounded-lg bg-bolt-accent px-2.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-bolt-accent-hover"
                  >
                    {t("common.confirm")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowNewForm(false)}
                    className="rounded-lg border border-bolt-border px-2.5 py-1.5 text-xs text-zinc-400 hover:text-zinc-200"
                  >
                    {t("common.cancel")}
                  </button>
                </div>
              </div>
            ) : null}

            <div className="space-y-1.5">
              {gameProfiles.length === 0 ? (
                <p className="rounded-xl border border-dashed border-bolt-border px-3 py-4 text-center text-xs text-zinc-500">
                  {t("common.empty")}
                </p>
              ) : (
                gameProfiles.map((profile) => {
                  const key = profileKey(profile);
                  const active = selectedKey === key;
                  return (
                    <div
                      key={key}
                      className={`group flex items-center gap-2 rounded-xl border px-3 py-2 transition-colors ${
                        active
                          ? "border-bolt-accent/70 bg-bolt-accent/10 text-bolt-accent"
                          : "border-transparent bg-bolt-surface text-zinc-300 hover:border-bolt-border hover:text-zinc-100"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedKey(key)}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <Gamepad2 className="size-4 shrink-0" />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium">
                            {profile.displayName}
                          </p>
                          <p className="truncate font-mono text-[11px] text-zinc-500">
                            {profile.placeId}
                          </p>
                        </div>
                      </button>

                      {profile.placeId ? (
                        <button
                          type="button"
                          onClick={() => setConfirmDeletePlaceId(profile.placeId)}
                          aria-label={t("common.delete")}
                          className="rounded-md p-1 text-zinc-500 opacity-70 transition-colors hover:bg-bolt-card hover:text-rose-400 group-hover:opacity-100"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </aside>

        {/* Right Profile Editor */}
        <section className="space-y-5 rounded-2xl border border-bolt-border bg-bolt-card p-5">
          {!draft ? (
            <p className="py-12 text-center text-sm text-zinc-500">
              {t("common.loading")}
            </p>
          ) : (
            <>
              {/* Profile Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-bolt-border pb-4">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-bolt-accent/15 text-bolt-accent">
                    {draft.placeId === null ? (
                      <Globe className="size-4" />
                    ) : (
                      <SlidersHorizontal className="size-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <input
                      type="text"
                      value={draft.displayName}
                      onChange={(e) =>
                        setDraft({ ...draft, displayName: e.target.value })
                      }
                      aria-label={t("profiles.display_name")}
                      className="w-full max-w-xs rounded-lg border border-bolt-border bg-bolt-surface px-2.5 py-1 text-sm font-semibold text-zinc-100 focus:border-bolt-accent focus:outline-none"
                    />
                    <p className="mt-0.5 font-mono text-xs text-zinc-500">
                      {draft.placeId === null
                        ? t("profiles.global")
                        : `${t("profiles.place_id")}: ${draft.placeId}`}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave()}
                  className="inline-flex items-center gap-2 rounded-xl bg-bolt-accent px-4 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-bolt-accent-hover disabled:opacity-50"
                >
                  <Save className="size-4" />
                  {t("common.save")}
                </button>
              </div>

              {/* FFlags Section */}
              <div className="space-y-3">
                <h2 className="text-sm font-semibold text-zinc-200">
                  {t("profiles.fflags")} ({fflagEntries.length})
                </h2>

                {/* Pick from allowlist */}
                <div className="flex flex-wrap gap-2">
                  <select
                    value={selectedAllowlistFlag}
                    onChange={(e) => setSelectedAllowlistFlag(e.target.value)}
                    className="min-w-[220px] flex-1 rounded-xl border border-bolt-border bg-bolt-surface px-3 py-2 text-xs text-zinc-200 focus:border-bolt-accent focus:outline-none"
                  >
                    <option value="">{t("engine.allowlisted")}...</option>
                    {allowlist.map((def) => (
                      <option key={def.name} value={def.name}>
                        {def.name} ({def.category})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!selectedAllowlistFlag}
                    onClick={handleAddFromAllowlist}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-bolt-border bg-bolt-surface px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-bolt-accent/60 hover:text-bolt-accent disabled:opacity-40"
                  >
                    <Plus className="size-3.5" />
                    {t("common.apply")}
                  </button>
                </div>

                {/* Manual key/value add */}
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={customFlagKey}
                    onChange={(e) => setCustomFlagKey(e.target.value)}
                    placeholder="FFlag Key"
                    className="min-w-[180px] flex-1 rounded-xl border border-bolt-border bg-bolt-surface px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-bolt-accent focus:outline-none"
                  />
                  <input
                    type="text"
                    value={customFlagValue}
                    onChange={(e) => setCustomFlagValue(e.target.value)}
                    placeholder="Value"
                    className="w-36 rounded-xl border border-bolt-border bg-bolt-surface px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-bolt-accent focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={!customFlagKey.trim()}
                    onClick={handleAddCustomFlag}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-bolt-border bg-bolt-surface px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-bolt-accent/60 hover:text-bolt-accent disabled:opacity-40"
                  >
                    <Plus className="size-3.5" />
                    {t("common.confirm")}
                  </button>
                </div>

                {/* Current FFlag List */}
                {fflagEntries.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-bolt-border bg-bolt-surface/50 px-4 py-5 text-center text-xs text-zinc-500">
                    {t("common.empty")}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {fflagEntries.map(([name, value]) => {
                      const def = allowlistMap.get(name);
                      const isAllowlisted = def ? def.allowlisted : false;
                      const isBool =
                        typeof value === "boolean" || def?.valueType === "bool";
                      const description =
                        i18n.language === "en" && def?.descriptionEn
                          ? def.descriptionEn
                          : def?.description;

                      return (
                        <div
                          key={name}
                          className="flex flex-wrap items-center gap-3 rounded-xl border border-bolt-border bg-bolt-surface px-3.5 py-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="truncate font-mono text-xs font-medium text-zinc-100">
                                {name}
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                  isAllowlisted
                                    ? "bg-emerald-500/15 text-emerald-300"
                                    : "bg-rose-500/15 text-rose-300"
                                }`}
                              >
                                {isAllowlisted
                                  ? t("engine.allowlisted")
                                  : t("engine.blocked")}
                              </span>
                            </div>
                            {description ? (
                              <p className="mt-0.5 text-[11px] text-zinc-400">
                                {description}
                              </p>
                            ) : null}
                          </div>

                          <div className="flex items-center gap-2">
                            {isBool ? (
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateFlagValue(name, !Boolean(value))
                                }
                                className={`rounded-lg border px-3 py-1 font-mono text-xs font-medium transition-colors ${
                                  value
                                    ? "border-bolt-accent bg-bolt-accent/15 text-bolt-accent"
                                    : "border-bolt-border bg-bolt-card text-zinc-400"
                                }`}
                              >
                                {String(Boolean(value))}
                              </button>
                            ) : (
                              <input
                                type="text"
                                value={String(value ?? "")}
                                onChange={(e) =>
                                  handleUpdateFlagValue(
                                    name,
                                    parseValueByHint(e.target.value, def?.valueType),
                                  )
                                }
                                className="w-28 rounded-lg border border-bolt-border bg-bolt-card px-2.5 py-1 font-mono text-xs text-zinc-100 focus:border-bolt-accent focus:outline-none"
                              />
                            )}

                            <button
                              type="button"
                              onClick={() => handleRemoveFlag(name)}
                              aria-label={t("common.delete")}
                              className="rounded-lg p-1.5 text-zinc-500 transition-colors hover:bg-bolt-card hover:text-rose-400"
                            >
                              <X className="size-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Mod Override Section */}
              <div className="space-y-3 border-t border-bolt-border pt-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Package className="size-4 text-bolt-accent" />
                    <h2 className="text-sm font-semibold text-zinc-200">
                      {t("profiles.mods")}
                    </h2>
                  </div>

                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-zinc-300">
                    <input
                      type="checkbox"
                      checked={draft.enabledModIds !== null}
                      onChange={(e) =>
                        handleToggleModOverrideMode(e.target.checked)
                      }
                      className="size-4 rounded border-bolt-border accent-bolt-accent"
                    />
                    <span>
                      {draft.enabledModIds !== null
                        ? t("common.enabled")
                        : t("profiles.global")}
                    </span>
                  </label>
                </div>

                {draft.enabledModIds !== null ? (
                  mods.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-bolt-border bg-bolt-surface/50 px-4 py-4 text-center text-xs text-zinc-500">
                      {t("mods.empty")}
                    </p>
                  ) : (
                    <div className="grid gap-2 sm:grid-cols-2">
                      {mods.map((mod) => {
                        const checked = draft.enabledModIds?.includes(mod.id) ?? false;
                        return (
                          <button
                            key={mod.id}
                            type="button"
                            onClick={() => handleToggleModId(mod.id)}
                            className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-xs transition-colors ${
                              checked
                                ? "border-bolt-accent/70 bg-bolt-accent/10 text-zinc-100"
                                : "border-bolt-border bg-bolt-surface text-zinc-400 hover:border-zinc-600"
                            }`}
                          >
                            <span
                              className={`grid size-4 shrink-0 place-items-center rounded border ${
                                checked
                                  ? "border-bolt-accent bg-bolt-accent text-zinc-950"
                                  : "border-zinc-600"
                              }`}
                            >
                              {checked ? <Check className="size-3 stroke-[3]" /> : null}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-medium">{mod.name}</p>
                              <p className="truncate text-[11px] text-zinc-500">
                                {mod.category} · {mod.fileCount} {t("mods.files")}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )
                ) : null}
              </div>
            </>
          )}
        </section>
      </div>

      {/* Delete Confirmation Modal */}
      {confirmDeletePlaceId ? (
        <div className="fixed inset-0 z-40 grid place-items-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-bolt-border bg-bolt-card p-5 shadow-2xl">
            <h3 className="text-base font-semibold text-zinc-100">
              {t("common.delete")}
            </h3>
            <p className="mt-2 text-sm text-zinc-400">
              {t("profiles.delete_confirm")}
            </p>
            <p className="mt-1 font-mono text-xs text-zinc-500">
              {t("profiles.place_id")}: {confirmDeletePlaceId}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeletePlaceId(null)}
                className="rounded-xl border border-bolt-border bg-bolt-surface px-4 py-2 text-xs font-medium text-zinc-300 hover:text-zinc-100"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteProfile(confirmDeletePlaceId)}
                className="rounded-xl bg-rose-500 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-400"
              >
                {t("common.confirm")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
