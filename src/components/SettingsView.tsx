import { useEffect, useState } from 'react';
import { CheckCircle2, Code2, FolderCode, Save, ShieldCheck } from 'lucide-react';
import type { LauncherSettings, NexoraPageId } from '../types';

interface SettingsViewProps {
  settings: LauncherSettings;
  onSave: (patch: Partial<LauncherSettings>) => Promise<void>;
  onNavigate: (page: NexoraPageId) => void;
}

export function SettingsView({ settings, onSave, onNavigate }: SettingsViewProps) {
  const [draft, setDraft] = useState<LauncherSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const maxRam = draft.deviceAbi === 'armeabi-v7a' ? 1536 : 8192;

  const handleSubmit = async () => {
    setSaving(true);
    setSavedNotice(false);
    try {
      await onSave(draft);
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 2600);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 nx-page-enter">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/10 pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold text-white">Settings</h1>
          <p className="text-sm text-zinc-400 mt-1">
            Pengaturan global launcher yang disimpan persisten di backend.
          </p>
        </div>

        <button
          type="button"
          onClick={handleSubmit}
          disabled={saving}
          className="nx-crimson-btn px-5 py-2.5 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
        >
          <Save className="w-4 h-4" aria-hidden="true" />
          {saving ? 'Menyimpan...' : 'Simpan Pengaturan'}
        </button>
      </div>

      {savedNotice && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/35 text-xs text-emerald-200 inline-flex items-center gap-2 w-full">
          <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
          Pengaturan berhasil disimpan.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* JVM & Memory */}
        <section className="nx-glass rounded-2xl p-6 space-y-5">
          <h2 className="font-display text-base font-semibold text-white">JVM &amp; Memori</h2>

          <label className="block space-y-1.5">
            <span className="text-xs text-zinc-300">Arsitektur Perangkat (ABI)</span>
            <select
              value={draft.deviceAbi}
              onChange={(e) =>
                setDraft((p) => ({
                  ...p,
                  deviceAbi: e.target.value as 'arm64-v8a' | 'armeabi-v7a',
                }))
              }
              className="w-full h-10 px-3 rounded-xl bg-[#0b0b10] border border-white/10 text-sm text-white"
            >
              <option value="arm64-v8a">arm64-v8a (64-bit, maks 8192 MB)</option>
              <option value="armeabi-v7a">armeabi-v7a (32-bit, maks 1536 MB)</option>
            </select>
          </label>

          <div className="space-y-2">
            <div className="flex justify-between text-xs">
              <span className="text-zinc-300">Default RAM Allocation</span>
              <span className="font-mono tabular-nums text-rose-300">
                {Math.min(draft.defaultRamMb, maxRam)} MB
              </span>
            </div>
            <input
              type="range"
              min={256}
              max={maxRam}
              step={128}
              value={Math.min(draft.defaultRamMb, maxRam)}
              onChange={(e) => setDraft((p) => ({ ...p, defaultRamMb: Number(e.target.value) }))}
              className="w-full accent-rose-600 cursor-pointer"
            />
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs text-zinc-300">Argumen JVM Tambahan</span>
            <textarea
              rows={3}
              value={draft.extraJvmArgs}
              onChange={(e) => setDraft((p) => ({ ...p, extraJvmArgs: e.target.value }))}
              className="w-full p-3 rounded-xl bg-[#0b0b10] border border-white/10 text-xs font-mono text-zinc-200 resize-none"
            />
          </label>

          <label className="flex items-center justify-between gap-4 text-xs text-zinc-300 cursor-pointer">
            <span>Izinkan Java 25 (eksperimental, tidak dipaksakan)</span>
            <input
              type="checkbox"
              checked={draft.allowExperimentalJava25}
              onChange={(e) =>
                setDraft((p) => ({ ...p, allowExperimentalJava25: e.target.checked }))
              }
              className="accent-rose-600 w-4 h-4"
            />
          </label>
        </section>

        {/* Display, Overlay & Experience */}
        <section className="nx-glass rounded-2xl p-6 space-y-5">
          <h2 className="font-display text-base font-semibold text-white">Layar, Overlay &amp; Pengalaman</h2>

          <div className="grid grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs text-zinc-300">Lebar Resolusi (px)</span>
              <input
                type="number"
                min={640}
                max={3840}
                value={draft.resolutionWidth}
                onChange={(e) => setDraft((p) => ({ ...p, resolutionWidth: Number(e.target.value) }))}
                className="w-full h-10 px-3 rounded-xl bg-[#0b0b10] border border-white/10 text-sm font-mono tabular-nums text-white"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs text-zinc-300">Tinggi Resolusi (px)</span>
              <input
                type="number"
                min={360}
                max={2160}
                value={draft.resolutionHeight}
                onChange={(e) => setDraft((p) => ({ ...p, resolutionHeight: Number(e.target.value) }))}
                className="w-full h-10 px-3 rounded-xl bg-[#0b0b10] border border-white/10 text-sm font-mono tabular-nums text-white"
              />
            </label>
          </div>

          <div className="space-y-2">
            <div className="flex justify-between text-xs">
              <span className="text-zinc-300">Transparansi Overlay Kontrol Default</span>
              <span className="font-mono tabular-nums text-rose-300">
                {Math.round(draft.overlayOpacityDefault * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.15}
              max={1}
              step={0.05}
              value={draft.overlayOpacityDefault}
              onChange={(e) =>
                setDraft((p) => ({ ...p, overlayOpacityDefault: Number(e.target.value) }))
              }
              className="w-full accent-rose-600 cursor-pointer"
            />
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs text-zinc-300">Intensitas Glow Crimson</span>
            <select
              value={draft.glowIntensity}
              onChange={(e) =>
                setDraft((p) => ({
                  ...p,
                  glowIntensity: e.target.value as LauncherSettings['glowIntensity'],
                }))
              }
              className="w-full h-10 px-3 rounded-xl bg-[#0b0b10] border border-white/10 text-sm text-white"
            >
              <option value="minimal">Minimal</option>
              <option value="subtle">Subtle (Rekomendasi)</option>
              <option value="normal">Normal</option>
            </select>
          </label>

          <div className="space-y-3 pt-1">
            <label className="flex items-center justify-between gap-4 text-xs text-zinc-300 cursor-pointer">
              <span>Tampilkan overlay kontrol saat game dibuka</span>
              <input
                type="checkbox"
                checked={draft.showTouchOverlayDefault}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, showTouchOverlayDefault: e.target.checked }))
                }
                className="accent-rose-600 w-4 h-4"
              />
            </label>
            <label className="flex items-center justify-between gap-4 text-xs text-zinc-300 cursor-pointer">
              <span>Pertahankan proses game saat kembali ke launcher</span>
              <input
                type="checkbox"
                checked={draft.keepProcessAliveOnReturn}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, keepProcessAliveOnReturn: e.target.checked }))
                }
                className="accent-rose-600 w-4 h-4"
              />
            </label>
            <label className="flex items-center justify-between gap-4 text-xs text-zinc-300 cursor-pointer">
              <span>Tampilkan Welcome Screen saat startup</span>
              <input
                type="checkbox"
                checked={draft.showWelcomeOnStartup}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, showWelcomeOnStartup: e.target.checked }))
                }
                className="accent-rose-600 w-4 h-4"
              />
            </label>
          </div>
        </section>
      </div>

      {/* Preserved Developer & Verification Tools */}
      <section className="nx-glass rounded-2xl p-6 space-y-4">
        <h2 className="font-display text-base font-semibold text-white">
          Inspeksi Proyek Android &amp; Verifikasi
        </h2>
        <p className="text-xs text-zinc-400">
          Akses kode sumber Kotlin/Rust/C++, arsitektur sistem, serta laporan verifikasi proyek.
        </p>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => onNavigate('files')}
            className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-zinc-200 inline-flex items-center gap-2 cursor-pointer"
          >
            <FolderCode className="w-4 h-4 text-rose-400" aria-hidden="true" />
            Source Files
          </button>
          <button
            type="button"
            onClick={() => onNavigate('architecture')}
            className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-zinc-200 inline-flex items-center gap-2 cursor-pointer"
          >
            <Code2 className="w-4 h-4 text-rose-400" aria-hidden="true" />
            Architecture
          </button>
          <button
            type="button"
            onClick={() => onNavigate('verification')}
            className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-zinc-200 inline-flex items-center gap-2 cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4 text-rose-400" aria-hidden="true" />
            Verification Suite
          </button>
          <button
            type="button"
            onClick={() => onNavigate('launch-console')}
            className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-zinc-200 inline-flex items-center gap-2 cursor-pointer"
          >
            <Code2 className="w-4 h-4 text-rose-400" aria-hidden="true" />
            Launch Engine Console
          </button>
        </div>
      </section>
    </div>
  );
}
