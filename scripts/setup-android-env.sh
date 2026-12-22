#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

JDK_DIR="$HOME/.local/jdks/microsoft-jdk-17.0.20.1"
if [[ ! -x "$JDK_DIR/bin/javac" ]]; then
  mkdir -p "$JDK_DIR"
  tmp_tgz="$(mktemp /tmp/msjdk17.XXXXXX.tar.gz)"
  trap 'rm -f "${tmp_tgz:-}" "${tmp_brouter:-}"' EXIT
  curl -fSL "https://aka.ms/download-jdk/microsoft-jdk-17.0.20.1-linux-x64.tar.gz" -o "$tmp_tgz"
  tar -xzf "$tmp_tgz" --strip-components=1 -C "$JDK_DIR"
  rm -f "$tmp_tgz"
fi

export JAVA_HOME="$JDK_DIR"
export PATH="$JAVA_HOME/bin:$PATH"

SDK_ROOT="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/opt/android-sdk}}"
export ANDROID_HOME="$SDK_ROOT"

if [[ -f "$HOME/.bashrc" ]]; then
  sed -i '/case \$- in/,/esac/d' "$HOME/.bashrc" 2>/dev/null || true
fi
touch "$HOME/.bashrc"
grep -qxF "export JAVA_HOME=\"$JDK_DIR\"" "$HOME/.bashrc" || echo "export JAVA_HOME=\"$JDK_DIR\"" >> "$HOME/.bashrc"
grep -qxF 'export PATH="$JAVA_HOME/bin:$PATH"' "$HOME/.bashrc" || echo 'export PATH="$JAVA_HOME/bin:$PATH"' >> "$HOME/.bashrc"
grep -qxF "export ANDROID_HOME=\"$SDK_ROOT\"" "$HOME/.bashrc" || echo "export ANDROID_HOME=\"$SDK_ROOT\"" >> "$HOME/.bashrc"

SDKMANAGER="$SDK_ROOT/cmdline-tools/latest/bin/sdkmanager"
if [[ -x "$SDKMANAGER" ]]; then
  packages=()
  [[ -d "$SDK_ROOT/build-tools/36.0.0" ]] || packages+=("build-tools;36.0.0")
  [[ -d "$SDK_ROOT/platforms/android-36" ]] || packages+=("platforms;android-36")
  if [[ ${#packages[@]} -gt 0 ]]; then
    yes | "$SDKMANAGER" --sdk_root="$SDK_ROOT" "${packages[@]}" >/dev/null || true
    for pkg in "${packages[@]}"; do
      dir_path="${pkg//;/\/}"
      if [[ ! -d "$SDK_ROOT/$dir_path" ]]; then
        echo "Failed to install Android SDK package: $pkg" >&2
        exit 1
      fi
    done
  fi
fi

mkdir -p "$ROOT_DIR/android/sdk"

AMAP_JAR="$ROOT_DIR/android/sdk/amap-11.3.100.jar"
AMAP_SHA="4a3bf1c9863a8853908cb8a5c9d0bf274d894dc3affcf0e38009402c8c2387a6"
if [[ ! -f "$AMAP_JAR" ]] || [[ "$(shasum -a 256 "$AMAP_JAR" | cut -d ' ' -f 1)" != "$AMAP_SHA" ]]; then
  curl -fSL "https://repo1.maven.org/maven2/com/amap/api/3dmap-location-search/11.3.100_loc11.3.101_sea9.8.1/3dmap-location-search-11.3.100_loc11.3.101_sea9.8.1.jar" -o "$AMAP_JAR"
fi

BROUTER_JAR="$ROOT_DIR/android/sdk/brouter-1.7.10.jar"
BROUTER_SHA="1400a9d9cf81988c5cdbb8a4b1185f0f9bdfd030d2de21ab3460cc643809b79c"
if [[ ! -f "$BROUTER_JAR" ]] || [[ "$(shasum -a 256 "$BROUTER_JAR" | cut -d ' ' -f 1)" != "$BROUTER_SHA" ]]; then
  tmp_brouter="$(mktemp /tmp/brouter-1.7.10.XXXXXX.zip)"
  trap 'rm -f "${tmp_tgz:-}" "${tmp_brouter:-}"' EXIT
  curl -fSL "https://github.com/abrensch/brouter/archive/refs/tags/v1.7.10.zip" -o "$tmp_brouter"
  bash "$ROOT_DIR/android/prepare-brouter.sh" "$tmp_brouter"
  rm -f "$tmp_brouter"
fi

LOCK_SHA="$(shasum -a 256 "$ROOT_DIR/package-lock.json" | cut -d ' ' -f 1)"
if [[ ! -d "$ROOT_DIR/node_modules" ]] || [[ "$(cat "$ROOT_DIR/node_modules/.lock.sha256" 2>/dev/null || true)" != "$LOCK_SHA" ]]; then
  npm ci --no-audit --no-fund
  printf '%s\n' "$LOCK_SHA" > "$ROOT_DIR/node_modules/.lock.sha256"
fi
