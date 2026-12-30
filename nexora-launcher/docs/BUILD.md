# Panduan Build — Nexora Launcher (Tahap 1)

Dokumen ini menjelaskan cara mengompilasi `nexora-launcher-debug-armeabi-v7a.apk` dan `nexora-launcher-debug-arm64-v8a.apk` secara terpisah.

## 1. Prasyarat

- **JDK 17** (Eclipse Temurin / OpenJDK 17)
- **Android SDK** (`platforms;android-35`, `build-tools;35.0.0`)
- **Android NDK r27** (`ndk;27.2.12479018`)
- **CMake 3.22.1** (`cmake;3.22.1`)
- **Gradle 8.11.1**
- **Rust stable** via `rustup` + `cargo-ndk`

```bash
rustup target add armv7-linux-androideabi aarch64-linux-android
cargo install cargo-ndk
```

## 2. Environment Variables

```bash
export ANDROID_HOME="$HOME/Android/Sdk"
export ANDROID_NDK_HOME="$ANDROID_HOME/ndk/27.2.12479018"
export ANDROID_API_LEVEL=24
```

## 3. Build ARMv7 32-bit (`armeabi-v7a`)

```bash
bash scripts/build-rust-android.sh armeabi-v7a
gradle assembleDebug -PnexoraTargetAbis=armeabi-v7a -PnexoraBuildRust=false
bash scripts/verify-abi.sh app/build/outputs/apk/debug
```

Output:
`app/build/outputs/apk/debug/nexora-launcher-debug-armeabi-v7a.apk`

## 4. Build ARM64 64-bit (`arm64-v8a`)

```bash
bash scripts/build-rust-android.sh arm64-v8a
gradle assembleDebug -PnexoraTargetAbis=arm64-v8a -PnexoraBuildRust=false
bash scripts/verify-abi.sh app/build/outputs/apk/debug
```

Output:
`app/build/outputs/apk/debug/nexora-launcher-debug-arm64-v8a.apk`

## 5. Build Otomatis via GitHub Actions

Push repository ini ke GitHub. Workflow `.github/workflows/android-build.yml` otomatis menjalankan:

1. `cargo check --all-targets` pada host.
2. Matrix job paralel terpisah untuk `armeabi-v7a` dan `arm64-v8a`.
3. Verifikasi ELF machine header (`readelf -h`) dan isolasi library dalam APK (`unzip -Z1`).
4. Upload dua artifact APK terpisah:
   - `nexora-launcher-debug-armeabi-v7a`
   - `nexora-launcher-debug-arm64-v8a`

## 6. Catatan Kompatibilitas

- **Jangan mencampurkan** binary `.so` atau JVM runtime 32-bit ke dalam APK 64-bit (dan sebaliknya).
- Semua library Rust (`libnexora_core.so`) dan C++ (`libnexora_renderer.so`) dikompilasi dengan flag `-Wl,-z,max-page-size=16384` untuk kompatibilitas Android 15 (16 KB page size).
- Koneksi jaringan diwajibkan HTTPS (`android:usesCleartextTraffic="false"` dan `reqwest::Client::builder().https_only(true)`).
