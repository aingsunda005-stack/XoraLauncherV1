# Arsitektur Teknis — Nexora Launcher

## Lapisan Sistem

```text
+-----------------------------------------------------------------+
|                 Android UI Layer (Kotlin / XML)                 |
|  MainActivity (Landscape Fullscreen)  ·  LauncherViewModel      |
|  StorageManager (Scoped Storage + SAF File Picker)              |
+------------------------------+----------------------------------+
                               |
                        NativeBridge.kt (JNI)
               +---------------+---------------+
               |                               |
+--------------v--------------+   +------------v------------------+
|   libnexora_core.so (Rust)  |   | libnexora_renderer.so (C/C++) |
|  15 Core Modules + Tokio    |   | EGL / OpenGL ES Probe         |
|  reqwest (rustls HTTPS)     |   | ANativeWindow Lifecycle       |
+--------------+--------------+   +-------------------------------+
               |
  Android Scoped Storage (getExternalFilesDir)
  runtime/ · minecraft/{versions,libraries,assets,mods,...}
  config/ · accounts/ · controls/ · logs/
```

## Isolasi ABI (`armeabi-v7a` vs `arm64-v8a`)

| Aspek | `armeabi-v7a` (32-bit) | `arm64-v8a` (64-bit) |
| --- | --- | --- |
| Rust Target | `armv7-linux-androideabi` | `aarch64-linux-android` |
| ELF `e_machine` | `40` (`EM_ARM`) | `183` (`EM_AARCH64`) |
| `versionCode` offset | `+1000` | `+2000` |
| Batas RAM disarankan | Maks `1536 MB` | Maks `8192 MB` |
| Renderer tersedia | `gl4es` | `gl4es`, `angle`, `zink` |
| C++ flags | `-marm -mfpu=neon -mfloat-abi=softfp` | `-march=armv8-a` |

## Cakupan Tahap 1 vs Tahap Selanjutnya

**Tahap 1 (selesai secara struktur & implementasi fondasi):**
- Seluruh 15 modul Rust aktif tanpa mock data.
- Download manager HTTPS lengkap (progress, pause/resume, retry, checksum, cache, cancel, queue).
- Client resmi Mojang `version_manifest_v2.json`.
- JNI bridge dua arah Kotlin ↔ Rust & Kotlin ↔ C/C++.
- Skema Gradle ABI splits, CMake, skrip build/verifikasi, dan GitHub Actions CI.

**Tahap 2 (belum dimulai sesuai instruksi):**
- Integrasi penuh proses JVM (OpenJDK Android runtime bootstrap) + GL4ES/ANGLE rendering frame Minecraft asli ke `Surface`.
- Overlay kontrol sentuh aktif saat sesi Minecraft berjalan.
