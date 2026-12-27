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
  curl -fSL "https://repo1.maven.org/maven2/com/amap/api/3dmap-location-search/11.3.100_loc11.3.101_sea9.8.1/3dmap-location-search-11.3.100_loc11.3.101_sea9.8.1.jar" -o "$AMAP_JAR" \
    || curl -fSL "https://maven-central.storage-download.googleapis.com/maven2/com/amap/api/3dmap-location-search/11.3.100_loc11.3.101_sea9.8.1/3dmap-location-search-11.3.100_loc11.3.101_sea9.8.1.jar" -o "$AMAP_JAR"
fi

CURL_FLAGS=(-fSL --retry 5 --retry-delay 3 --retry-all-errors)

BROUTER_JAR="$ROOT_DIR/android/sdk/brouter-1.7.10.jar"
BROUTER_SHA="1400a9d9cf81988c5cdbb8a4b1185f0f9bdfd030d2de21ab3460cc643809b79c"
if [[ ! -f "$BROUTER_JAR" ]] || [[ "$(shasum -a 256 "$BROUTER_JAR" | cut -d ' ' -f 1)" != "$BROUTER_SHA" ]]; then
  tmp_brouter="$(mktemp /tmp/brouter-1.7.10.XXXXXX.zip)"
  trap 'rm -f "${tmp_tgz:-}" "${tmp_brouter:-}"' EXIT
  curl "${CURL_FLAGS[@]}" "https://github.com/abrensch/brouter/archive/refs/tags/v1.7.10.zip" -o "$tmp_brouter"
  bash "$ROOT_DIR/android/prepare-brouter.sh" "$tmp_brouter"
  rm -f "$tmp_brouter"
fi

LITERT_AAR="$ROOT_DIR/android/sdk/litert-1.0.1.aar"
LITERT_SHA="467679820f836fe70418f01c9f6689f328f79fbf2cbabe197eab70b209b43e8d"
if [[ ! -f "$LITERT_AAR" ]] || [[ "$(shasum -a 256 "$LITERT_AAR" | cut -d ' ' -f 1)" != "$LITERT_SHA" ]]; then
  curl "${CURL_FLAGS[@]}" "https://dl.google.com/dl/android/maven2/com/google/ai/edge/litert/litert/1.0.1/litert-1.0.1.aar" -o "$LITERT_AAR"
fi

LITERT_API_AAR="$ROOT_DIR/android/sdk/litert-api-1.0.1.aar"
LITERT_API_SHA="b51b05d8160a9e59e5a6140a228421bd8c594f205a7a7dfa2028bfacaf5a74aa"
if [[ ! -f "$LITERT_API_AAR" ]] || [[ "$(shasum -a 256 "$LITERT_API_AAR" | cut -d ' ' -f 1)" != "$LITERT_API_SHA" ]]; then
  curl "${CURL_FLAGS[@]}" "https://dl.google.com/dl/android/maven2/com/google/ai/edge/litert/litert-api/1.0.1/litert-api-1.0.1.aar" -o "$LITERT_API_AAR"
fi

LITERT_GPU_AAR="$ROOT_DIR/android/sdk/litert-gpu-1.0.1.aar"
LITERT_GPU_SHA="b757c4ddec610fc576b2827241118f05c8168da0f06f0b781a075e51ae993ba3"
if [[ ! -f "$LITERT_GPU_AAR" ]] || [[ "$(shasum -a 256 "$LITERT_GPU_AAR" | cut -d ' ' -f 1)" != "$LITERT_GPU_SHA" ]]; then
  curl "${CURL_FLAGS[@]}" "https://dl.google.com/dl/android/maven2/com/google/ai/edge/litert/litert-gpu/1.0.1/litert-gpu-1.0.1.aar" -o "$LITERT_GPU_AAR"
fi

LITERT_GPU_API_AAR="$ROOT_DIR/android/sdk/litert-gpu-api-1.0.1.aar"
LITERT_GPU_API_SHA="22ea8e2f89cf94f28632c4ec2941139c2da4e068965a8aeee357ead1e5400f55"
if [[ ! -f "$LITERT_GPU_API_AAR" ]] || [[ "$(shasum -a 256 "$LITERT_GPU_API_AAR" | cut -d ' ' -f 1)" != "$LITERT_GPU_API_SHA" ]]; then
  curl "${CURL_FLAGS[@]}" "https://dl.google.com/dl/android/maven2/com/google/ai/edge/litert/litert-gpu-api/1.0.1/litert-gpu-api-1.0.1.aar" -o "$LITERT_GPU_API_AAR"
fi

mkdir -p "$ROOT_DIR/android/sdk/models"
MOBILENET_MODEL="$ROOT_DIR/android/sdk/models/mobilenet_v3_small.tflite"
MOBILENET_SHA="bbbb4c51a55a53905af1daec995ca1aae355046f8839bb8c9f5ce9271394bc40"
if [[ ! -f "$MOBILENET_MODEL" ]] || [[ "$(shasum -a 256 "$MOBILENET_MODEL" | cut -d ' ' -f 1)" != "$MOBILENET_SHA" ]]; then
  curl "${CURL_FLAGS[@]}" "https://storage.googleapis.com/mediapipe-models/image_embedder/mobilenet_v3_small/float32/latest/mobilenet_v3_small.tflite" -o "$MOBILENET_MODEL"
fi

POSE_TASK="$ROOT_DIR/android/sdk/models/pose_landmarker_lite.task"
POSE_TASK_SHA="59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a"
if [[ ! -f "$POSE_TASK" ]] || [[ "$(shasum -a 256 "$POSE_TASK" | cut -d ' ' -f 1)" != "$POSE_TASK_SHA" ]]; then
  curl "${CURL_FLAGS[@]}" "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task" -o "$POSE_TASK"
fi

BLAZEFACE_MODEL="$ROOT_DIR/android/sdk/models/blaze_face_full_range.tflite"
BLAZEFACE_SHA="3698b18f063835bc609069ef052228fbe86d9c9a6dc8dcb7c7c2d69aed2b181b"
if [[ ! -f "$BLAZEFACE_MODEL" ]] || [[ "$(shasum -a 256 "$BLAZEFACE_MODEL" | cut -d ' ' -f 1)" != "$BLAZEFACE_SHA" ]]; then
  curl "${CURL_FLAGS[@]}" "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_full_range/float16/1/blaze_face_full_range.tflite" -o "$BLAZEFACE_MODEL"
fi

MOBILEFACENET_MODEL="$ROOT_DIR/android/sdk/models/mobilefacenet.tflite"
MOBILEFACENET_SHA="be4bc7cfc53f7bc336d0f28b1ab92535f618c913a422b683210750f6b5354854"
if [[ ! -f "$MOBILEFACENET_MODEL" ]] || [[ "$(shasum -a 256 "$MOBILEFACENET_MODEL" | cut -d ' ' -f 1)" != "$MOBILEFACENET_SHA" ]]; then
  curl "${CURL_FLAGS[@]}" "https://raw.githubusercontent.com/MCarlomagno/FaceRecognitionAuth/master/assets/mobilefacenet.tflite" -o "$MOBILEFACENET_MODEL"
fi

CLOTHES_SEG_MODEL="$ROOT_DIR/android/sdk/models/selfie_multiclass_256x256.tflite"
CLOTHES_SEG_SHA="c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0"
if [[ ! -f "$CLOTHES_SEG_MODEL" ]] || [[ "$(shasum -a 256 "$CLOTHES_SEG_MODEL" | cut -d ' ' -f 1)" != "$CLOTHES_SEG_SHA" ]]; then
  curl "${CURL_FLAGS[@]}" "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite" -o "$CLOTHES_SEG_MODEL"
fi

MIGAN_MODEL="$ROOT_DIR/android/sdk/models/migan_fp16.tflite"
MIGAN_SHA="ef53f8dca69e5ce29629441128322c4d9a0a527b2a043703e0ab497f2463c25f"
if [[ ! -f "$MIGAN_MODEL" ]] || [[ "$(shasum -a 256 "$MIGAN_MODEL" | cut -d ' ' -f 1)" != "$MIGAN_SHA" ]]; then
  curl "${CURL_FLAGS[@]}" "https://huggingface.co/litert-community/MI-GAN-512-Places2-LiteRT/resolve/main/migan_fp16.tflite" -o "$MIGAN_MODEL"
fi

LOCK_SHA="$(shasum -a 256 "$ROOT_DIR/package-lock.json" | cut -d ' ' -f 1)"
if [[ ! -d "$ROOT_DIR/node_modules" ]] || [[ "$(cat "$ROOT_DIR/node_modules/.lock.sha256" 2>/dev/null || true)" != "$LOCK_SHA" ]]; then
  npm ci --no-audit --no-fund
  printf '%s\n' "$LOCK_SHA" > "$ROOT_DIR/node_modules/.lock.sha256"
fi
