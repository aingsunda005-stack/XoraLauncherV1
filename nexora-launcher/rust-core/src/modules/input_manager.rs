use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, RwLock};

use crate::modules::core_engine::NexoraError;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ControlButtonKind {
    Key,
    MouseLeft,
    MouseRight,
    MouseMiddle,
    ScrollUp,
    ScrollDown,
    Joystick,
    Touchpad,
    VirtualKeyboardToggle,
    VirtualMouseToggle,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TouchControlButton {
    pub id: String,
    pub label: String,
    pub kind: ControlButtonKind,
    pub glfw_keycode: i32,
    pub mouse_button: Option<i32>,
    pub x_norm: f32,
    pub y_norm: f32,
    pub width_dp: f32,
    pub height_dp: f32,
    pub scale: f32,
    pub opacity: f32,
    pub toggle_mode: bool,
    pub pass_through: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GamepadMapping {
    pub controller_type: String, // "auto" | "xbox" | "playstation" | "generic_hid"
    pub deadzone: f32,
    pub look_sensitivity: f32,
    pub invert_y: bool,
    pub trigger_threshold: f32,
    pub bindings: HashMap<String, i32>,
}

impl Default for GamepadMapping {
    fn default() -> Self {
        let mut bindings = HashMap::new();
        bindings.insert("BUTTON_A".into(), 32); // Space (Jump)
        bindings.insert("BUTTON_B".into(), 81); // Q (Drop)
        bindings.insert("BUTTON_X".into(), 69); // E (Inventory)
        bindings.insert("BUTTON_Y".into(), 70); // F (Swap Offhand)
        bindings.insert("BUTTON_L1".into(), -101); // Scroll Up
        bindings.insert("BUTTON_R1".into(), -102); // Scroll Down
        bindings.insert("BUTTON_THUMBL".into(), 341); // Ctrl (Sprint)
        bindings.insert("BUTTON_THUMBR".into(), 340); // Shift (Sneak)
        bindings.insert("BUTTON_START".into(), 256); // ESC
        bindings.insert("BUTTON_SELECT".into(), 258); // Tab
        bindings.insert("DPAD_UP".into(), 294); // F5
        bindings.insert("DPAD_DOWN".into(), 290); // F1
        bindings.insert("DPAD_LEFT".into(), 292); // F3
        bindings.insert("DPAD_RIGHT".into(), 84); // T (Chat)
        Self {
            controller_type: "auto".into(),
            deadzone: 0.16,
            look_sensitivity: 1.15,
            invert_y: false,
            trigger_threshold: 0.45,
            bindings,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InputProfile {
    pub id: String,
    pub profile_name: String,
    pub mouse_sensitivity: f32,
    pub virtual_mouse_enabled: bool,
    pub virtual_keyboard_enabled: bool,
    pub touchpad_enabled: bool,
    pub joystick_enabled: bool,
    pub invert_y: bool,
    pub global_opacity: f32,
    pub global_scale: f32,
    pub buttons: Vec<TouchControlButton>,
    pub gamepad: GamepadMapping,
}

fn btn(
    id: &str,
    label: &str,
    kind: ControlButtonKind,
    glfw_keycode: i32,
    mouse_button: Option<i32>,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    toggle_mode: bool,
) -> TouchControlButton {
    TouchControlButton {
        id: id.into(),
        label: label.into(),
        kind,
        glfw_keycode,
        mouse_button,
        x_norm: x,
        y_norm: y,
        width_dp: w,
        height_dp: h,
        scale: 1.0,
        opacity: 0.72,
        toggle_mode,
        pass_through: false,
    }
}

impl Default for InputProfile {
    fn default() -> Self {
        let mut buttons = vec![
            // PojavLauncher-style Minecraft Java Landscape Layout
            btn("joystick", "MOVE", ControlButtonKind::Joystick, 0, None, 0.13, 0.72, 128.0, 128.0, false),
            btn("touchpad", "LOOK", ControlButtonKind::Touchpad, 0, None, 0.56, 0.44, 180.0, 110.0, false),
            btn("key_w", "W", ControlButtonKind::Key, 87, None, 0.13, 0.52, 46.0, 46.0, false),
            btn("key_a", "A", ControlButtonKind::Key, 65, None, 0.06, 0.62, 46.0, 46.0, false),
            btn("key_s", "S", ControlButtonKind::Key, 83, None, 0.13, 0.72, 46.0, 46.0, false),
            btn("key_d", "D", ControlButtonKind::Key, 68, None, 0.20, 0.62, 46.0, 46.0, false),
            btn("mouse_left", "PRI", ControlButtonKind::MouseLeft, 0, Some(0), 0.80, 0.60, 56.0, 56.0, false),
            btn("mouse_right", "SEC", ControlButtonKind::MouseRight, 0, Some(1), 0.90, 0.52, 56.0, 56.0, false),
            btn("mouse_mid", "MID", ControlButtonKind::MouseMiddle, 0, Some(2), 0.90, 0.36, 46.0, 40.0, false),
            btn("scroll_up", "SCR+", ControlButtonKind::ScrollUp, 0, None, 0.80, 0.36, 46.0, 36.0, false),
            btn("scroll_down", "SCR-", ControlButtonKind::ScrollDown, 0, None, 0.80, 0.45, 46.0, 36.0, false),
            btn("key_space", "SPACE", ControlButtonKind::Key, 32, None, 0.89, 0.72, 68.0, 52.0, false),
            btn("key_shift", "SHIFT", ControlButtonKind::Key, 340, None, 0.79, 0.74, 58.0, 46.0, true),
            btn("key_ctrl", "CTRL", ControlButtonKind::Key, 341, None, 0.06, 0.46, 52.0, 42.0, true),
            btn("key_e", "E", ControlButtonKind::Key, 69, None, 0.91, 0.18, 46.0, 44.0, false),
            btn("key_q", "Q", ControlButtonKind::Key, 81, None, 0.83, 0.18, 44.0, 44.0, false),
            btn("key_f", "F", ControlButtonKind::Key, 70, None, 0.75, 0.18, 44.0, 44.0, false),
            btn("key_f1", "F1", ControlButtonKind::Key, 290, None, 0.24, 0.08, 44.0, 36.0, false),
            btn("key_f3", "F3", ControlButtonKind::Key, 292, None, 0.31, 0.08, 44.0, 36.0, false),
            btn("key_f5", "F5", ControlButtonKind::Key, 294, None, 0.38, 0.08, 44.0, 36.0, false),
            btn("key_esc", "ESC", ControlButtonKind::Key, 256, None, 0.06, 0.08, 52.0, 36.0, false),
            btn("key_t", "T", ControlButtonKind::Key, 84, None, 0.14, 0.08, 44.0, 36.0, false),
            btn("key_enter", "ENT", ControlButtonKind::Key, 257, None, 0.91, 0.86, 54.0, 38.0, false),
            btn("v_kb", "KB", ControlButtonKind::VirtualKeyboardToggle, 0, None, 0.06, 0.20, 46.0, 38.0, true),
            btn("v_mouse", "MOUSE", ControlButtonKind::VirtualMouseToggle, 0, None, 0.14, 0.20, 58.0, 38.0, true),
        ];
        // Hotbar 1-9
        for slot in 1..=9 {
            buttons.push(btn(
                &format!("slot_{slot}"),
                &slot.to_string(),
                ControlButtonKind::Key,
                48 + slot,
                None,
                0.28 + (slot as f32 - 1.0) * 0.055,
                0.91,
                38.0,
                38.0,
                false,
            ));
        }

        Self {
            id: "pojav-java-default".into(),
            profile_name: "PojavLauncher Java Landscape".into(),
            mouse_sensitivity: 1.0,
            virtual_mouse_enabled: true,
            virtual_keyboard_enabled: true,
            touchpad_enabled: true,
            joystick_enabled: true,
            invert_y: false,
            global_opacity: 0.72,
            global_scale: 1.0,
            buttons,
            gamepad: GamepadMapping::default(),
        }
    }
}

/// Deduplicates press/release events across touch, virtual keyboard, gamepad,
/// and external hardware keyboard/mouse so no duplicate GLFW events are emitted.
pub struct InputDeduplicator {
    active_sources: Mutex<HashMap<i32, HashSet<String>>>,
}

impl Default for InputDeduplicator {
    fn default() -> Self {
        Self {
            active_sources: Mutex::new(HashMap::new()),
        }
    }
}

impl InputDeduplicator {
    /// Returns true only when the logical key transitions UP -> DOWN or DOWN -> UP.
    pub fn record_key(&self, glfw_keycode: i32, source: &str, pressed: bool) -> bool {
        let Ok(mut map) = self.active_sources.lock() else {
            return false;
        };
        let entry = map.entry(glfw_keycode).or_default();
        if pressed {
            let was_empty = entry.is_empty();
            entry.insert(source.to_string());
            was_empty
        } else {
            entry.remove(source);
            let now_empty = entry.is_empty();
            if now_empty {
                map.remove(&glfw_keycode);
            }
            now_empty
        }
    }
}

pub struct InputManager {
    profile_path: PathBuf,
    presets_dir: PathBuf,
    profile: RwLock<InputProfile>,
    pub deduplicator: InputDeduplicator,
}

impl InputManager {
    pub fn new(profile_path: PathBuf) -> Result<Self, NexoraError> {
        let presets_dir = profile_path
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .join("control_presets");
        let initial = if profile_path.exists() {
            let raw = fs::read_to_string(&profile_path)?;
            serde_json::from_str::<InputProfile>(&raw).unwrap_or_default()
        } else {
            let defaults = InputProfile::default();
            Self::persist(&profile_path, &defaults)?;
            defaults
        };

        Ok(Self {
            profile_path,
            presets_dir,
            profile: RwLock::new(initial),
            deduplicator: InputDeduplicator::default(),
        })
    }

    pub fn get_profile(&self) -> InputProfile {
        self.profile
            .read()
            .map(|p| p.clone())
            .expect("input profile lock poisoned")
    }

    pub fn sanitize_profile(mut p: InputProfile) -> InputProfile {
        p.mouse_sensitivity = p.mouse_sensitivity.clamp(0.1, 4.0);
        p.global_opacity = p.global_opacity.clamp(0.1, 1.0);
        p.global_scale = p.global_scale.clamp(0.4, 2.0);
        p.gamepad.deadzone = p.gamepad.deadzone.clamp(0.05, 0.45);
        p.gamepad.look_sensitivity = p.gamepad.look_sensitivity.clamp(0.1, 4.0);
        p.gamepad.trigger_threshold = p.gamepad.trigger_threshold.clamp(0.1, 0.9);
        for b in &mut p.buttons {
            b.x_norm = b.x_norm.clamp(0.0, 1.0);
            b.y_norm = b.y_norm.clamp(0.0, 1.0);
            b.width_dp = b.width_dp.clamp(24.0, 240.0);
            b.height_dp = b.height_dp.clamp(24.0, 240.0);
            b.scale = b.scale.clamp(0.4, 2.5);
            b.opacity = b.opacity.clamp(0.1, 1.0);
        }
        p
    }

    pub fn save_profile(&self, updated: InputProfile) -> Result<InputProfile, NexoraError> {
        let sanitized = Self::sanitize_profile(updated);
        Self::persist(&self.profile_path, &sanitized)?;
        if let Ok(mut guard) = self.profile.write() {
            *guard = sanitized.clone();
        }
        Ok(sanitized)
    }

    pub fn export_preset_json(&self) -> Result<String, NexoraError> {
        Ok(serde_json::to_string_pretty(&self.get_profile())?)
    }

    pub fn import_preset_json(&self, raw_json: &str) -> Result<InputProfile, NexoraError> {
        if raw_json.len() > 256 * 1024 {
            return Err(NexoraError::InvalidInput("Preset JSON exceeds 256 KB limit".into()));
        }
        let parsed: InputProfile = serde_json::from_str(raw_json)
            .map_err(|e| NexoraError::InvalidInput(format!("Invalid control preset JSON: {e}")))?;
        let saved = self.save_profile(parsed)?;
        fs::create_dir_all(&self.presets_dir)?;
        let safe_id: String = saved
            .id
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .take(48)
            .collect();
        if !safe_id.is_empty() {
            Self::persist(&self.presets_dir.join(format!("{safe_id}.json")), &saved)?;
        }
        Ok(saved)
    }

    fn persist(path: &PathBuf, profile: &InputProfile) -> Result<(), NexoraError> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, serde_json::to_string_pretty(profile)?)?;
        fs::rename(&tmp, path)?;
        Ok(())
    }
}
