import { ArrowRight, ShieldCheck, UserRound } from 'lucide-react';
import { NexoraLogo } from './NexoraLogo';
import type { AccountView } from '../types';

interface WelcomeScreenProps {
  activeAccount: AccountView | null;
  instanceCount: number;
  skipWelcome: boolean;
  onToggleSkipWelcome: (next: boolean) => void;
  onMicrosoftLogin: () => void;
  onOfflineLogin: () => void;
  onEnterHome: () => void;
}

export function WelcomeScreen({
  activeAccount,
  instanceCount,
  skipWelcome,
  onToggleSkipWelcome,
  onMicrosoftLogin,
  onOfflineLogin,
  onEnterHome,
}: WelcomeScreenProps) {
  return (
    <div className="min-h-screen w-full relative overflow-hidden bg-[#060608] flex items-stretch">
      {/* Full-bleed landscape backdrop with graceful fallback */}
      <img
        src="/src/assets/images/nexora_welcome_banner_1798657693489.jpg"
        alt="Benteng obsidian gelap dengan cahaya crimson"
        referrerPolicy="no-referrer"
        className="absolute inset-0 w-full h-full object-cover object-right opacity-85"
      />
      <div
        className="absolute inset-0 bg-gradient-to-r from-[#060608] via-[#060608]/88 to-[#060608]/25"
        aria-hidden="true"
      />
      <div
        className="absolute inset-0 bg-gradient-to-t from-[#060608] via-transparent to-[#060608]/55"
        aria-hidden="true"
      />

      <div className="relative z-10 flex-1 max-w-[1440px] mx-auto px-8 lg:px-14 py-10 flex flex-col justify-between nx-page-enter">
        {/* Minimal brand row */}
        <div className="flex items-center justify-between gap-6">
          <div className="flex items-center gap-3">
            <NexoraLogo size={34} />
            <span className="font-display text-lg font-semibold tracking-tight text-white">
              Nexora Launcher
            </span>
          </div>
          <div className="text-xs text-zinc-400 tabular-nums">
            <span>{instanceCount} instance</span>
            <span className="mx-2 text-zinc-600">·</span>
            <span>{activeAccount ? activeAccount.username : 'Belum login'}</span>
          </div>
        </div>

        {/* Focal Welcome Hero */}
        <div className="max-w-xl space-y-6 my-auto py-8">
          <p className="text-xs font-medium tracking-wide text-rose-400">
            Minecraft Java Edition untuk Landscape Android
          </p>
          <h1
            className="font-display text-4xl sm:text-5xl lg:text-[56px] font-semibold leading-[1.06] tracking-tight text-white"
            style={{ textWrap: 'balance' }}
          >
            Semua Mod, Renderer, dan Kontrol dalam Satu Ruang
          </h1>
          <p className="text-[15px] leading-relaxed text-zinc-300 max-w-lg">
            Masuk dengan akun Microsoft resmi atau lanjutkan menggunakan profil Offline yang terpisah secara aman. Kelola versi Minecraft Java, Fabric, Forge, NeoForge, Quilt, shader, modpack, dan tata letak tombol PojavLauncher.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={onMicrosoftLogin}
              className="nx-crimson-btn inline-flex items-center gap-2.5 px-5 py-3 rounded-xl text-sm font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
              Login with Microsoft
            </button>

            <button
              type="button"
              onClick={onOfflineLogin}
              className="nx-glass inline-flex items-center gap-2.5 px-5 py-3 rounded-xl text-sm font-medium text-zinc-100 hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <UserRound className="w-4 h-4 text-zinc-300" aria-hidden="true" />
              Continue with Offline Account
            </button>
          </div>

          <div className="pt-2 flex flex-wrap items-center gap-6">
            <button
              type="button"
              onClick={onEnterHome}
              className="inline-flex items-center gap-2 text-sm font-medium text-zinc-200 hover:text-rose-300 transition-colors cursor-pointer whitespace-nowrap"
            >
              Masuk ke Home Dashboard
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>

            <label className="inline-flex items-center gap-2 text-xs text-zinc-400 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={skipWelcome}
                onChange={(e) => onToggleSkipWelcome(e.target.checked)}
                className="accent-rose-600 rounded w-3.5 h-3.5"
              />
              Lewati layar sambutan saat dibuka lagi
            </label>
          </div>
        </div>

        {/* Quiet bottom metadata */}
        <div className="flex flex-wrap items-center justify-between gap-4 pt-6 border-t border-white/10 text-xs text-zinc-400">
          <span>Dukungan resmi Mojang, Modrinth, dan CurseForge API</span>
          <span>ARM64 &amp; ARMv7 · JNI Launch Host</span>
        </div>
      </div>
    </div>
  );
}
