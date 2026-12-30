# Java Runtime Engine — Nexora Launcher

Dokumen ini menjelaskan arsitektur **Java Runtime Engine asli** di Nexora Launcher serta laporan jujur hasil build & runtime test.

## 1. Empat Slot Runtime Terpisah

Setiap runtime disimpan di folder terisolasi di bawah `<externalFilesDir>/runtime/<slot>/`:

| Slot | Distribusi Legal | Lisensi | `arm64-v8a` | `armeabi-v7a` | Rekomendasi Minecraft |
| --- | --- | --- | --- | --- | --- |
| `internal-8` | OpenJDK 8u (Android bionic multiarch) | GPLv2+CPE | Didukung | Didukung | `<= 1.16.5`, Beta/Alpha (atau sesuai metadata) |
| `internal-17` | OpenJDK 17 LTS (Android bionic multiarch) | GPLv2+CPE | Didukung | Didukung (heap maks `1536 MB`) | `1.17.x` – `1.20.4` |
| `internal-21` | OpenJDK 21 LTS (Android bionic multiarch) | GPLv2+CPE | Didukung | **Tidak didukung / tidak tersedia** | `1.20.5` – `1.21.4` |
| `internal-25` | OpenJDK 25 LTS (eksperimental / Adoptium upstream) | GPLv2+CPE | **Eksperimental** (custom build/import) | **Tidak didukung** | Hanya uji eksperimental, **tidak dipaksakan** untuk `1.21.4` |

Sumber legal upstream:
- Android bionic multiarch builds: `https://github.com/PojavLauncherTeam/android-openjdk-build-multiarch`
- OpenJDK 25 LTS upstream reference: `https://github.com/adoptium/temurin25-binaries`

> **Catatan penting:** Binary Linux glibc desktop (`adoptium.net` tarballs standar) **tidak** berjalan langsung di Android bionic libc tanpa cross-compile Android NDK. Jangan mengemas binary glibc mentah sebagai runtime Android.

## 2. Arsitektur Pemanggilan JVM di Android

1. **Rust `java_runtime.rs`** (`libnexora_core.so`):
   - Ekstraksi arsip aman (`.tar.xz`, `.tar.gz`, `.tar`, `.zip`) menggunakan pure-Rust `tar` + `flate2` + `lzma-rs` (tanpa C dependency silang).
   - Validasi header ELF (`EM_ARM=40` vs `EM_AARCH64=183`), bit executable, `libjvm.so`, `libjava.so`, metadata `release`, dan checksum SHA-256 `libjvm.so`.
   - Staging atomik + backup otomatis saat update (rollback otomatis bila validasi gagal).
   - Pembuatan `JAVA_HOME`, `LD_LIBRARY_PATH` (mencakup `lib/aarch64/*` atau `lib/arm/*`), `PATH`, `TMPDIR`, heap `-Xms`/`-Xmx` sesuai batas ABI, serta argumen JVM (`G1GC`, `--enable-native-access=ALL-UNNAMED` untuk Java 21+).
   - Katalog runtime, download via `DownloadManager` Stage 1 (HTTPS, progress, pause/resume, retry, SHA-256, cache, cancel), install, update, delete, verify, select default, dan deteksi inkompatibilitas.
2. **C/C++ `nexora_jvm_host.cpp`** (`libnexora_renderer.so`):
   - Menggunakan POSIX `dlopen(libjvm.so, RTLD_NOW | RTLD_GLOBAL)` dan `dlsym("JNI_CreateJavaVM")` — solusi standar launcher Minecraft Java di Android 10+ yang dibatasi kebijakan W^X SELinux terhadap `execve` pada direktori data aplikasi.
   - Memanggil `java.lang.System.getProperty("java.version" / "java.vendor" / "java.vm.name" / "os.arch")` dan `java.lang.Runtime.getRuntime().maxMemory()` langsung di dalam JVM yang menyala.
3. **Kotlin `RuntimeManager.kt`**:
   - Integrasi `NativeBridge` + penemuan asset GitHub Releases `android-openjdk-build-multiarch` yang difilter ketat per ABI perangkat.

## 3. Aturan Kompatibilitas Minecraft → Java

| Versi Minecraft | Runtime Dipilih | Catatan |
| --- | --- | --- |
| `<= 1.16.5`, Beta, Alpha | `internal-8` (atau sesuai `javaVersion.majorVersion`) | Mengikuti metadata resmi bila ada |
| `1.17` – `1.17.1` | `internal-17` (atau metadata) | Stabil di Java 17 |
| `1.18` – `1.20.4` | `internal-17` | Wajib Java 17 |
| `1.20.5` – `1.21.4` | `internal-21` | Wajib Java 21 |
| `internal-25` | Hanya opt-in eksperimental | **Tidak** dipaksakan untuk `1.21.4` |

## 4. Laporan Hasil Build & Runtime Test (Jujur)

| Pengujian | Status | Detail Aktual |
| --- | --- | --- |
| Validasi sintaks C++ `nexora_jvm_host.cpp` (`g++ -std=c++17 -Wall -Wextra -Werror`) | **Lulus** (verifikasi host) | Dijalankan di container Linux saat build ini |
| Validasi skrip `build-openjdk-android.sh` (`bash -n`) | **Lulus** | Tidak ada error sintaks |
| Validasi 4 slot runtime (`internal-8`, `17`, `21`, `25`) & aturan versi | **Lulus** | Terverifikasi pada kode Rust & endpoint API workbench |
| Kompilasi APK `armeabi-v7a` & `arm64-v8a` | **Belum dijalankan** | Container tidak memiliki `rustc`, `cargo`, `java`, `gradle`, `cmake`, Android SDK/NDK |
| Eksekusi `dlopen(libjvm.so)` + `JNI_CreateJavaVM` pada perangkat Android | **Belum dijalankan** | Membutuhkan perangkat/emulator Android + arsip OpenJDK Android bionic yang sudah terpasang |

Untuk menjalankan uji JVM nyata di perangkat Android:
1. Build APK debug `arm64-v8a` (atau `armeabi-v7a` untuk Java 8/17) lewat GitHub Actions CI atau mesin lokal.
2. Buka tab **Runtimes** → **Import File** untuk memasang arsip OpenJDK Android (`.tar.xz` / `.tar.gz` / `.zip`) yang legal dan cocok ABI.
3. Tekan **Test JVM** untuk mem-boot JVM asli melalui `dlopen(libjvm.so)` dan membaca `java.version` serta `maxMemory` langsung dari JVM.
