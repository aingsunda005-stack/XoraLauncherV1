import { useEffect, useState } from 'react';
import { NexoraLogo } from './NexoraLogo';
import type {
  AccountsSnapshotResponse,
  ControlPreset,
  DownloadTaskItem,
  GameInstanceRecord,
  LauncherSettings,
  RenderersSnapshotResponse,
} from '../types';

export interface BootstrapPayload {
  settings: LauncherSettings | null;
  accounts: AccountsSnapshotResponse | null;
  instances: GameInstanceRecord[];
  renderers: RenderersSnapshotResponse | null;
  presets: ControlPreset[];
  downloads: DownloadTaskItem[];
}

interface LoadingScreenProps {
  onComplete: (data: BootstrapPayload) => void;
}

export function LoadingScreen({ onComplete }: LoadingScreenProps) {
  const [progress, setProgress] = useState(8);
  const [statusText, setStatusText] = useState('Menghubungkan ke Nexora Launcher core...');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      const payload: BootstrapPayload = {
        settings: null,
        accounts: null,
        instances: [],
        renderers: null,
        presets: [],
        downloads: [],
      };

      try {
        setStatusText('Memuat pengaturan launcher...');
        const settingsRes = await fetch('/api/settings');
        if (settingsRes.ok) {
          const data = await settingsRes.json();
          payload.settings = data.settings || null;
        }
        if (cancelled) return;
        setProgress(22);

        setStatusText('Memeriksa akun Microsoft & Offline...');
        const accRes = await fetch('/api/accounts');
        if (accRes.ok) {
          payload.accounts = (await accRes.json()) as AccountsSnapshotResponse;
        }
        if (cancelled) return;
        setProgress(40);

        setStatusText('Memindai instance Minecraft Java...');
        const instRes = await fetch('/api/instances');
        if (instRes.ok) {
          const data = await instRes.json();
          payload.instances = Array.isArray(data.instances) ? data.instances : [];
        }
        if (cancelled) return;
        setProgress(58);

        setStatusText('Mendeteksi backend renderer grafis...');
        const profileId = payload.settings?.gpuProfileId || 'adreno-740';
        const renRes = await fetch(`/api/renderers?profile=${encodeURIComponent(profileId)}&mcVersion=1.21.4`);
        if (renRes.ok) {
          payload.renderers = (await renRes.json()) as RenderersSnapshotResponse;
        }
        if (cancelled) return;
        setProgress(76);

        setStatusText('Memuat preset kontrol PojavLauncher & antrean unduhan...');
        const [ctrlRes, dlRes] = await Promise.all([
          fetch('/api/controls/presets'),
          fetch('/api/downloads'),
        ]);
        if (ctrlRes.ok) {
          const data = await ctrlRes.json();
          payload.presets = Array.isArray(data.presets) ? data.presets : [];
        }
        if (dlRes.ok) {
          const data = await dlRes.json();
          payload.downloads = Array.isArray(data.downloads) ? data.downloads : [];
        }
        if (cancelled) return;
        setProgress(100);
        setStatusText('Siap.');

        window.setTimeout(() => {
          if (!cancelled) onComplete(payload);
        }, 280);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Gagal memuat layanan backend Nexora.');
        window.setTimeout(() => {
          if (!cancelled) onComplete(payload);
        }, 900);
      }
    }

    bootstrap();
    return () => {
      cancelled = true;
    };
  }, [onComplete]);

  return (
    <div className="min-h-screen w-full flex flex-col items-center justify-center relative overflow-hidden nx-ambient-canvas px-6">
      <div
        className="w-72 h-72 rounded-full blur-3xl opacity-25 pointer-events-none absolute"
        style={{ background: 'radial-gradient(circle, #e11d48 0%, transparent 70%)' }}
        aria-hidden="true"
      />

      <div className="relative z-10 flex flex-col items-center text-center max-w-md w-full nx-page-enter">
        <div className="p-4 rounded-2xl nx-glass-elevated mb-6">
          <NexoraLogo size={54} />
        </div>

        <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-white">
          Nexora Launcher
        </h1>
        <p className="mt-2 text-sm text-zinc-400">
          Minecraft Java Edition · Landscape Android Engine
        </p>

        <div className="w-full mt-8 space-y-2.5">
          <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-rose-700 via-rose-500 to-rose-400 transition-all duration-300 ease-out"
              style={{ width: `${progress}%` }}
            />
          </div>

          <div className="flex items-center justify-between text-xs">
            <span className={error ? 'text-rose-400' : 'text-zinc-400'}>
              {error || statusText}
            </span>
            <span className="font-mono tabular-nums text-zinc-200">{progress}%</span>
          </div>
        </div>
      </div>
    </div>
  );
}
