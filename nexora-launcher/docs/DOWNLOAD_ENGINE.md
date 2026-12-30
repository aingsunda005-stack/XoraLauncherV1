# Minecraft Download Engine & Version Manager — Nexora Launcher

Dokumen ini menjelaskan **Minecraft Download Engine** yang terhubung langsung ke metadata resmi Mojang (`https://piston-meta.mojang.com/mc/game/version_manifest_v2.json`) hingga Minecraft Java Edition **1.21.4** (dan versi rilis terbaru dari manifest resmi).

## 1. Kebijakan Sumber Resmi (Allowlist Host HTTPS)

Seluruh unduhan melewati validator `ensure_official_mojang_url()` di `rust-core/src/modules/version_manager.rs` yang **hanya mengizinkan HTTPS** dari host resmi Mojang:

- `piston-meta.mojang.com`
- `piston-data.mojang.com`
- `launchermeta.mojang.com`
- `launcher.mojang.com`
- `libraries.minecraft.net`
- `resources.download.minecraft.net`

URL pihak ketiga, mirror tidak resmi, atau koneksi HTTP non-TLS langsung ditolak.

## 2. Alur Instalasi Resmi (`minecraft_manager.rs`)

1. Ambil `version_manifest_v2.json` → pisahkan `release` dan `snapshot`.
2. Unduh metadata `<version>.json` dan validasi **SHA-1** terhadap nilai di manifest.
3. Unduh `client.jar` resmi ke `minecraft/versions/<id>/<id>.jar` dengan **SHA-1**.
4. Evaluasi seluruh `libraries[].rules[]` untuk `os.name == "linux"` dan ABI aktif (`arm64-v8a` / `armeabi-v7a`).
5. Tangani **natives** (`downloads.classifiers` untuk `natives-linux`), verifikasi ELF header (`EM_ARM=40` / `EM_AARCH64=183`), dan lewati binary desktop x86 yang tidak kompatibel.
6. Unduh `assetIndex` JSON ke `minecraft/assets/indexes/<id>.json` dengan **SHA-1**.
7. Masukkan seluruh object asset ke queue `DownloadManager` (progress, pause/resume `Range`, retry backoff, cache, cancel) menuju `minecraft/assets/objects/<prefix>/<hash>`.
8. Sediakan manajemen **instance** terisolasi di `minecraft/instances/<uuid>/` dengan `game/` terpisah (saves, mods, resourcepacks, shaderpacks) sementara `versions/`, `libraries/`, dan `assets/` dipakai bersama.
9. Sediakan **verify & repair** (`verify_and_repair_version`) yang memindai SHA-1 seluruh file instalasi dan hanya mengunduh ulang file yang hilang atau rusak.

## 3. Struktur Penyimpanan Scoped Storage

```text
minecraft/
├── versions/<id>/
│   ├── <id>.json
│   ├── <id>.jar
│   └── natives/<abi>/
├── libraries/<maven-path>.jar
├── assets/
│   ├── indexes/<asset-index-id>.json
│   └── objects/<xx>/<sha1>
└── instances/<uuid>/
    ├── instance.json
    └── game/{saves,mods,resourcepacks,shaderpacks}/
```

## 4. Laporan Pengujian Jujur (Stage 3)

| Pengujian | Status | Detail Aktual |
| --- | --- | --- |
| Live Mojang `version_manifest_v2.json` HTTPS fetch | **Lulus** | Terhubung ke `piston-meta.mojang.com` dan membaca entri `1.21.4` |
| Live Mojang `1.21.4.json` metadata parse & rule filter | **Lulus** | `client.jar` = 28.34 MB / 27.02 MiB (`sha1: a7e5a6024bfd...`), `assetIndex` `19` (425.74 MB / 406.02 MiB total), `javaVersion: 21`, `libraries`: 70 kompatibel dari 113 total |
| Validator URL resmi Mojang & penolakan host non-resmi | **Lulus** | Terimplementasi di `version_manager.rs` dan proxy `/api/mojang-version-detail` |
| Validasi statis proyek (C++, bash, XML, TOML, TS lint, build) | **Lulus** | Terverifikasi pada container Linux |
| Live Mojang multi-version audit (`1.12.2`, `1.16.5`, `1.20.4`, `1.21.4`, `26.4.1`) | **Lulus** | `1.12.2` (Java 8, legacy `minecraftArguments`, 4 linux natives), `1.16.5` (Java 8, 8 linux natives), `1.20.4` (Java 17, 88 libs), `1.21.4` (Java 21, 70/113 compatible libs), `26.4.1` (Java 25, 115 libs) |
| Integrasi Launch Plan (modern `arguments` + legacy `minecraftArguments` + verifikasi native classifiers) | **Lulus** (audit kode) | Siap dikonsumsi langsung oleh Launch Engine pada tahap berikutnya |
| Unduhan penuh 425 MB assets + eksekusi APK di perangkat Android | **Belum dijalankan** | Membutuhkan build APK melalui GitHub Actions CI / Android NDK r27 pada perangkat Android |
