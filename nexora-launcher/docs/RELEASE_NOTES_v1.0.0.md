# Nexora Java Launcher — Release Notes

- **Version**: `1.0.0`
- **Base Build Number**: `100`
  - **ARMv7 (`armeabi-v7a`) versionCode**: `1100`
  - **ARM64 (`arm64-v8a`) versionCode**: `2100`
- **Target Minecraft**: Java Edition up to `1.21.4`
- **Min / Target SDK**: Android API `24` / `35` (16 KB ELF page-size alignment enabled)

## Highlights
1. **Separated Authentication**: Official Microsoft OAuth2 Device Code flow alongside isolated Offline Account profiles (deterministic v3 UUID, zero fake entitlements).
2. **Multi Graphics Renderer Engine**: 7 modular backends (`Krypton Wrapper`, `GL4ES`, `Kopper Zink`, `MobileGlues`, `VirGLRenderer`, `Freedreno`, `Panfrost`) with GPU/driver/Vulkan capability gating.
3. **Real JVM Launch Engine**: Persistent JNI launch host (`nexora_jvm_host.cpp`), LWJGL/EGL/OpenAL lifecycle, `internal-8`/`17`/`21`/`25` (experimental) runtime selection, crash detection, and stdout/stderr capture.
4. **Mods, Resource Packs, Shaders & Modpacks**: Official Modrinth & CurseForge API integration, Loader installation (`Vanilla`, `Fabric`, `Forge`, `NeoForge`, `Quilt`), `options.txt` sorting, `iris.properties`/`optionsshaders.txt` config management, `.mrpack`/CurseForge `.zip` import with SHA-1 rollback and license-gated export.
5. **PojavLauncher-Style Controls & Gamepad**: Full landscape touch overlay editor (drag/resize/opacity/preset import-export), virtual keyboard/mouse/touchpad/joystick, Bluetooth/USB/PlayStation/Xbox/Generic HID gamepad handler with multi-source anti-duplicate dispatch.
6. **Premium Landscape UI**: 17 connected obsidian-crimson glassmorphism screens including full-viewport Game Launch Screen with hideable overlay.

## Renderer Compatibility Honesty Notice
Building the APK does **not** guarantee every renderer runs on every GPU:
- **Kopper Zink / Turnip**: Requires Vulkan 1.1+ driver support and compatible ICD. Older Mali-T830 and Adreno 506 GPUs must not be forced onto Zink.
- **GL4ES**: Recommended for legacy OpenGL 2.1 compatibility (not modern core shader packs).
- **VirGLRenderer**: Only usable when a virtual GPU socket/daemon is explicitly present.
- **Java 25 (`internal-25`)**: Experimental opt-in only; Minecraft `1.20.5–1.21.4` defaults to Java 21 (`internal-21`).

## Build Outputs & Verification
- `nexora-launcher-debug-armeabi-v7a.apk`
- `nexora-launcher-release-armeabi-v7a.apk`
- `nexora-launcher-debug-arm64-v8a.apk`
- `nexora-launcher-release-arm64-v8a.apk`
- `SHA256SUMS.txt` (generated strictly by `scripts/verify-abi.sh` after ABI isolation & payload checks pass)

## Triggering a Real Signed Release
1. Configure repository secrets: `NEXORA_KEYSTORE_BASE64`, `NEXORA_KEYSTORE_PASSWORD`, `NEXORA_KEY_ALIAS`, `NEXORA_KEY_PASSWORD`.
2. Push tag: `git tag v1.0.0 && git push origin v1.0.0`.
3. Download verified APKs + `SHA256SUMS.txt` from **GitHub Releases**.
