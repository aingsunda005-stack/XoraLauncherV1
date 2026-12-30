import fs from 'fs';
import path from 'path';

export type ControlButtonKind =
  | 'key'
  | 'mouse_left'
  | 'mouse_right'
  | 'mouse_middle'
  | 'scroll_up'
  | 'scroll_down'
  | 'joystick'
  | 'touchpad'
  | 'virtual_keyboard_toggle'
  | 'virtual_mouse_toggle';

export interface TouchControlButton {
  id: string;
  label: string;
  kind: ControlButtonKind;
  glfwKeycode: number;
  mouseButton: number | null;
  xNorm: number;
  yNorm: number;
  widthDp: number;
  heightDp: number;
  scale: number;
  opacity: number;
  toggleMode: boolean;
  passThrough: boolean;
}

export interface GamepadMapping {
  controllerType: 'auto' | 'xbox' | 'playstation' | 'generic_hid';
  deadzone: number;
  lookSensitivity: number;
  invertY: boolean;
  triggerThreshold: number;
  bindings: Record<string, number>;
}

export interface ControlPreset {
  id: string;
  profileName: string;
  builtIn?: boolean;
  mouseSensitivity: number;
  virtualMouseEnabled: boolean;
  virtualKeyboardEnabled: boolean;
  touchpadEnabled: boolean;
  joystickEnabled: boolean;
  invertY: boolean;
  globalOpacity: number;
  globalScale: number;
  buttons: TouchControlButton[];
  gamepad: GamepadMapping;
  updatedAt: string;
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{2,64}$/;
const ALLOWED_KINDS = new Set<ControlButtonKind>([
  'key',
  'mouse_left',
  'mouse_right',
  'mouse_middle',
  'scroll_up',
  'scroll_down',
  'joystick',
  'touchpad',
  'virtual_keyboard_toggle',
  'virtual_mouse_toggle',
]);

function mkBtn(
  id: string,
  label: string,
  kind: ControlButtonKind,
  glfwKeycode: number,
  mouseButton: number | null,
  xNorm: number,
  yNorm: number,
  widthDp: number,
  heightDp: number,
  toggleMode = false
): TouchControlButton {
  return {
    id,
    label,
    kind,
    glfwKeycode,
    mouseButton,
    xNorm,
    yNorm,
    widthDp,
    heightDp,
    scale: 1.0,
    opacity: 0.72,
    toggleMode,
    passThrough: false,
  };
}

export function buildDefaultPojavPreset(): ControlPreset {
  const buttons: TouchControlButton[] = [
    mkBtn('joystick', 'MOVE', 'joystick', 0, null, 0.13, 0.72, 128, 128, false),
    mkBtn('touchpad', 'LOOK', 'touchpad', 0, null, 0.56, 0.44, 180, 110, false),
    mkBtn('key_w', 'W', 'key', 87, null, 0.13, 0.50, 44, 44),
    mkBtn('key_a', 'A', 'key', 65, null, 0.06, 0.60, 44, 44),
    mkBtn('key_s', 'S', 'key', 83, null, 0.13, 0.70, 44, 44),
    mkBtn('key_d', 'D', 'key', 68, null, 0.20, 0.60, 44, 44),
    mkBtn('mouse_left', 'PRI', 'mouse_left', 0, 0, 0.80, 0.60, 56, 54),
    mkBtn('mouse_right', 'SEC', 'mouse_right', 0, 1, 0.91, 0.52, 56, 54),
    mkBtn('mouse_mid', 'MID', 'mouse_middle', 0, 2, 0.91, 0.36, 46, 38),
    mkBtn('scroll_up', 'SCR+', 'scroll_up', 0, null, 0.80, 0.34, 46, 34),
    mkBtn('scroll_down', 'SCR-', 'scroll_down', 0, null, 0.80, 0.44, 46, 34),
    mkBtn('key_space', 'SPACE', 'key', 32, null, 0.90, 0.72, 66, 50),
    mkBtn('key_shift', 'SHIFT', 'key', 340, null, 0.79, 0.75, 56, 44, true),
    mkBtn('key_ctrl', 'CTRL', 'key', 341, null, 0.06, 0.44, 52, 40, true),
    mkBtn('key_e', 'E', 'key', 69, null, 0.91, 0.18, 46, 42),
    mkBtn('key_q', 'Q', 'key', 81, null, 0.83, 0.18, 44, 42),
    mkBtn('key_f', 'F', 'key', 70, null, 0.75, 0.18, 44, 42),
    mkBtn('key_f1', 'F1', 'key', 290, null, 0.23, 0.08, 42, 34),
    mkBtn('key_f3', 'F3', 'key', 292, null, 0.30, 0.08, 42, 34),
    mkBtn('key_f5', 'F5', 'key', 294, null, 0.37, 0.08, 42, 34),
    mkBtn('key_esc', 'ESC', 'key', 256, null, 0.06, 0.08, 50, 34),
    mkBtn('key_t', 'T', 'key', 84, null, 0.14, 0.08, 42, 34),
    mkBtn('key_enter', 'ENT', 'key', 257, null, 0.91, 0.88, 54, 36),
    mkBtn('v_kb', 'KB', 'virtual_keyboard_toggle', 0, null, 0.06, 0.21, 46, 36, true),
    mkBtn('v_mouse', 'MOUSE', 'virtual_mouse_toggle', 0, null, 0.14, 0.21, 58, 36, true),
  ];

  for (let slot = 1; slot <= 9; slot++) {
    buttons.push(mkBtn(`slot_${slot}`, String(slot), 'key', 48 + slot, null, 0.26 + (slot - 1) * 0.056, 0.91, 36, 36));
  }

  return {
    id: 'pojav-java-default',
    profileName: 'PojavLauncher Java Landscape',
    builtIn: true,
    mouseSensitivity: 1.0,
    virtualMouseEnabled: true,
    virtualKeyboardEnabled: true,
    touchpadEnabled: true,
    joystickEnabled: true,
    invertY: false,
    globalOpacity: 0.72,
    globalScale: 1.0,
    buttons,
    gamepad: {
      controllerType: 'auto',
      deadzone: 0.16,
      lookSensitivity: 1.15,
      invertY: false,
      triggerThreshold: 0.45,
      bindings: {
        BUTTON_A: 32,
        BUTTON_B: 81,
        BUTTON_X: 69,
        BUTTON_Y: 70,
        BUTTON_L1: -101,
        BUTTON_R1: -102,
        BUTTON_THUMBL: 341,
        BUTTON_THUMBR: 340,
        BUTTON_START: 256,
        BUTTON_SELECT: 258,
        DPAD_UP: 294,
        DPAD_DOWN: 290,
        DPAD_LEFT: 292,
        DPAD_RIGHT: 84,
      },
    },
    updatedAt: new Date().toISOString(),
  };
}

function clamp(n: unknown, min: number, max: number, fallback: number): number {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

export function sanitizePreset(raw: unknown): ControlPreset {
  if (!raw || typeof raw !== 'object') throw new Error('Format preset JSON tidak valid.');
  const obj = raw as Partial<ControlPreset>;
  const rawName = typeof obj.profileName === 'string' ? obj.profileName.trim() : '';
  if (rawName.length < 2 || rawName.length > 64) {
    throw new Error('Nama preset harus 2–64 karakter.');
  }
  const safeIdBase =
    typeof obj.id === 'string' && VALID_ID_RE.test(obj.id)
      ? obj.id
      : rawName.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || `preset-${Date.now()}`;
  const id = safeIdBase.length >= 2 ? safeIdBase : `preset-${Date.now()}`;

  const rawButtons = Array.isArray(obj.buttons) ? obj.buttons : [];
  if (rawButtons.length === 0 || rawButtons.length > 80) {
    throw new Error('Jumlah tombol preset harus antara 1 sampai 80.');
  }

  const buttons: TouchControlButton[] = rawButtons.map((entry, idx) => {
    const b = (entry || {}) as Partial<TouchControlButton>;
    const kind: ControlButtonKind =
      typeof b.kind === 'string' && ALLOWED_KINDS.has(b.kind as ControlButtonKind)
        ? (b.kind as ControlButtonKind)
        : 'key';
    const bid =
      typeof b.id === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(b.id)
        ? b.id
        : `btn_${idx}_${Date.now().toString(36)}`;
    return {
      id: bid,
      label: typeof b.label === 'string' ? b.label.trim().slice(0, 12) || 'KEY' : 'KEY',
      kind,
      glfwKeycode: Math.round(clamp(b.glfwKeycode, -200, 400, 32)),
      mouseButton:
        b.mouseButton === 0 || b.mouseButton === 1 || b.mouseButton === 2 ? b.mouseButton : null,
      xNorm: clamp(b.xNorm, 0, 1, 0.5),
      yNorm: clamp(b.yNorm, 0, 1, 0.5),
      widthDp: clamp(b.widthDp, 24, 240, 48),
      heightDp: clamp(b.heightDp, 24, 240, 44),
      scale: clamp(b.scale, 0.4, 2.5, 1.0),
      opacity: clamp(b.opacity, 0.1, 1.0, 0.72),
      toggleMode: Boolean(b.toggleMode),
      passThrough: Boolean(b.passThrough),
    };
  });

  const gp = (obj.gamepad || {}) as Partial<GamepadMapping>;
  const allowedControllers = new Set(['auto', 'xbox', 'playstation', 'generic_hid']);
  const controllerType =
    typeof gp.controllerType === 'string' && allowedControllers.has(gp.controllerType)
      ? (gp.controllerType as GamepadMapping['controllerType'])
      : 'auto';

  const bindings: Record<string, number> = {};
  if (gp.bindings && typeof gp.bindings === 'object') {
    for (const [k, v] of Object.entries(gp.bindings)) {
      if (/^[A-Z0-9_]{2,24}$/.test(k)) {
        bindings[k] = Math.round(clamp(v, -200, 400, 0));
      }
    }
  }

  return {
    id,
    profileName: rawName,
    builtIn: Boolean(obj.builtIn && id === 'pojav-java-default'),
    mouseSensitivity: clamp(obj.mouseSensitivity, 0.1, 4.0, 1.0),
    virtualMouseEnabled: obj.virtualMouseEnabled !== false,
    virtualKeyboardEnabled: obj.virtualKeyboardEnabled !== false,
    touchpadEnabled: obj.touchpadEnabled !== false,
    joystickEnabled: obj.joystickEnabled !== false,
    invertY: Boolean(obj.invertY),
    globalOpacity: clamp(obj.globalOpacity, 0.1, 1.0, 0.72),
    globalScale: clamp(obj.globalScale, 0.4, 2.0, 1.0),
    buttons,
    gamepad: {
      controllerType,
      deadzone: clamp(gp.deadzone, 0.05, 0.45, 0.16),
      lookSensitivity: clamp(gp.lookSensitivity, 0.1, 4.0, 1.15),
      invertY: Boolean(gp.invertY),
      triggerThreshold: clamp(gp.triggerThreshold, 0.1, 0.9, 0.45),
      bindings: Object.keys(bindings).length > 0 ? bindings : buildDefaultPojavPreset().gamepad.bindings,
    },
    updatedAt: new Date().toISOString(),
  };
}

export class WebControlsStore {
  private readonly dir: string;
  private readonly indexPath: string;

  constructor(rootDir: string) {
    this.dir = rootDir;
    this.indexPath = path.join(this.dir, 'presets.json');
    fs.mkdirSync(this.dir, { recursive: true });
    if (!fs.existsSync(this.indexPath)) {
      this.writeAll([buildDefaultPojavPreset()]);
    }
  }

  private readAll(): ControlPreset[] {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.indexPath, 'utf8')) as ControlPreset[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {
      // fall through
    }
    const def = [buildDefaultPojavPreset()];
    this.writeAll(def);
    return def;
  }

  private writeAll(list: ControlPreset[]): void {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(this.indexPath, JSON.stringify(list, null, 2), 'utf8');
  }

  list(): ControlPreset[] {
    return this.readAll();
  }

  get(id: string): ControlPreset | null {
    if (!VALID_ID_RE.test(id)) return null;
    return this.readAll().find((p) => p.id === id) || null;
  }

  save(raw: unknown): ControlPreset {
    const clean = sanitizePreset(raw);
    if (clean.id === 'pojav-java-default') {
      clean.builtIn = true;
    }
    const all = this.readAll();
    const idx = all.findIndex((p) => p.id === clean.id);
    if (idx >= 0) all[idx] = clean;
    else all.push(clean);
    this.writeAll(all);
    return clean;
  }

  remove(id: string): { ok: true } | { ok: false; status: number; error: string } {
    if (!VALID_ID_RE.test(id)) return { ok: false, status: 400, error: 'ID preset tidak valid.' };
    if (id === 'pojav-java-default') {
      return { ok: false, status: 400, error: 'Preset bawaan PojavLauncher tidak dapat dihapus.' };
    }
    const all = this.readAll();
    const next = all.filter((p) => p.id !== id);
    if (next.length === all.length) return { ok: false, status: 404, error: 'Preset tidak ditemukan.' };
    this.writeAll(next);
    return { ok: true };
  }
}
