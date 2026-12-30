import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Eye,
  EyeOff,
  FileText,
  Gamepad2,
  MousePointer2,
  OctagonX,
  RefreshCw,
  Square,
  Terminal,
} from 'lucide-react';
import type { ControlPreset, GameInstanceRecord, LauncherSettings } from '../types';

interface GameLaunchScreenProps {
  instance: GameInstanceRecord | null;
  preset: ControlPreset | null;
  settings: LauncherSettings;
  launchStatus: {
    state: string;
    message?: string;
    code?: string;
    exitCode?: number | null;
    stdout?: string[];
    stderr?: string[];
  } | null;
  launching: boolean;
  onRetryLaunch: () => void;
  onStop: (force: boolean) => void;
  onReturnToLauncher: () => void;
  onOpenLogs: () => void;
}

export function GameLaunchScreen({
  instance,
  preset,
  settings,
  launchStatus,
  launching,
  onRetryLaunch,
  onStop,
  onReturnToLauncher,
  onOpenLogs,
}: GameLaunchScreenProps) {
  const [showOverlay, setShowOverlay] = useState(settings.showTouchOverlayDefault);
  const [overlayOpacity, setOverlayOpacity] = useState(settings.overlayOpacityDefault);
  const [showDiagnostic, setShowDiagnostic] = useState(false);
  const [virtualMouseOn, setVirtualMouseOn] = useState(false);
  const [pressedIds, setPressedIds] = useState<Record<string, boolean>>({});
  const [lastInput, setLastInput] = useState<string>('Siap menerima input kontrol sentuh / HID');

  useEffect(() => {
    setShowOverlay(settings.showTouchOverlayDefault);
    setOverlayOpacity(settings.overlayOpacityDefault);
  }, [settings.showTouchOverlayDefault, settings.overlayOpacityDefault]);

  const buttons = preset?.buttons || [];

  const handlePress = (id: string, label: string, down: boolean, kind?: string) => {
    setPressedIds((prev) => ({ ...prev, [id]: down }));
    if (down) {
      if (kind === 'virtual_mouse_toggle') {
        setVirtualMouseOn((v) => !v);
      }
      setLastInput(`Input: ${label}`);
    }
  };

  const stateLabel = launching
    ? 'Menjalankan Preflight & JVM Host...'
    : launchStatus?.state === 'running'
    ? 'Proses JVM Aktif'
    : launchStatus?.state === 'blocked' || launchStatus?.code === 'NATIVE_HOST_UNAVAILABLE'
    ? 'Menunggu Runtime Android Native'
    : launchStatus?.state || 'Siap';

  return (
    <div className="fixed inset-0 z-50 bg-[#050507] overflow-hidden select-none">
      {/* Full-viewport landscape game surface (NO launcher chrome covering the game) */}
      <img
        src="/src/assets/images/nexora_launch_surface_1798657693893.jpg"
        alt="Surface viewport game landscape Nexora Launcher"
        referrerPolicy="no-referrer"
        className="absolute inset-0 w-full h-full object-cover object-center opacity-90"
      />
      <div
        className="absolute inset-0 bg-gradient-to-b from-black/45 via-transparent to-black/65 pointer-events-none"
        aria-hidden="true"
      />

      {/* Real PojavLauncher-style Touch Controls Overlay */}
      {showOverlay && (
        <div
          className="absolute inset-0 z-20"
          style={{ opacity: overlayOpacity }}
          aria-label="Overlay kontrol sentuh game"
        >
          {buttons.map((btn) => {
            const isPressed = Boolean(pressedIds[btn.id]);
            const w = Math.max(28, btn.widthDp * btn.scale);
            const h = Math.max(28, btn.heightDp * btn.scale);
            const isCircle = btn.kind === 'joystick';
            return (
              <button
                key={btn.id}
                type="button"
                onPointerDown={() => handlePress(btn.id, btn.label, true, btn.kind)}
                onPointerUp={() => handlePress(btn.id, btn.label, false, btn.kind)}
                onPointerLeave={() => handlePress(btn.id, btn.label, false, btn.kind)}
                onPointerCancel={() => handlePress(btn.id, btn.label, false, btn.kind)}
                style={{
                  position: 'absolute',
                  left: `${btn.xNorm * 100}%`,
                  top: `${btn.yNorm * 100}%`,
                  width: `${w}px`,
                  height: `${h}px`,
                  transform: 'translate(-50%, -50%)',
                }}
                className={`flex items-center justify-center text-[11px] font-mono font-semibold border transition-transform cursor-pointer backdrop-blur-md ${
                  isCircle ? 'rounded-full' : 'rounded-xl'
                } ${
                  isPressed
                    ? 'bg-rose-600/65 border-rose-300 text-white scale-95'
                    : btn.kind === 'touchpad'
                    ? 'bg-white/[0.04] border-dashed border-white/25 text-zinc-300/70'
                    : 'bg-black/45 border-white/20 text-zinc-100 hover:border-rose-400/60'
                }`}
              >
                {btn.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Virtual Mouse indicator */}
      {virtualMouseOn && (
        <div
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-30 pointer-events-none text-rose-400"
          aria-hidden="true"
        >
          <MousePointer2 className="w-5 h-5 drop-shadow-[0_0_8px_rgba(225,29,72,0.85)]" />
        </div>
      )}

      {/* Minimal Top Floating Bar (auto-compact, never blocks center playfield) */}
      <div className="absolute top-3 left-3 right-3 z-40 flex items-center justify-between gap-3 pointer-events-none">
        <div className="pointer-events-auto flex items-center gap-2 px-3 py-1.5 rounded-xl bg-black/55 backdrop-blur-xl border border-white/15">
          <button
            type="button"
            onClick={onReturnToLauncher}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-100 hover:text-rose-300 cursor-pointer whitespace-nowrap px-1.5 py-1"
            title={
              settings.keepProcessAliveOnReturn
                ? 'Kembali ke launcher tanpa mematikan proses'
                : 'Kembali ke launcher'
            }
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Launcher
          </button>
          <span className="h-4 w-px bg-white/15" aria-hidden="true" />
          <span className="text-xs text-zinc-200 font-medium truncate max-w-[180px]">
            {instance ? instance.name : 'Game Surface'}
          </span>
        </div>

        <div className="pointer-events-auto flex items-center gap-2 px-3 py-1.5 rounded-xl bg-black/55 backdrop-blur-xl border border-white/15">
          <button
            type="button"
            onClick={() => setShowOverlay((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-100 hover:text-rose-300 cursor-pointer whitespace-nowrap px-2 py-1"
          >
            {showOverlay ? <Eye className="w-3.5 h-3.5 text-rose-400" /> : <EyeOff className="w-3.5 h-3.5 text-zinc-400" />}
            {showOverlay ? 'Sembunyikan' : 'Tampilkan'} Overlay
          </button>

          {showOverlay && (
            <input
              type="range"
              min={0.15}
              max={1}
              step={0.05}
              value={overlayOpacity}
              onChange={(e) => setOverlayOpacity(Number(e.target.value))}
              className="w-20 accent-rose-500 hidden sm:block cursor-pointer"
              aria-label="Transparansi overlay kontrol"
            />
          )}

          <button
            type="button"
            onClick={() => setShowDiagnostic((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-200 hover:text-rose-300 cursor-pointer whitespace-nowrap px-2 py-1"
          >
            <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
            Status
          </button>

          <button
            type="button"
            onClick={onOpenLogs}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-200 hover:text-rose-300 cursor-pointer whitespace-nowrap px-2 py-1"
          >
            <FileText className="w-3.5 h-3.5" aria-hidden="true" />
            Logs
          </button>

          <button
            type="button"
            onClick={() => onStop(false)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs text-zinc-100 cursor-pointer whitespace-nowrap"
          >
            <Square className="w-3 h-3" aria-hidden="true" />
            Stop
          </button>
        </div>
      </div>

      {/* Honest minimal status corner chip */}
      <div className="absolute bottom-3 left-3 z-40 pointer-events-auto flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-black/55 backdrop-blur-xl border border-white/10 text-[11px] text-zinc-300">
        <Gamepad2 className="w-3.5 h-3.5 text-rose-400" aria-hidden="true" />
        <span>{stateLabel}</span>
        <span className="text-zinc-600">·</span>
        <span className="font-mono text-zinc-400">{lastInput}</span>
      </div>

      {/* Optional Diagnostic Drawer (only visible when user clicks "Status") */}
      {showDiagnostic && (
        <div className="absolute right-4 top-16 z-40 w-[min(420px,calc(100vw-2rem))] nx-glass-elevated rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-white">Diagnostik Peluncuran Asli</h2>
            <button
              type="button"
              onClick={() => setShowDiagnostic(false)}
              className="text-xs text-zinc-400 hover:text-white cursor-pointer"
            >
              Tutup
            </button>
          </div>

          <p className="text-xs text-zinc-300 leading-relaxed">
            {launchStatus?.message ||
              'Nexora tidak menjalankan simulasi Minecraft palsu. Di perangkat Android asli, tombol Play memanggil libjvm.so melalui JNI Launch Host.'}
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onRetryLaunch}
              className="nx-crimson-btn px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Coba Launch
            </button>
            <button
              type="button"
              onClick={() => onStop(true)}
              className="px-3.5 py-2 rounded-xl text-xs font-medium bg-rose-950/60 border border-rose-500/40 text-rose-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <OctagonX className="w-3.5 h-3.5" aria-hidden="true" />
              Force Stop
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
