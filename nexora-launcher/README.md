# Nexora Launcher — Tahap 1 (Fondasi)

Launcher **Minecraft Java Edition** native untuk Android yang dibangun di atas arsitektur hybrid:

- **Rust (`rust-core/`)**: Core launcher engine (15 modul aktif) dengan HTTPS client berbasis `rustls-tls` (tanpa dependensi OpenSSL silang).
- **Kotlin (`app/`)**: Android application layer (orientasi utama landscape, fullscreen immersive, scoped storage, file picker SAF).
- **JNI Bridge (`NativeBridge.kt` / `lib.rs` / `nexora_renderer_jni.cpp`)**: Jembatan komunikasi tipe aman antara Kotlin, Rust, dan C/C++.
- **C/C++ + CMake (`native-graphics/`)**: Probe kapabilitas EGL/OpenGL ES nyata dan lifecycle `ANativeWindow`.
- **Gradle Android Build System**: Pemisahan build APK ketat untuk **`armeabi-v7a` (ARMv7 32-bit)** dan **`arm64-v8a` (ARM64 64-bit)** (`isUniversalApk = false`).

## Status Kejujuran Kompilasi Tahap 1

> **Penting:** Proyek ini dibuat dan divalidasi secara statis di lingkungan container Linux tanpa `rustc`, `cargo`, `java`, `gradle`, `cmake`, maupun Android SDK/NDK. Oleh karena itu **APK debug belum dikompilasi di lingkungan ini**.
> Gunakan GitHub Actions workflow `.github/workflows/android-build.yml` atau instruksi di [`docs/BUILD.md`](docs/BUILD.md) pada mesin dengan Android NDK r27 & Rust toolchain untuk mengompilasi dan memverifikasi kedua ABI.

## Identitas Proyek

- **Package Name Permanen**: `com.nexora.launcher`
- **Minimum SDK**: API 24 (Android 7.0)
- **Target / Compile SDK**: API 35 (Android 15)
- **Target ABI**: `armeabi-v7a` (offset `versionCode +1000`) & `arm64-v8a` (offset `versionCode +2000`)

## 15 Modul Rust Engine (`rust-core/src/modules/`)

1. `core_engine.rs` — Lifecycle, deteksi ABI, struktur direktori, registry modul
2. `java_runtime.rs` — Scanner JVM & validasi header ELF (`EM_ARM=40` vs `EM_AARCH64=183`)
3. `minecraft_manager.rs` — Parser `version.json`, filter rule OS/arch, builder classpath
4. `version_manager.rs` — Client HTTPS resmi `https://piston-meta.mojang.com/mc/game/version_manifest_v2.json`
5. `download_manager.rs` — Queue HTTPS dengan progress, pause/resume `Range`, retry backoff, SHA-1/SHA-256, cache, cancel
6. `account_manager.rs` — Penyimpanan akun atomik & kalkulasi UUIDv3 `OfflinePlayer:<name>`
7. `auth_manager.rs` — Alur Microsoft OAuth2 Device Code, XBL, XSTS, dan Minecraft Services
8. `renderer_manager.rs` — Katalog renderer berbasis ABI (`gl4es`, `angle`, `zink`)
9. `mod_manager.rs` — Inspector `.jar` untuk `fabric.mod.json`, `META-INF/mods.toml`, dan `META-INF/neoforge.mods.toml`
10. `resourcepack_manager.rs` — Reader `pack.mcmeta` pada arsip `.zip`
11. `shader_manager.rs` — Validator struktur `shaders/` dan `shaders.properties`
12. `modpack_manager.rs` — Parser Modrinth `.mrpack` (`modrinth.index.json`) dan CurseForge `manifest.json`
13. `input_manager.rs` — Penyimpanan profil kontrol sentuh & keybind GLFW
14. `config_manager.rs` — Penyimpanan konfigurasi atomik dengan batas RAM per ABI (ARMv7 <= 1536 MB)
15. `log_manager.rs` — Ring-buffer in-memory & writer file log persisten

## Dokumentasi Lanjutan

- [Panduan Build ARMv7 & ARM64](docs/BUILD.md)
- [Arsitektur JNI, Storage & ABI](docs/ARCHITECTURE.md)
