#!/bin/bash
set -euo pipefail

BRIDGE_DIR="$(cd "$(dirname "$0")" && pwd)"
IOS_DIR="$(dirname "$BRIDGE_DIR")"
BUILD_DIR="$IOS_DIR/build"
NATIVE_DIR="$BUILD_DIR/brouter-native"
BROUTER_DIR="$BUILD_DIR/brouter-src/brouter-1.7.10"
J2OBJC_DIR="$BUILD_DIR/j2objc-src/j2objc-3.1"
RUNTIME="$J2OBJC_DIR/dist"

mkdir -p "$NATIVE_DIR"

ensure_source() {
    local directory="$1" archive="$2" url="$3" hash="$4"
    if [ -d "$directory" ]; then return; fi
    mkdir -p "$(dirname "$directory")" "$(dirname "$archive")"
    if [ ! -f "$archive" ]; then
        curl --fail --location --retry 2 --output "$archive.part" "$url"
        mv "$archive.part" "$archive"
    fi
    local actual
    actual="$(shasum -a 256 "$archive" | cut -d ' ' -f1)"
    if [ "$actual" != "$hash" ]; then
        echo "错误：路由依赖源码校验失败 ($archive)" >&2
        exit 1
    fi
    case "$archive" in
        *.zip) unzip -q "$archive" -d "$(dirname "$directory")" ;;
        *.tar.gz) tar -xzf "$archive" -C "$(dirname "$directory")" ;;
    esac
}

# Keep ordinary Xcode rebuilds fast. The large generated libraries remain in ios/build.
stale=0
for sdk in iphoneos iphonesimulator; do
    lib="$NATIVE_DIR/$sdk/libShiguangBRouter.a"
    if [ ! -s "$lib" ] || [ ! -s "$NATIVE_DIR/$sdk/libjre_emul.a" ] ||
        [ "$BRIDGE_DIR/RouteBridge.java" -nt "$lib" ] || [ "$BRIDGE_DIR/ShiguangBRouter.m" -nt "$lib" ] || [ "$BRIDGE_DIR/ShiguangBRouter.h" -nt "$lib" ]; then
        stale=1
    fi
done

if [ "$stale" -eq 1 ]; then
    # Full and shared Xcode targets may prepare the same generated library concurrently.
    if [ "${SHIGUANG_BROUTER_PREPARE_LOCK:-}" != held ]; then
        exec python3 - "$NATIVE_DIR/.prepare.lock" "$0" "$@" <<'PY'
import fcntl
import os
import subprocess
import sys

with open(sys.argv[1], "a") as lock:
    fcntl.flock(lock, fcntl.LOCK_EX)
    environment = dict(os.environ, SHIGUANG_BROUTER_PREPARE_LOCK="held")
    sys.exit(subprocess.call(["/bin/bash", *sys.argv[2:]], env=environment))
PY
    fi
    ensure_source "$BROUTER_DIR" "$BUILD_DIR/source-archives/brouter-1.7.10.zip" \
        https://github.com/abrensch/brouter/archive/refs/tags/v1.7.10.zip \
        6895a2607ca9c477797996f152455c9c9529135cad5748dfebdc1b9d65ade1ec
    ensure_source "$J2OBJC_DIR" "$BUILD_DIR/source-archives/j2objc-3.1.tar.gz" \
        https://github.com/google/j2objc/archive/refs/tags/3.1.tar.gz \
        f19e77e8a83113323f1701139701978ceb579e6f997bcb5638d15faee3e192b4
    if [ -x /opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home/bin/java ]; then
        export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
    elif [ -x /usr/local/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home/bin/java ]; then
        export JAVA_HOME=/usr/local/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
    else
        export JAVA_HOME="$(/usr/libexec/java_home -v 21 2>/dev/null || true)"
    fi
    export PATH="$JAVA_HOME/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
    if [ ! -x "$JAVA_HOME/bin/java" ] || ! command -v mvn >/dev/null; then
        echo '错误：BRouter iOS 首次构建需要 JDK 21 和 Maven。请安装 brew install openjdk@21 maven。' >&2
        exit 1
    fi
    SIMULATOR_ARCH="$(uname -m)"
    if [ "$SIMULATOR_ARCH" = arm64 ]; then
        j2objc_archs='iphone64 simulator64'
    else
        j2objc_archs='iphone64 simulator'
    fi
    jobs="$(sysctl -n hw.logicalcpu 2>/dev/null || echo 8)"
    if [ "$jobs" -gt 12 ]; then jobs=12; fi
    if [ ! -s "$RUNTIME/lib/iphone/libjre_emul.a" ] || [ ! -s "$RUNTIME/lib/simulator/libjre_emul.a" ]; then
        # Newer Apple Clang treats this upstream OpenJDK float-conversion warning as an error.
        (cd "$J2OBJC_DIR" && J2OBJC_ARCHS="$j2objc_archs" WARNINGS='-Wno-error=implicit-const-int-float-conversion' make -j "$jobs" jre_emul_dist)
    fi
    sourcepaths=()
    sources=()
    for module in core codec mapaccess expressions util; do
        path="$BROUTER_DIR/brouter-$module/src/main/java"
        sourcepaths+=("$path")
        while IFS= read -r -d '' source; do sources+=("$source"); done < <(find "$path" -name '*.java' -print0)
    done
    sourcepath="$(IFS=:; echo "${sourcepaths[*]}")"
    mkdir -p "$NATIVE_DIR/generated"
    "$RUNTIME/j2objc" -d "$NATIVE_DIR/generated" -encoding UTF-8 -use-arc -source 11 \
        -sourcepath "$sourcepath" "${sources[@]}" "$BRIDGE_DIR/RouteBridge.java"
    python3 "$BRIDGE_DIR/compile-native.py" "$IOS_DIR" "$SIMULATOR_ARCH" "$jobs"
fi

# Ship the matching BRouter profile files and third-party notices inside the signed bundle.
if [ "$#" -ge 1 ]; then
    resources="$1"
    mkdir -p "$resources/BRouterProfiles" "$resources/BRouterLicenses"
    cp "$IOS_DIR/../android/assets/brouter/profiles2/"* "$resources/BRouterProfiles/"
    cp "$IOS_DIR/../android/assets/brouter/LICENSE" "$resources/BRouterLicenses/BRouter.txt"
    if [ -f "$J2OBJC_DIR/LICENSE" ]; then cp "$J2OBJC_DIR/LICENSE" "$resources/BRouterLicenses/J2ObjC.txt"; fi
    if [ -d "$RUNTIME/third_party_licenses" ]; then cp "$RUNTIME/third_party_licenses/"* "$resources/BRouterLicenses/"; fi
fi
