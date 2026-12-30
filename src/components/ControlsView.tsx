import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Download,
  Edit3,
  Gamepad2,
  Keyboard,
  Mouse,
  Play,
  Plus,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ControlButtonKind, ControlPreset, TouchControlButton } from '../types';

interface ControlsViewProps {
  onOpenFile: (path: string) => void;
}

const KEY_LIBRARY: Array<{ label: string; kind: ControlButtonKind; code: number; mouseBtn?: number | null }> = [
  { label: 'W', kind: 'key', code: 87 },
  { label: 'A', kind: 'key', code: 65 },
  { label: 'S', kind: 'key', code: 83 },
  { label: 'D', kind: 'key', code: 68 },
  { label: 'SPACE', kind: 'key', code: 32 },
  { label: 'SHIFT', kind: 'key', code: 340 },
  { label: 'CTRL', kind: 'key', code: 341 },
  { label: 'E', kind: 'key', code: 69 },
  { label: 'Q', kind: 'key', code: 81 },
  { label: 'F', kind: 'key', code: 70 },
  { label: 'F1', kind: 'key', code: 290 },
  { label: 'F3', kind: 'key', code: 292 },
  { label: 'F5', kind: 'key', code: 294 },
  { label: 'ESC', kind: 'key', code: 256 },
  { label: 'T', kind: 'key', code: 84 },
  { label: 'ENT', kind: 'key', code: 257 },
  { label: 'PRI', kind: 'mouse_left', code: 0, mouseBtn: 0 },
  { label: 'SEC', kind: 'mouse_right', code: 0, mouseBtn: 1 },
  { label: 'MID', kind: 'mouse_middle', code: 0, mouseBtn: 2 },
  { label: 'SCR+', kind: 'scroll_up', code: 0 },
  { label: 'SCR-', kind: 'scroll_down', code: 0 },
  ...Array.from({ length: 9 }, (_, i) => ({ label: String(i + 1), kind: 'key' as ControlButtonKind, code: 49 + i })),
];

interface ConnectedGamepadInfo {
  id: string;
  index: number;
  family: 'xbox' | 'playstation' | 'generic_hid';
  axes: number[];
  pressedButtons: number[];
}

export function ControlsView({ onOpenFile }: ControlsViewProps) {
  const [presets, setPresets] = useState<ControlPreset[]>([]);
  const [activePreset, setActivePreset] = useState<ControlPreset | null>(null);
  const [editMode, setEditMode] = useState<boolean>(true);
  const [selectedBtnId, setSelectedBtnId] = useState<string | null>(null);
  const [virtualKbOpen, setVirtualKbOpen] = useState<boolean>(false);
  const [virtualMouseActive, setVirtualMouseActive] = useState<boolean>(false);
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number }>({ x: 0.5, y: 0.5 });
  const [joyVec, setJoyVec] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [toggledKeys, setToggledKeys] = useState<Record<string, boolean>>({});
  const [eventLog, setEventLog] = useState<string[]>([]);
  const [gamepads, setGamepads] = useState<ConnectedGamepadInfo[]>([]);
  const [presetNameInput, setPresetNameInput] = useState<string>('');
  const [banner, setBanner] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState<boolean>(false);

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef<{ id: string; mode: 'move' | 'resize'; startX: number; startY: number; origX: number; origY: number; origW: number; origH: number } | null>(null);
  const activeSourcesRef = useRef<Map<string, Set<string>>>(new Map());
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const logEvent = useCallback((msg: string) => {
    setEventLog((prev) => [`${new Date().toLocaleTimeString()} · ${msg}`, ...prev].slice(0, 18));
  }, []);

  // Deduplicated press/release test dispatcher (mirrors InputBridge.kt)
  const dispatchInput = useCallback(
    (token: string, label: string, pressed: boolean, source: string) => {
      const map = activeSourcesRef.current;
      let holders = map.get(token);
      if (!holders) {
        holders = new Set();
        map.set(token, holders);
      }
      if (pressed) {
        const wasEmpty = holders.size === 0;
        holders.add(source);
        if (wasEmpty) logEvent(`PRESS ${label} [${token}] via ${source}`);
      } else {
        holders.delete(source);
        if (holders.size === 0) {
          map.delete(token);
          logEvent(`RELEASE ${label} [${token}] via ${source}`);
        }
      }
    },
    [logEvent]
  );

  const loadPresets = useCallback(async () => {
    const res = await fetch('/api/controls/presets');
    if (!res.ok) return;
    const data = (await res.json()) as { presets: ControlPreset[] };
    setPresets(data.presets || []);
    setActivePreset((prev) => {
      if (prev && data.presets.some((p) => p.id === prev.id)) return prev;
      return data.presets[0] || null;
    });
  }, []);

  useEffect(() => {
    void loadPresets();
  }, [loadPresets]);

  useEffect(() => {
    if (activePreset) setPresetNameInput(activePreset.profileName);
  }, [activePreset?.id]);

  // Real Web Gamepad API polling (Xbox / PlayStation / Generic HID / Bluetooth / USB)
  useEffect(() => {
    let raf = 0;
    const poll = () => {
      const list = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [];
      const mapped: ConnectedGamepadInfo[] = list.map((gp) => {
        const lower = gp!.id.toLowerCase();
        const family: ConnectedGamepadInfo['family'] =
          lower.includes('xbox') || lower.includes('045e')
            ? 'xbox'
            : lower.includes('playstation') || lower.includes('dualshock') || lower.includes('dualsense') || lower.includes('054c')
            ? 'playstation'
            : 'generic_hid';
        return {
          id: gp!.id,
          index: gp!.index,
          family,
          axes: gp!.axes.slice(0, 4).map((a) => Number(a.toFixed(2))),
          pressedButtons: gp!.buttons
            .map((b, idx) => (b.pressed ? idx : -1))
            .filter((idx) => idx >= 0),
        };
      });
      setGamepads(mapped);
      raf = requestAnimationFrame(poll);
    };
    raf = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(raf);
  }, []);

  const updateButton = (id: string, patch: Partial<TouchControlButton>) => {
    setActivePreset((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        buttons: prev.buttons.map((b) => (b.id === id ? { ...b, ...patch } : b)),
      };
    });
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = draggingRef.current;
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;

    if (!editMode && virtualMouseActive && !drag) {
      setCursorPos({
        x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
        y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
      });
      return;
    }

    if (!drag || !editMode) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (drag.mode === 'move') {
      updateButton(drag.id, {
        xNorm: Math.max(0.03, Math.min(0.97, drag.origX + dx / rect.width)),
        yNorm: Math.max(0.05, Math.min(0.95, drag.origY + dy / rect.height)),
      });
    } else {
      updateButton(drag.id, {
        widthDp: Math.max(28, Math.min(240, Math.round(drag.origW + dx))),
        heightDp: Math.max(28, Math.min(220, Math.round(drag.origH + dy))),
      });
    }
  };

  const handleCanvasPointerUp = () => {
    draggingRef.current = null;
  };

  const handleAddButton = () => {
    if (!activePreset) return;
    const newId = `custom_${Date.now().toString(36)}`;
    const nextBtn: TouchControlButton = {
      id: newId,
      label: 'NEW',
      kind: 'key',
      glfwKeycode: 71,
      mouseButton: null,
      xNorm: 0.5,
      yNorm: 0.5,
      widthDp: 48,
      heightDp: 44,
      scale: 1.0,
      opacity: activePreset.globalOpacity,
      toggleMode: false,
      passThrough: false,
    };
    setActivePreset({ ...activePreset, buttons: [...activePreset.buttons, nextBtn] });
    setSelectedBtnId(newId);
    setBanner({ kind: 'info', text: 'Tombol baru ditambahkan. Geser atau atur aksi di panel kanan.' });
  };

  const handleDeleteSelected = () => {
    if (!activePreset || !selectedBtnId) return;
    setActivePreset({
      ...activePreset,
      buttons: activePreset.buttons.filter((b) => b.id !== selectedBtnId),
    });
    setSelectedBtnId(null);
  };

  const handleSavePreset = async (saveAsNew = false) => {
    if (!activePreset) return;
    setBusy(true);
    setBanner(null);
    try {
      const name = presetNameInput.trim() || activePreset.profileName;
      const nextId = saveAsNew
        ? `${name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').slice(0, 32)}-${Date.now().toString(36).slice(-4)}`
        : activePreset.id;
      const res = await fetch('/api/controls/presets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...activePreset, id: nextId, profileName: name }),
      });
      const data = (await res.json()) as { preset?: ControlPreset; presets?: ControlPreset[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan preset.');
      if (data.presets) setPresets(data.presets);
      if (data.preset) setActivePreset(data.preset);
      setBanner({ kind: 'ok', text: `Preset '${name}' berhasil disimpan.` });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal menyimpan preset.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePreset = async (id: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/controls/presets/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const data = (await res.json()) as { presets?: ControlPreset[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Gagal menghapus preset.');
      setPresets(data.presets || []);
      setActivePreset(data.presets?.[0] || null);
      setBanner({ kind: 'info', text: 'Preset kustom dihapus.' });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal menghapus preset.' });
    } finally {
      setBusy(false);
    }
  };

  const handleImportJson = async (file: File) => {
    setBusy(true);
    setBanner(null);
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      const res = await fetch('/api/controls/presets/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed),
      });
      const data = (await res.json()) as { preset?: ControlPreset; presets?: ControlPreset[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Preset JSON tidak valid.');
      setPresets(data.presets || []);
      if (data.preset) setActivePreset(data.preset);
      setBanner({ kind: 'ok', text: `Preset '${data.preset?.profileName}' berhasil diimpor.` });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal mengimpor file JSON preset.' });
    } finally {
      setBusy(false);
    }
  };

  const selectedBtn = activePreset?.buttons.find((b) => b.id === selectedBtnId) || null;

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-[#111827] border border-slate-800 rounded-lg p-4">
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={activePreset?.id || ''}
            onChange={(e) => {
              const found = presets.find((p) => p.id === e.target.value);
              if (found) setActivePreset(found);
              setSelectedBtnId(null);
            }}
            className="bg-[#0b0f17] border border-slate-700 rounded-md px-3 py-1.5 text-xs text-slate-100"
          >
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.profileName} {p.builtIn ? '(Default)' : ''}
              </option>
            ))}
          </select>

          <div className="inline-flex rounded-md border border-slate-700 bg-[#0b0f17] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setEditMode(true)}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded cursor-pointer ${
                editMode ? 'bg-emerald-400 text-[#04130d] font-semibold' : 'text-slate-300'
              }`}
            >
              <Edit3 className="w-3.5 h-3.5" /> Edit Layout
            </button>
            <button
              type="button"
              onClick={() => setEditMode(false)}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded cursor-pointer ${
                !editMode ? 'bg-emerald-400 text-[#04130d] font-semibold' : 'text-slate-300'
              }`}
            >
              <Play className="w-3.5 h-3.5" /> Tes Kontrol
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenFile('rust-core/src/modules/input_manager.rs')}
            className="text-xs text-slate-400 hover:text-emerald-300 px-1.5 cursor-pointer"
          >
            input_manager.rs
          </button>
          <button
            type="button"
            onClick={() => onOpenFile('app/src/main/java/com/nexora/launcher/input/GamepadHandler.kt')}
            className="text-xs text-slate-400 hover:text-emerald-300 px-1.5 cursor-pointer"
          >
            GamepadHandler.kt
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportJson(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs border border-slate-700 text-slate-200 hover:border-slate-500 rounded-md cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" /> Import JSON
          </button>
          {activePreset && (
            <a
              href={`/api/controls/presets/${encodeURIComponent(activePreset.id)}/export`}
              download={`nexora-controls-${activePreset.id}.json`}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs border border-slate-700 text-slate-200 hover:border-slate-500 rounded-md"
            >
              <Download className="w-3.5 h-3.5" /> Export JSON
            </a>
          )}
          <button
            type="button"
            disabled={busy || !activePreset}
            onClick={() => void handleSavePreset(false)}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-emerald-400 hover:bg-emerald-300 text-[#04130d] rounded-md cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" /> Simpan Preset
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`px-4 py-2.5 rounded-lg border text-xs ${
            banner.kind === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
              : banner.kind === 'error'
              ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
              : 'bg-slate-800 border-slate-700 text-slate-200'
          }`}
        >
          {banner.text}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Landscape 16:9 PojavLauncher Canvas */}
        <div className="xl:col-span-8 space-y-4">
          <div
            ref={canvasRef}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={handleCanvasPointerUp}
            onPointerLeave={handleCanvasPointerUp}
            className="relative w-full aspect-video rounded-lg border border-slate-700 overflow-hidden select-none bg-[#090d14]"
            style={{
              backgroundImage:
                'radial-gradient(circle at 50% 45%, rgba(16,185,129,0.08), transparent 55%), linear-gradient(to right, rgba(51,65,85,0.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(51,65,85,0.22) 1px, transparent 1px)',
              backgroundSize: '100% 100%, 40px 40px, 40px 40px',
            }}
          >
            {/* Crosshair indicator in center */}
            <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-slate-600 text-lg font-light">
              +
            </div>

            {/* Virtual Mouse Cursor */}
            {!editMode && virtualMouseActive && (
              <div
                className="pointer-events-none absolute z-30 w-3.5 h-3.5 rounded-full border-2 border-emerald-400 bg-emerald-400/30 -translate-x-1/2 -translate-y-1/2"
                style={{ left: `${cursorPos.x * 100}%`, top: `${cursorPos.y * 100}%` }}
              />
            )}

            {/* Mode Badge */}
            <div className="absolute top-2.5 left-1/2 -translate-x-1/2 px-2.5 py-0.5 rounded bg-slate-900/90 border border-slate-700 text-[10px] font-mono text-slate-300 pointer-events-none">
              {editMode ? 'EDIT MODE · Geser tombol / tarik sudut kanan-bawah untuk resize' : 'TEST MODE · Klik/sentuh untuk uji input GLFW (anti-duplikat)'}
            </div>

            {/* Render Controls */}
            {activePreset?.buttons.map((b) => {
              const selected = editMode && selectedBtnId === b.id;
              const isToggled = Boolean(toggledKeys[b.id]);
              const w = Math.round(b.widthDp * b.scale * activePreset.globalScale);
              const h = Math.round(b.heightDp * b.scale * activePreset.globalScale);
              const op = Math.max(0.15, Math.min(1, b.opacity * activePreset.globalOpacity + 0.15));

              const isJoy = b.kind === 'joystick';
              const isPad = b.kind === 'touchpad';

              return (
                <div
                  key={b.id}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    if (editMode) {
                      setSelectedBtnId(b.id);
                      draggingRef.current = {
                        id: b.id,
                        mode: 'move',
                        startX: e.clientX,
                        startY: e.clientY,
                        origX: b.xNorm,
                        origY: b.yNorm,
                        origW: b.widthDp,
                        origH: b.heightDp,
                      };
                    } else if (b.kind === 'virtual_keyboard_toggle') {
                      setVirtualKbOpen((v) => !v);
                      logEvent(`TOGGLE Virtual Keyboard -> ${!virtualKbOpen ? 'OPEN' : 'CLOSED'}`);
                    } else if (b.kind === 'virtual_mouse_toggle') {
                      setVirtualMouseActive((v) => !v);
                      logEvent(`TOGGLE Virtual Mouse -> ${!virtualMouseActive ? 'ON' : 'OFF'}`);
                    } else if (b.toggleMode) {
                      const next = !toggledKeys[b.id];
                      setToggledKeys((prev) => ({ ...prev, [b.id]: next }));
                      dispatchInput(`key:${b.glfwKeycode}`, b.label, next, 'touch_overlay');
                    } else if (!isJoy && !isPad) {
                      const tok =
                        b.kind === 'key' ? `key:${b.glfwKeycode}` : `${b.kind}`;
                      dispatchInput(tok, b.label, true, 'touch_overlay');
                    }
                  }}
                  onPointerUp={() => {
                    if (!editMode && !b.toggleMode && !isJoy && !isPad && b.kind !== 'virtual_keyboard_toggle' && b.kind !== 'virtual_mouse_toggle') {
                      const tok = b.kind === 'key' ? `key:${b.glfwKeycode}` : `${b.kind}`;
                      dispatchInput(tok, b.label, false, 'touch_overlay');
                    }
                  }}
                  style={{
                    left: `${b.xNorm * 100}%`,
                    top: `${b.yNorm * 100}%`,
                    width: `${w}px`,
                    height: `${h}px`,
                    opacity: op,
                  }}
                  className={`absolute -translate-x-1/2 -translate-y-1/2 flex items-center justify-center text-[10px] font-mono font-semibold transition-colors ${
                    isJoy ? 'rounded-full' : 'rounded-md'
                  } ${
                    selected
                      ? 'border-2 border-emerald-400 bg-emerald-500/25 text-white z-20'
                      : isToggled
                      ? 'border border-emerald-400 bg-emerald-500/30 text-emerald-200'
                      : isPad
                      ? 'border border-dashed border-slate-500/70 bg-slate-800/35 text-slate-400'
                      : 'border border-slate-500/80 bg-slate-900/75 text-slate-100 hover:border-emerald-300'
                  } ${editMode ? 'cursor-move' : 'cursor-pointer'}`}
                >
                  {isJoy ? (
                    <div className="relative w-full h-full flex items-center justify-center">
                      <span className="text-[9px] text-slate-300">{b.label}</span>
                      <div
                        className="absolute w-7 h-7 rounded-full bg-emerald-400/50 border border-emerald-300"
                        style={{ transform: `translate(${joyVec.x * 22}px, ${joyVec.y * 22}px)` }}
                      />
                    </div>
                  ) : (
                    <span>{b.label}</span>
                  )}

                  {selected && (
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        draggingRef.current = {
                          id: b.id,
                          mode: 'resize',
                          startX: e.clientX,
                          startY: e.clientY,
                          origX: b.xNorm,
                          origY: b.yNorm,
                          origW: b.widthDp,
                          origH: b.heightDp,
                        };
                      }}
                      title="Tarik untuk resize"
                      className="absolute -right-1.5 -bottom-1.5 w-3.5 h-3.5 rounded-sm bg-emerald-400 border border-[#0b0f17] cursor-nwse-resize"
                    />
                  )}
                </div>
              );
            })}

            {/* Virtual Keyboard Overlay */}
            {virtualKbOpen && (
              <div className="absolute bottom-2 left-1/2 -translate-x-1/2 w-[92%] bg-slate-950/95 border border-slate-700 rounded-md p-2 flex flex-wrap justify-center gap-1 z-40">
                {KEY_LIBRARY.slice(0, 22).map((k) => (
                  <button
                    key={k.label}
                    type="button"
                    onMouseDown={() => dispatchInput(`key:${k.code}`, k.label, true, 'virtual_keyboard')}
                    onMouseUp={() => dispatchInput(`key:${k.code}`, k.label, false, 'virtual_keyboard')}
                    className="px-2 py-1 text-[10px] font-mono rounded bg-slate-800 border border-slate-600 text-slate-100 hover:bg-emerald-500/30 cursor-pointer"
                  >
                    {k.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setVirtualKbOpen(false)}
                  className="px-2 py-1 text-[10px] font-mono rounded bg-rose-500/20 border border-rose-500/40 text-rose-200 cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            )}
          </div>

          {/* Live Test Event Log + Quick Toggles */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-[#111827] border border-slate-800 rounded-lg p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                  <Keyboard className="w-3.5 h-3.5 text-emerald-400" /> Kontrol Virtual &amp; Joystick
                </h3>
                <div className="flex items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setVirtualKbOpen((v) => !v)}
                    className={`px-2 py-0.5 rounded border cursor-pointer ${
                      virtualKbOpen ? 'border-emerald-400 text-emerald-300' : 'border-slate-700 text-slate-400'
                    }`}
                  >
                    Virtual KB
                  </button>
                  <button
                    type="button"
                    onClick={() => setVirtualMouseActive((v) => !v)}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border cursor-pointer ${
                      virtualMouseActive ? 'border-emerald-400 text-emerald-300' : 'border-slate-700 text-slate-400'
                    }`}
                  >
                    <Mouse className="w-3 h-3" /> Virtual Mouse
                  </button>
                </div>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-slate-400">
                <span>Uji Joystick:</span>
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.1}
                  value={joyVec.x}
                  onChange={(e) => setJoyVec((p) => ({ ...p, x: Number(e.target.value) }))}
                  className="flex-1 accent-emerald-400"
                />
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.1}
                  value={joyVec.y}
                  onChange={(e) => setJoyVec((p) => ({ ...p, y: Number(e.target.value) }))}
                  className="flex-1 accent-emerald-400"
                />
              </div>
              <div className="text-[11px] text-slate-500">
                Sumber input dipisahkan per ID (`touch_overlay`, `virtual_keyboard`, `hw_keyboard`, `hw_mouse`, `gamepad_*`) sehingga tidak terjadi input ganda atau gangguan ke keyboard/mouse fisik.
              </div>
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-lg p-4 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-200">Log Event Input (Deduplicated)</h3>
                <button
                  type="button"
                  onClick={() => setEventLog([])}
                  className="text-[10px] text-slate-500 hover:text-slate-300 cursor-pointer"
                >
                  Bersihkan
                </button>
              </div>
              <div className="h-24 overflow-y-auto font-mono text-[10px] text-slate-400 bg-[#0b0f17] border border-slate-800 rounded p-2 space-y-0.5">
                {eventLog.length === 0 ? (
                  <p className="text-slate-600">Masuk ke Test Mode lalu tekan tombol untuk melihat event GLFW.</p>
                ) : (
                  eventLog.map((line, i) => <div key={i}>{line}</div>)
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Right Inspector: Selected Button + Preset + Gamepad */}
        <div className="xl:col-span-4 space-y-4">
          {/* Custom Button Editor */}
          <div className="bg-[#111827] border border-slate-800 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-100">Custom Controls</h3>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleAddButton}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-emerald-400 text-[#04130d] rounded cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Tambah
                </button>
                {selectedBtn && (
                  <button
                    type="button"
                    onClick={handleDeleteSelected}
                    className="p-1 rounded border border-rose-500/30 text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {selectedBtn ? (
              <div className="space-y-2.5 text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-slate-400">Label</span>
                    <input
                      value={selectedBtn.label}
                      onChange={(e) => updateButton(selectedBtn.id, { label: e.target.value })}
                      className="w-full bg-[#0b0f17] border border-slate-700 rounded px-2 py-1 text-slate-100"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-400">Aksi / Key</span>
                    <select
                      value={`${selectedBtn.kind}:${selectedBtn.glfwKeycode}`}
                      onChange={(e) => {
                        const [kind, code] = e.target.value.split(':');
                        const lib = KEY_LIBRARY.find((k) => k.kind === kind && k.code === Number(code));
                        updateButton(selectedBtn.id, {
                          kind: kind as ControlButtonKind,
                          glfwKeycode: Number(code),
                          mouseButton: lib?.mouseBtn ?? null,
                          label: lib?.label || selectedBtn.label,
                        });
                      }}
                      className="w-full bg-[#0b0f17] border border-slate-700 rounded px-2 py-1 text-slate-100"
                    >
                      {KEY_LIBRARY.map((k) => (
                        <option key={`${k.kind}:${k.code}`} value={`${k.kind}:${k.code}`}>
                          {k.label} ({k.kind === 'key' ? `GLFW ${k.code}` : k.kind})
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-slate-400">Lebar ({selectedBtn.widthDp}dp)</span>
                    <input
                      type="range"
                      min={28}
                      max={220}
                      value={selectedBtn.widthDp}
                      onChange={(e) => updateButton(selectedBtn.id, { widthDp: Number(e.target.value) })}
                      className="w-full accent-emerald-400"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-400">Tinggi ({selectedBtn.heightDp}dp)</span>
                    <input
                      type="range"
                      min={28}
                      max={200}
                      value={selectedBtn.heightDp}
                      onChange={(e) => updateButton(selectedBtn.id, { heightDp: Number(e.target.value) })}
                      className="w-full accent-emerald-400"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-slate-400">Transparansi ({Math.round(selectedBtn.opacity * 100)}%)</span>
                    <input
                      type="range"
                      min={0.1}
                      max={1}
                      step={0.05}
                      value={selectedBtn.opacity}
                      onChange={(e) => updateButton(selectedBtn.id, { opacity: Number(e.target.value) })}
                      className="w-full accent-emerald-400"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-400">Ukuran ({selectedBtn.scale.toFixed(1)}x)</span>
                    <input
                      type="range"
                      min={0.5}
                      max={2}
                      step={0.1}
                      value={selectedBtn.scale}
                      onChange={(e) => updateButton(selectedBtn.id, { scale: Number(e.target.value) })}
                      className="w-full accent-emerald-400"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2 text-[11px] font-mono text-slate-400">
                  <div>X: {(selectedBtn.xNorm * 100).toFixed(1)}%</div>
                  <div>Y: {(selectedBtn.yNorm * 100).toFixed(1)}%</div>
                </div>

                <label className="inline-flex items-center gap-2 cursor-pointer text-slate-300">
                  <input
                    type="checkbox"
                    checked={selectedBtn.toggleMode}
                    onChange={(e) => updateButton(selectedBtn.id, { toggleMode: e.target.checked })}
                    className="accent-emerald-400"
                  />
                  Mode Toggle (tekan sekali untuk tahan/lepas)
                </label>
              </div>
            ) : (
              <p className="text-xs text-slate-500">Pilih tombol di kanvas landscape untuk mengatur posisi, ukuran, transparansi, atau aksi.</p>
            )}
          </div>

          {/* Preset Settings */}
          {activePreset && (
            <div className="bg-[#111827] border border-slate-800 rounded-lg p-4 space-y-3 text-xs">
              <h3 className="text-sm font-semibold text-slate-100">Pengaturan Preset</h3>
              <label className="space-y-1 block">
                <span className="text-slate-400">Nama Preset</span>
                <input
                  value={presetNameInput}
                  onChange={(e) => setPresetNameInput(e.target.value)}
                  className="w-full bg-[#0b0f17] border border-slate-700 rounded px-2.5 py-1.5 text-slate-100"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-slate-400">Opasitas Global ({Math.round(activePreset.globalOpacity * 100)}%)</span>
                  <input
                    type="range"
                    min={0.15}
                    max={1}
                    step={0.05}
                    value={activePreset.globalOpacity}
                    onChange={(e) => setActivePreset({ ...activePreset, globalOpacity: Number(e.target.value) })}
                    className="w-full accent-emerald-400"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">Skala Global ({activePreset.globalScale.toFixed(1)}x)</span>
                  <input
                    type="range"
                    min={0.5}
                    max={1.8}
                    step={0.05}
                    value={activePreset.globalScale}
                    onChange={(e) => setActivePreset({ ...activePreset, globalScale: Number(e.target.value) })}
                    className="w-full accent-emerald-400"
                  />
                </label>
              </div>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSavePreset(true)}
                  className="flex-1 px-2.5 py-1.5 rounded border border-slate-700 text-slate-200 hover:border-emerald-400 cursor-pointer"
                >
                  Simpan Sebagai Baru
                </button>
                {!activePreset.builtIn && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDeletePreset(activePreset.id)}
                    className="px-2.5 py-1.5 rounded border border-rose-500/30 text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                  >
                    Hapus Preset
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Gamepad Support */}
          {activePreset && (
            <div className="bg-[#111827] border border-slate-800 rounded-lg p-4 space-y-3 text-xs">
              <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-1.5">
                <Gamepad2 className="w-4 h-4 text-emerald-400" /> Gamepad &amp; Controller
              </h3>
              <p className="text-[11px] text-slate-400">
                Mendukung Bluetooth, USB, PlayStation (DualShock/DualSense), Xbox, dan Generic HID.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-slate-400">Tipe Controller</span>
                  <select
                    value={activePreset.gamepad.controllerType}
                    onChange={(e) =>
                      setActivePreset({
                        ...activePreset,
                        gamepad: {
                          ...activePreset.gamepad,
                          controllerType: e.target.value as ControlPreset['gamepad']['controllerType'],
                        },
                      })
                    }
                    className="w-full bg-[#0b0f17] border border-slate-700 rounded px-2 py-1 text-slate-100"
                  >
                    <option value="auto">Auto Detect</option>
                    <option value="xbox">Xbox</option>
                    <option value="playstation">PlayStation</option>
                    <option value="generic_hid">Generic HID</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">Deadzone ({activePreset.gamepad.deadzone.toFixed(2)})</span>
                  <input
                    type="range"
                    min={0.05}
                    max={0.45}
                    step={0.01}
                    value={activePreset.gamepad.deadzone}
                    onChange={(e) =>
                      setActivePreset({
                        ...activePreset,
                        gamepad: { ...activePreset.gamepad, deadzone: Number(e.target.value) },
                      })
                    }
                    className="w-full accent-emerald-400"
                  />
                </label>
              </div>
              <div className="bg-[#0b0f17] border border-slate-800 rounded p-2.5 text-[11px] space-y-1">
                {gamepads.length === 0 ? (
                  <p className="text-slate-500">Belum ada controller terhubung. Tekan tombol pada controller Bluetooth/USB untuk mendeteksi.</p>
                ) : (
                  gamepads.map((gp) => (
                    <div key={gp.index} className="space-y-0.5">
                      <div className="text-emerald-300 font-medium truncate">
                        [{gp.family}] {gp.id}
                      </div>
                      <div className="font-mono text-slate-400">
                        Axes: [{gp.axes.join(', ')}] · Pressed: [{gp.pressedButtons.join(', ') || '—'}]
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
