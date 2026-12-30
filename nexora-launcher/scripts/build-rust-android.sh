#!/usr/bin/env bash
set -euo pipefail

# Cross-compiles rust-core into ABI-isolated Android shared libraries.
# Usage: bash scripts/build-rust-android.sh armeabi-v7a,arm64-v8a

ABIS="${1:-armeabi-v7a,arm64-v8a}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUST_DIR="$ROOT_DIR/rust-core"
JNILIBS_DIR="$ROOT_DIR/app/src/main/jniLibs"
API_LEVEL="${ANDROID_API_LEVEL:-24}"

if ! command -v cargo >/dev/null 2>&1; then
    echo "ERROR: cargo not found. Install Rust via https://rustup.rs" >&2
    exit 1
fi

if ! command -v cargo-ndk >/dev/null 2>&1; then
    echo "ERROR: cargo-ndk not found. Run: cargo install cargo-ndk" >&2
    exit 1
fi

if [[ -z "${ANDROID_NDK_HOME:-}" ]]; then
    echo "ERROR: ANDROID_NDK_HOME is not set. Point it to your Android NDK r27 directory." >&2
    exit 1
fi

IFS=',' read -r -a ABI_LIST <<< "$ABIS"

for ABI in "${ABI_LIST[@]}"; do
    ABI="$(echo "$ABI" | xargs)"
    case "$ABI" in
        armeabi-v7a)
            TARGET="armv7-linux-androideabi"
            EXPECTED_MACHINE="ARM"
            ;;
        arm64-v8a)
            TARGET="aarch64-linux-android"
            EXPECTED_MACHINE="AArch64"
            ;;
        *)
            echo "ERROR: Unsupported ABI '$ABI'. Allowed: armeabi-v7a, arm64-v8a" >&2
            exit 1
            ;;
    esac

    echo "==> Building rust-core for $ABI ($TARGET, API $API_LEVEL)"
    rm -rf "$JNILIBS_DIR/$ABI"
    mkdir -p "$JNILIBS_DIR/$ABI"

    cargo ndk \
        --manifest-path "$RUST_DIR/Cargo.toml" \
        -t "$ABI" \
        --platform "$API_LEVEL" \
        -o "$JNILIBS_DIR" \
        build --release

    SO_PATH="$JNILIBS_DIR/$ABI/libnexora_core.so"
    if [[ ! -f "$SO_PATH" ]]; then
        echo "ERROR: Expected native library missing: $SO_PATH" >&2
        exit 1
    fi

    if command -v readelf >/dev/null 2>&1; then
        MACHINE="$(readelf -h "$SO_PATH" | awk -F: '/Machine:/ {print $2}' | xargs)"
        echo "    ELF Machine: $MACHINE"
        if [[ "$MACHINE" != *"$EXPECTED_MACHINE"* ]]; then
            echo "ERROR: ABI mismatch for $SO_PATH! Expected $EXPECTED_MACHINE, got $MACHINE" >&2
            exit 1
        fi
    fi
done

echo "==> Rust Android cross-compilation complete."
