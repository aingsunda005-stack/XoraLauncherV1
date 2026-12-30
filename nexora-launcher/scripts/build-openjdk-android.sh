#!/usr/bin/env bash
set -euo pipefail

# Helper script for obtaining/building LEGAL OpenJDK Android bionic runtimes
# using upstream PojavLauncherTeam/android-openjdk-build-multiarch scripts.
#
# Usage:
#   bash scripts/build-openjdk-android.sh <internal-8|internal-17|internal-21|internal-25> <arm64-v8a|armeabi-v7a>

SLOT="${1:-}"
ABI="${2:-arm64-v8a}"

if [[ -z "$SLOT" ]]; then
    echo "Usage: $0 <internal-8|internal-17|internal-21|internal-25> <arm64-v8a|armeabi-v7a>" >&2
    exit 1
fi

case "$SLOT:$ABI" in
    internal-8:arm64-v8a|internal-8:armeabi-v7a)
        JDK_BRANCH="8"
        ;;
    internal-17:arm64-v8a|internal-17:armeabi-v7a)
        JDK_BRANCH="17"
        ;;
    internal-21:arm64-v8a)
        JDK_BRANCH="21"
        ;;
    internal-21:armeabi-v7a)
        echo "ERROR: internal-21 (OpenJDK 21) is NOT supported on 32-bit armeabi-v7a." >&2
        exit 1
        ;;
    internal-25:arm64-v8a)
        echo "NOTE: internal-25 (OpenJDK 25) is EXPERIMENTAL and requires custom Android bionic patches." >&2
        JDK_BRANCH="25"
        ;;
    internal-25:armeabi-v7a)
        echo "ERROR: internal-25 (OpenJDK 25) is NOT supported on 32-bit armeabi-v7a." >&2
        exit 1
        ;;
    *)
        echo "ERROR: Unsupported slot/ABI combination: $SLOT on $ABI" >&2
        exit 1
        ;;
esac

if [[ -z "${ANDROID_NDK_HOME:-}" ]]; then
    echo "ERROR: ANDROID_NDK_HOME must be set before cross-compiling OpenJDK for Android." >&2
    exit 1
fi

WORK_DIR="${PWD}/openjdk-build-${SLOT}-${ABI}"
echo "==> Upstream legal OpenJDK Android build source: https://github.com/PojavLauncherTeam/android-openjdk-build-multiarch"
echo "==> Target slot: $SLOT (JDK $JDK_BRANCH) | ABI: $ABI"
echo "==> Output workspace: $WORK_DIR"
echo "    License: GPLv2 with Classpath Exception (OpenJDK)"

if [[ ! -d "$WORK_DIR" ]]; then
    git clone --depth=1 https://github.com/PojavLauncherTeam/android-openjdk-build-multiarch.git "$WORK_DIR"
fi

echo "==> Repository prepared at $WORK_DIR"
echo "    Follow its buildjdk.sh / tarjdk.sh instructions for JDK $JDK_BRANCH targeting $ABI."
echo "    For Java 25 upstream source reference: https://github.com/adoptium/temurin25-binaries"
