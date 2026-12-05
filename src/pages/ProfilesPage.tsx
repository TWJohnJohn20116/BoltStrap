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
import { ToggleSwitch } from "@/components/ToggleSwitch";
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
    <div className="space-y-6 pb-6">
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-50">
          {t("profiles.title")}
        </h1>
        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          title={t("common.refresh")}
          aria-label={t("common.refresh")}
          className="inline-flex items-center gap-2 rounded-xl bg-bolt-card px-3 py-2 text-xs font-medium text-zinc-300 ring-1 ring-white/[0.07] transition-colors hover:bg-bolt-card-hover hover:text-zinc-100 disabled:opacity-45"
        >
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>{t("common.refresh")}</span>
        </button>
      </header>

      <div className="grid gap-6 lg:grid-cols-[240px_1fr]">
        {/* Left Frameless Capsule List */}
        <aside className="flex flex-col gap-5">
          {/* Global Profile */}
          <div className="space-y-1.5">
            <p className="px-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              {t("profiles.global")}
            </p>
            {globalProfile ? (
              <button
                type="button"
                onClick={() => setSelectedKey(GLOBAL_KEY)}
                className={`relative flex w-full items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-left text-sm font-medium transition-all ${
                  selectedKey === GLOBAL_KEY
                    ? "bg-white/[0.08] text-zinc-50 shadow-sm shadow-black/20"
                    : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100"
                }`}
              >
                {selectedKey === GLOBAL_KEY ? (
                  <span className="absolute top-2 bottom-2 left-0 w-[3px] rounded-r-full bg-bolt-accent shadow-[0_0_8px_rgba(245,158,11,0.7)]" />
                ) : null}
                <Globe
                  className={`size-4 shrink-0 ${
                    selectedKey === GLOBAL_KEY ? "text-bolt-accent" : "text-zinc-500"
                  }`}
                />
                <span className="truncate">{t("profiles.global")}</span>
              </button>
            ) : null}
          </div>

          {/* Per-Game Profiles */}
          <div className="flex flex-1 flex-col space-y-2">
            <div className="flex items-center justify-between px-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                {t("profiles.per_game")}
              </p>
              <button
                type="button"
                onClick={() => setShowNewForm((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded-full bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition-colors hover:bg-bolt-accent/15 hover:text-bolt-accent"
              >
                <Plus className="size-3" />
                <span>{t("profiles.new")}</span>
              </button>
            </div>

            {showNewForm ? (
              <div className="space-y-2 rounded-2xl bg-bolt-card p-3 ring-1 ring-white/[0.07]">
                <input
                  type="text"
                  value={newPlaceId}
                  onChange={(e) => setNewPlaceId(e.target.value)}
                  placeholder={t("profiles.place_id")}
                  className="w-full rounded-xl bg-bolt-bg/80 px-3 py-2 font-mono text-xs text-zinc-100 ring-1 ring-white/[0.07] placeholder:text-zinc-500 focus:ring-bolt-accent/60 focus:outline-none"
                />
                <input
                  type="text"
                  value={newDisplayName}
                  onChange={(e) => setNewDisplayName(e.target.value)}
                  placeholder={t("profiles.display_name")}
                  className="w-full rounded-xl bg-bolt-bg/80 px-3 py-2 text-xs text-zinc-100 ring-1 ring-white/[0.07] placeholder:text-zinc-500 focus:ring-bolt-accent/60 focus:outline-none"
                />
                <div className="flex gap-1.5 pt-0.5">
                  <button
                    type="button"
                    onClick={() => void handleCreateProfile()}
                    className="flex-1 rounded-xl bg-bolt-accent px-3 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-bolt-accent-hover"
                  >
                    {t("common.confirm")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowNewForm(false)}
                    className="rounded-xl bg-white/[0.05] px-3 py-1.5 text-xs text-zinc-400 transition-colors hover:bg-white/[0.09] hover:text-zinc-200"
                  >
                    {t("common.cancel")}
                  </button>
                </div>
              </div>
            ) : null}

            <div className="space-y-1">
              {gameProfiles.length === 0 ? (
                <p className="rounded-xl bg-bolt-surface/50 px-3 py-5 text-center text-xs text-zinc-500">
                  {t("common.empty")}
                </p>
              ) : (
                gameProfiles.map((profile) => {
                  const key = profileKey(profile);
                  const active = selectedKey === key;
                  return (
                    <div
                      key={key}
                      className={`group relative flex items-center gap-2 rounded-xl px-3 py-2 transition-all ${
                        active
                          ? "bg-white/[0.08] text-zinc-50 shadow-sm shadow-black/20"
                          : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100"
                      }`}
                    >
                      {active ? (
                        <span className="absolute top-2 bottom-2 left-0 w-[3px] rounded-r-full bg-bolt-accent shadow-[0_0_8px_rgba(245,158,11,0.7)]" />
                      ) : null}

                      <button
                        type="button"
                        onClick={() => setSelectedKey(key)}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        <Gamepad2
                          className={`size-4 shrink-0 ${
                            active ? "text-bolt-accent" : "text-zinc-500"
                          }`}
                        />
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
                          className="rounded-lg p-1 text-zinc-500 opacity-0 transition-all hover:bg-rose-500/15 hover:text-rose-300 focus-visible:opacity-100 group-hover:opacity-100"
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

        {/* Right Profile Editor Surface */}
        <section className="rounded-2xl bg-bolt-card p-6 ring-1 ring-white/[0.06]">
          {!draft ? (
            <p className="py-14 text-center text-sm text-zinc-500">
              {t("common.loading")}
            </p>
          ) : (
            <div className="space-y-6">
              {/* Profile Header */}
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-bolt-border pb-5">
                <div className="flex min-w-0 flex-1 items-center gap-3.5">
                  <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-bolt-accent/15 text-bolt-accent">
                    {draft.placeId === null ? (
                      <Globe className="size-5" />
                    ) : (
                      <SlidersHorizontal className="size-5" />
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
                      className="w-full max-w-xs rounded-lg bg-bolt-surface/80 px-3 py-1.5 text-sm font-semibold text-zinc-100 ring-1 ring-white/[0.07] transition-colors focus:ring-bolt-accent/60 focus:outline-none"
                    />
                    <p className="mt-1 font-mono text-xs text-zinc-500">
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
                  className="inline-flex items-center gap-2 rounded-xl bg-bolt-accent px-4 py-2 text-xs font-semibold text-zinc-950 shadow-sm shadow-bolt-accent/20 transition-all hover:bg-bolt-accent-hover active:scale-[0.98] disabled:opacity-45"
                >
                  <Save className="size-3.5" />
                  <span>{saving ? t("common.loading") : t("common.save")}</span>
                </button>
              </div>

              {/* FFlags Section */}
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-zinc-100">
                    {t("profiles.fflags")}
                  </h2>
                  <span className="rounded-full bg-white/[0.06] px-2.5 py-0.5 font-mono text-[11px] text-zinc-400">
                    {fflagEntries.length}
                  </span>
                </div>

                {/* Add FFlag Controls */}
                <div className="space-y-2.5">
                  <div className="flex flex-wrap gap-2">
                    <select
                      value={selectedAllowlistFlag}
                      onChange={(e) => setSelectedAllowlistFlag(e.target.value)}
                      className="min-w-[220px] flex-1 rounded-xl bg-bolt-surface px-3.5 py-2 text-xs text-zinc-200 ring-1 ring-white/[0.07] focus:ring-bolt-accent/60 focus:outline-none"
                    >
                      <option value="" className="bg-bolt-card">
                        {t("engine.allowlisted")}…
                      </option>
                      {allowlist.map((def) => (
                        <option key={def.name} value={def.name} className="bg-bolt-card">
                          {def.name} ({def.category})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!selectedAllowlistFlag}
                      onClick={handleAddFromAllowlist}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-white/[0.06] px-3.5 py-2 text-xs font-medium text-zinc-200 ring-1 ring-white/[0.07] transition-colors hover:bg-bolt-accent/15 hover:text-bolt-accent disabled:opacity-40"
                    >
                      <Plus className="size-3.5" />
                      <span>{t("common.apply")}</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={customFlagKey}
                      onChange={(e) => setCustomFlagKey(e.target.value)}
                      placeholder="FFlag Key"
                      className="min-w-[180px] flex-1 rounded-xl bg-bolt-surface px-3.5 py-2 font-mono text-xs text-zinc-100 ring-1 ring-white/[0.07] placeholder:text-zinc-500 focus:ring-bolt-accent/60 focus:outline-none"
                    />
                    <input
                      type="text"
                      value={customFlagValue}
                      onChange={(e) => setCustomFlagValue(e.target.value)}
                      placeholder="Value"
                      className="w-36 rounded-xl bg-bolt-surface px-3.5 py-2 font-mono text-xs text-zinc-100 ring-1 ring-white/[0.07] placeholder:text-zinc-500 focus:ring-bolt-accent/60 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={!customFlagKey.trim()}
                      onClick={handleAddCustomFlag}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-white/[0.06] px-3.5 py-2 text-xs font-medium text-zinc-200 ring-1 ring-white/[0.07] transition-colors hover:bg-bolt-accent/15 hover:text-bolt-accent disabled:opacity-40"
                    >
                      <Plus className="size-3.5" />
                      <span>{t("common.confirm")}</span>
                    </button>
                  </div>
                </div>

                {/* Current FFlag List */}
                {fflagEntries.length === 0 ? (
                  <p className="rounded-xl bg-bolt-surface/60 px-4 py-6 text-center text-xs text-zinc-500">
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
                          className="flex flex-wrap items-center gap-3 rounded-xl bg-bolt-surface/90 px-4 py-3 transition-colors hover:bg-bolt-surface"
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

                          <div className="flex items-center gap-3">
                            {isBool ? (
                              <ToggleSwitch
                                checked={Boolean(value)}
                                onChange={(checked) =>
                                  handleUpdateFlagValue(name, checked)
                                }
                                ariaLabel={name}
                              />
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
                                className="w-28 rounded-lg bg-bolt-bg/80 px-2.5 py-1.5 font-mono text-xs text-zinc-100 ring-1 ring-white/[0.08] focus:ring-bolt-accent/60 focus:outline-none"
                              />
                            )}

                            <button
                              type="button"
                              onClick={() => handleRemoveFlag(name)}
                              aria-label={t("common.delete")}
                              className="rounded-lg p-1.5 text-zinc-500 transition-colors hover:bg-rose-500/15 hover:text-rose-300"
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
              <div className="space-y-4 border-t border-bolt-border pt-6">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-2">
                    <Package className="size-4 text-bolt-accent" />
                    <h2 className="text-sm font-semibold text-zinc-100">
                      {t("profiles.mods")}
                    </h2>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="text-xs text-zinc-400">
                      {draft.enabledModIds !== null
                        ? t("common.enabled")
                        : t("profiles.global")}
                    </span>
                    <ToggleSwitch
                      checked={draft.enabledModIds !== null}
                      onChange={handleToggleModOverrideMode}
                      ariaLabel={t("profiles.mods")}
                    />
                  </div>
                </div>

                {draft.enabledModIds !== null ? (
                  mods.length === 0 ? (
                    <p className="rounded-xl bg-bolt-surface/60 px-4 py-6 text-center text-xs text-zinc-500">
                      {t("mods.empty")}
                    </p>
                  ) : (
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {mods.map((mod) => {
                        const checked = draft.enabledModIds?.includes(mod.id) ?? false;
                        return (
                          <button
                            key={mod.id}
                            type="button"
                            onClick={() => handleToggleModId(mod.id)}
                            className={`flex items-center gap-3 rounded-xl px-3.5 py-3 text-left text-xs transition-all ${
                              checked
                                ? "bg-bolt-accent/12 text-zinc-100 ring-1 ring-bolt-accent/50"
                                : "bg-bolt-surface/80 text-zinc-400 ring-1 ring-white/[0.05] hover:bg-bolt-surface hover:text-zinc-200"
                            }`}
                          >
                            <span
                              className={`grid size-4 shrink-0 place-items-center rounded-md transition-colors ${
                                checked
                                  ? "bg-bolt-accent text-zinc-950"
                                  : "bg-white/[0.07]"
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
            </div>
          )}
        </section>
      </div>

      {/* Delete Confirmation Modal */}
      {confirmDeletePlaceId ? (
        <div className="fixed inset-0 z-40 grid place-items-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl bg-bolt-card p-6 ring-1 ring-white/[0.1] shadow-2xl">
            <h3 className="text-base font-semibold text-zinc-100">
              {t("common.delete")}
            </h3>
            <p className="mt-2 text-sm text-zinc-400">
              {t("profiles.delete_confirm")}
            </p>
            <p className="mt-1.5 font-mono text-xs text-zinc-500">
              {t("profiles.place_id")}: {confirmDeletePlaceId}
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeletePlaceId(null)}
                className="rounded-xl bg-white/[0.06] px-4 py-2 text-xs font-medium text-zinc-300 transition-colors hover:bg-white/[0.1] hover:text-zinc-100"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteProfile(confirmDeletePlaceId)}
                className="rounded-xl bg-rose-500 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-400"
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
