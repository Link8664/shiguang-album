#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ANDROID_DIR="$ROOT_DIR/android"
MANIFEST="$ANDROID_DIR/AndroidManifest.xml"
RES_DIR="$ANDROID_DIR/res"
SOURCE_DIR="$ANDROID_DIR/src"
WEB_DIR="$ANDROID_DIR/build/web"
OUTPUT_DIR="$ANDROID_DIR/build"
BUILD_MODE="${1:-release}"
OFFLINE_ONLY=0
WEB_BUILD_MODE="$BUILD_MODE"
APK_BASENAME="Shiguang-1.0.67-poc6"
AAPT2_OPTIONS=(--min-sdk-version 29 --target-sdk-version 36 --version-code 74 --version-name 1.0.67-poc6)
JAVAC_OPTIONS=(--release 8 -encoding UTF-8)
case "$BUILD_MODE" in
  release) D8_MODE=--release ;;
  release-offline)
    OFFLINE_ONLY=1
    WEB_BUILD_MODE="release"
    APK_BASENAME="$APK_BASENAME-offline"
    D8_MODE=--release
    ;;
  debug)
    APK_BASENAME="$APK_BASENAME-debug"
    WEB_DIR="$ANDROID_DIR/build/web-debug"
    AAPT2_OPTIONS+=(--debug-mode)
    JAVAC_OPTIONS+=(-g)
    D8_MODE=--debug
    ;;
  debug-offline)
    OFFLINE_ONLY=1
    WEB_BUILD_MODE="debug"
    APK_BASENAME="$APK_BASENAME-debug-offline"
    WEB_DIR="$ANDROID_DIR/build/web-debug"
    AAPT2_OPTIONS+=(--debug-mode)
    JAVAC_OPTIONS+=(-g)
    D8_MODE=--debug
    ;;
  *) echo "错误：构建模式只支持 release、release-offline、debug 或 debug-offline。" >&2; exit 1 ;;
esac
APK_NAME="$APK_BASENAME.apk"
if [[ -n "${SHIGUANG_AMAP_ANDROID_KEY:-}" ]]; then
  if [[ ! "$SHIGUANG_AMAP_ANDROID_KEY" =~ ^[0-9a-fA-F]{32}$ ]]; then
    echo "错误：高德 Android Key 必须为 32 位。" >&2
    exit 1
  fi
  APK_NAME="$APK_BASENAME-personal.apk"
fi
if [[ -n "${SHIGUANG_GOOGLE_MAPS_ANDROID_KEY:-}" ]]; then
  if [[ ! "$SHIGUANG_GOOGLE_MAPS_ANDROID_KEY" =~ ^[A-Za-z0-9_-]{20,128}$ ]]; then
    echo "错误：谷歌地图 API Key 格式无效。" >&2
    exit 1
  fi
  APK_NAME="$APK_BASENAME-personal.apk"
fi
OUTPUT_APK="$OUTPUT_DIR/$APK_NAME"
AMAP_ABI="${SHIGUANG_ANDROID_ABI:-all}"
case "$AMAP_ABI" in
  all)
    AMAP_LIBS='lib/*/*.so'
    LITERT_ABIS=(arm64-v8a armeabi-v7a)
    ;;
  arm64-v8a)
    AMAP_LIBS='lib/arm64-v8a/*.so'
    LITERT_ABIS=(arm64-v8a)
    ;;
  *) echo "错误：Android ABI 只支持 all 或 arm64-v8a。" >&2; exit 1 ;;
esac
AMAP_SDK="$ANDROID_DIR/sdk/amap-11.3.100.jar"
AMAP_SHA="4a3bf1c9863a8853908cb8a5c9d0bf274d894dc3affcf0e38009402c8c2387a6"
BROUTER_SDK="$ANDROID_DIR/sdk/brouter-1.7.10.jar"
BROUTER_SHA="1400a9d9cf81988c5cdbb8a4b1185f0f9bdfd030d2de21ab3460cc643809b79c"
LITERT_AAR="$ANDROID_DIR/sdk/litert-1.0.1.aar"
LITERT_SHA="467679820f836fe70418f01c9f6689f328f79fbf2cbabe197eab70b209b43e8d"
LITERT_API_AAR="$ANDROID_DIR/sdk/litert-api-1.0.1.aar"
LITERT_API_SHA="b51b05d8160a9e59e5a6140a228421bd8c594f205a7a7dfa2028bfacaf5a74aa"
LITERT_GPU_AAR="$ANDROID_DIR/sdk/litert-gpu-1.0.1.aar"
LITERT_GPU_SHA="b757c4ddec610fc576b2827241118f05c8168da0f06f0b781a075e51ae993ba3"
LITERT_GPU_API_AAR="$ANDROID_DIR/sdk/litert-gpu-api-1.0.1.aar"
LITERT_GPU_API_SHA="22ea8e2f89cf94f28632c4ec2941139c2da4e068965a8aeee357ead1e5400f55"
MOBILENET_MODEL="$ANDROID_DIR/sdk/models/mobilenet_v3_small.tflite"
MOBILENET_SHA="bbbb4c51a55a53905af1daec995ca1aae355046f8839bb8c9f5ce9271394bc40"
POSE_TASK="$ANDROID_DIR/sdk/models/pose_landmarker_lite.task"
POSE_TASK_SHA="59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a"
BLAZEFACE_MODEL="$ANDROID_DIR/sdk/models/blaze_face_full_range.tflite"
BLAZEFACE_SHA="3698b18f063835bc609069ef052228fbe86d9c9a6dc8dcb7c7c2d69aed2b181b"
MOBILEFACENET_MODEL="$ANDROID_DIR/sdk/models/mobilefacenet.tflite"
MOBILEFACENET_SHA="be4bc7cfc53f7bc336d0f28b1ab92535f618c913a422b683210750f6b5354854"
CLOTHES_SEG_MODEL="$ANDROID_DIR/sdk/models/selfie_multiclass_256x256.tflite"
CLOTHES_SEG_SHA="c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0"
MIGAN_MODEL="$ANDROID_DIR/sdk/models/migan_fp16.tflite"
MIGAN_SHA="ef53f8dca69e5ce29629441128322c4d9a0a527b2a043703e0ab497f2463c25f"
SIGNING_DIR="$ANDROID_DIR/.signing"
KEYSTORE="$SIGNING_DIR/test-release.p12"
PASSWORD_FILE="$SIGNING_DIR/test-release.password"
KEY_ALIAS="shiguang-local-test"

SDK_ROOT="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [[ -z "$SDK_ROOT" && -d "$HOME/Library/Android/sdk" ]]; then
  SDK_ROOT="$HOME/Library/Android/sdk"
fi
if [[ -z "$SDK_ROOT" ]]; then
  echo "错误：请通过 ANDROID_HOME 或 ANDROID_SDK_ROOT 指定 Android SDK。" >&2
  exit 1
fi

BUILD_TOOLS="$SDK_ROOT/build-tools/36.0.0"
ANDROID_JAR="$SDK_ROOT/platforms/android-36/android.jar"
AAPT2="$BUILD_TOOLS/aapt2"
D8="$BUILD_TOOLS/d8"
ZIPALIGN="$BUILD_TOOLS/zipalign"
APKSIGNER="$BUILD_TOOLS/apksigner"

for tool in "$AAPT2" "$D8" "$ZIPALIGN" "$APKSIGNER"; do
  if [[ ! -x "$tool" ]]; then
    echo "错误：缺少可执行的 Android 构建工具：$tool" >&2
    exit 1
  fi
done
if [[ ! -f "$ANDROID_JAR" ]]; then
  echo "错误：缺少 Android 36 平台文件：$ANDROID_JAR" >&2
  exit 1
fi
if [[ ! -f "$AMAP_SDK" ]] || [[ "$(shasum -a 256 "$AMAP_SDK" | cut -d ' ' -f 1)" != "$AMAP_SHA" ]]; then
  echo "错误：高德 Android SDK 缺失或 SHA-256 不匹配。参见 android/README.md。" >&2
  exit 1
fi
if [[ ! -f "$BROUTER_SDK" ]] || [[ "$(shasum -a 256 "$BROUTER_SDK" | cut -d ' ' -f 1)" != "$BROUTER_SHA" ]]; then
  echo "错误：BRouter 1.7.10 路由库缺失或 SHA-256 不匹配。参见 android/README.md。" >&2
  exit 1
fi
if [[ ! -f "$LITERT_AAR" ]] || [[ "$(shasum -a 256 "$LITERT_AAR" | cut -d ' ' -f 1)" != "$LITERT_SHA" ]]; then
  echo "错误：LiteRT 1.0.1 运行时缺失或 SHA-256 不匹配。请运行 scripts/setup-android-env.sh。" >&2
  exit 1
fi
if [[ ! -f "$LITERT_API_AAR" ]] || [[ "$(shasum -a 256 "$LITERT_API_AAR" | cut -d ' ' -f 1)" != "$LITERT_API_SHA" ]]; then
  echo "错误：LiteRT API 1.0.1 缺失或 SHA-256 不匹配。请运行 scripts/setup-android-env.sh。" >&2
  exit 1
fi
if [[ ! -f "$LITERT_GPU_AAR" ]] || [[ "$(shasum -a 256 "$LITERT_GPU_AAR" | cut -d ' ' -f 1)" != "$LITERT_GPU_SHA" ]]; then
  echo "错误：LiteRT GPU 1.0.1 缺失或 SHA-256 不匹配。请运行 scripts/setup-android-env.sh。" >&2
  exit 1
fi
if [[ ! -f "$LITERT_GPU_API_AAR" ]] || [[ "$(shasum -a 256 "$LITERT_GPU_API_AAR" | cut -d ' ' -f 1)" != "$LITERT_GPU_API_SHA" ]]; then
  echo "错误：LiteRT GPU API 1.0.1 缺失或 SHA-256 不匹配。请运行 scripts/setup-android-env.sh。" >&2
  exit 1
fi
if [[ ! -f "$MOBILENET_MODEL" ]] || [[ "$(shasum -a 256 "$MOBILENET_MODEL" | cut -d ' ' -f 1)" != "$MOBILENET_SHA" ]]; then
  echo "错误：MobileNetV3 Small 模型缺失或 SHA-256 不匹配。请运行 scripts/setup-android-env.sh。" >&2
  exit 1
fi
if [[ ! -f "$POSE_TASK" ]] || [[ "$(shasum -a 256 "$POSE_TASK" | cut -d ' ' -f 1)" != "$POSE_TASK_SHA" ]]; then
  echo "错误：Pose Landmarker Lite 模型缺失或 SHA-256 不匹配。请运行 scripts/setup-android-env.sh。" >&2
  exit 1
fi
if [[ ! -f "$BLAZEFACE_MODEL" ]] || [[ "$(shasum -a 256 "$BLAZEFACE_MODEL" | cut -d ' ' -f 1)" != "$BLAZEFACE_SHA" ]]; then
  echo "错误：BlazeFace Full-Range 模型缺失或 SHA-256 不匹配。请运行 scripts/setup-android-env.sh。" >&2
  exit 1
fi
if [[ ! -f "$MOBILEFACENET_MODEL" ]] || [[ "$(shasum -a 256 "$MOBILEFACENET_MODEL" | cut -d ' ' -f 1)" != "$MOBILEFACENET_SHA" ]]; then
  echo "错误：MobileFaceNet 人脸模型缺失或 SHA-256 不匹配。请运行 scripts/setup-android-env.sh。" >&2
  exit 1
fi
if [[ ! -f "$CLOTHES_SEG_MODEL" ]] || [[ "$(shasum -a 256 "$CLOTHES_SEG_MODEL" | cut -d ' ' -f 1)" != "$CLOTHES_SEG_SHA" ]]; then
  echo "错误：Selfie Multiclass 服饰分割模型缺失或 SHA-256 不匹配。请运行 scripts/setup-android-env.sh。" >&2
  exit 1
fi
if [[ ! -f "$MIGAN_MODEL" ]] || [[ "$(shasum -a 256 "$MIGAN_MODEL" | cut -d ' ' -f 1)" != "$MIGAN_SHA" ]]; then
  echo "错误：MI-GAN 离线图像修复模型缺失或 SHA-256 不匹配。请运行 scripts/setup-android-env.sh。" >&2
  exit 1
fi
for command_name in npm javac keytool zip unzip; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    echo "错误：缺少命令：$command_name" >&2
    exit 1
  fi
done
if [[ "$(javac -version 2>&1)" != javac\ 17.* ]]; then
  echo "错误：构建需要 JDK 17，当前为：$(javac -version 2>&1)" >&2
  exit 1
fi

cd "$ROOT_DIR"
npm run build:android-web -- "$WEB_BUILD_MODE"

if [[ ! -f "$MANIFEST" ]]; then
  echo "错误：缺少 AndroidManifest.xml：$MANIFEST" >&2
  exit 1
fi
required_web_files=(index.html world-countries.geojson poster-water.geojson demo-photos/fuji-lake.webp trail-baby.gif
  assets/festival-serif.otf assets/festival-serif-hant.otf assets/festival-serif.LICENSE.txt)
for required_web_file in "${required_web_files[@]}"; do
  if [[ ! -f "$WEB_DIR/$required_web_file" ]]; then
    echo "错误：Web 构建缺少 $required_web_file" >&2
    exit 1
  fi
done
if ! find "$WEB_DIR/assets" -type f -print -quit 2>/dev/null | grep -q .; then
  echo "错误：Web 构建未生成 assets 目录中的资源文件。" >&2
  exit 1
fi
while IFS= read -r -d '' web_entry; do
  case "$(basename "$web_entry")" in
    index.html|world-countries.geojson|poster-water.geojson|trail-baby.gif|assets|demo-photos) ;;
    *)
      echo "错误：Web 构建包含不应打包的顶层内容：$web_entry" >&2
      exit 1
      ;;
  esac
done < <(find "$WEB_DIR" -mindepth 1 -maxdepth 1 -print0)

TEMP_BASE="${TMPDIR:-/tmp}"
BUILD_TMP="$(mktemp -d "$TEMP_BASE/shiguang-apk.XXXXXX")"
cleanup() {
  rm -rf -- "$BUILD_TMP"
}
trap cleanup EXIT

ACTIVE_MANIFEST="$MANIFEST"
if [[ "$OFFLINE_ONLY" == "1" ]]; then
  ACTIVE_MANIFEST="$BUILD_TMP/AndroidManifest.offline.xml"
  sed \
    -e '/android\.permission\.INTERNET/d' \
    -e '/android\.permission\.ACCESS_NETWORK_STATE/d' \
    -e 's|<application |<application |' \
    -e 's|<uses-library android:name="richtap-api" android:required="false"/>|<uses-library android:name="richtap-api" android:required="false"/><meta-data android:name="cn.shiguang.album.OFFLINE_ONLY" android:value="true"/>|' \
    "$MANIFEST" > "$ACTIVE_MANIFEST"
fi

COMPILED_RES="$BUILD_TMP/compiled-res.zip"
UNALIGNED_APK="$BUILD_TMP/unaligned.apk"
UNSIGNED_APK="$BUILD_TMP/unsigned.apk"
SIGNED_APK="$BUILD_TMP/$APK_NAME"
CLASSES_DIR="$BUILD_TMP/classes"
DEX_DIR="$BUILD_TMP/dex"
AMAP_FILES="$BUILD_TMP/amap"
LITERT_DIR="$BUILD_TMP/litert"
MODELS_TMP="$BUILD_TMP/models"
mkdir -p "$CLASSES_DIR" "$DEX_DIR" "$AMAP_FILES" "$LITERT_DIR" "$MODELS_TMP/assets/models"

unzip -q -p "$LITERT_AAR" classes.jar > "$LITERT_DIR/litert-classes.jar"
unzip -q -p "$LITERT_API_AAR" classes.jar > "$LITERT_DIR/litert-api-classes.jar"
unzip -q -p "$LITERT_GPU_AAR" classes.jar > "$LITERT_DIR/litert-gpu-classes.jar"
unzip -q -p "$LITERT_GPU_API_AAR" classes.jar > "$LITERT_DIR/litert-gpu-api-classes.jar"

"$AAPT2" compile --dir "$RES_DIR" -o "$COMPILED_RES"
"$AAPT2" link \
  -o "$UNALIGNED_APK" \
  --manifest "$ACTIVE_MANIFEST" \
  -I "$ANDROID_JAR" \
  -A "$WEB_DIR" \
  "${AAPT2_OPTIONS[@]}" \
  "$COMPILED_RES"

java_sources=()
while IFS= read -r -d '' source_file; do
  java_sources+=("$source_file")
done < <(find "$SOURCE_DIR" -type f -name '*.java' -print0)
if [[ ${#java_sources[@]} -eq 0 ]]; then
  echo "错误：android/src 下没有 Java 源码。" >&2
  exit 1
fi
javac "${JAVAC_OPTIONS[@]}" -cp "$ANDROID_JAR:$AMAP_SDK:$BROUTER_SDK:$LITERT_DIR/litert-api-classes.jar:$LITERT_DIR/litert-classes.jar:$LITERT_DIR/litert-gpu-api-classes.jar:$LITERT_DIR/litert-gpu-classes.jar" -d "$CLASSES_DIR" "${java_sources[@]}"

class_files=()
while IFS= read -r -d '' class_file; do
  class_files+=("$class_file")
done < <(find "$CLASSES_DIR" -type f -name '*.class' -print0)
"$D8" "$D8_MODE" --min-api 29 --lib "$ANDROID_JAR" --output "$DEX_DIR" \
  "$AMAP_SDK" "$BROUTER_SDK" "$LITERT_DIR/litert-api-classes.jar" "$LITERT_DIR/litert-classes.jar" \
  "$LITERT_DIR/litert-gpu-api-classes.jar" "$LITERT_DIR/litert-gpu-classes.jar" "${class_files[@]}"
(
  cd "$DEX_DIR"
  zip -9 -q "$UNALIGNED_APK" classes*.dex
)
(
  cd "$AMAP_FILES"
  unzip -q "$AMAP_SDK" 'assets/*' "$AMAP_LIBS"
  for abi in "${LITERT_ABIS[@]}"; do
    mkdir -p "lib/$abi"
    unzip -q -p "$LITERT_AAR" "jni/$abi/libtensorflowlite_jni.so" > "lib/$abi/libtensorflowlite_jni.so"
    unzip -q -p "$LITERT_GPU_AAR" "jni/$abi/libtensorflowlite_gpu_jni.so" > "lib/$abi/libtensorflowlite_gpu_jni.so"
  done
  cp -R "$ANDROID_DIR/assets/brouter" assets/brouter
  cp -R "$ANDROID_DIR/assets/app-icons" assets/app-icons
  cp "$ANDROID_DIR/assets/google-map.html" assets/google-map.html
  mkdir -p assets/models
  cp "$MOBILENET_MODEL" assets/models/mobilenet_v3_small.tflite
  unzip -q -o "$POSE_TASK" pose_detector.tflite pose_landmarks_detector.tflite -d assets/models
  cp "$BLAZEFACE_MODEL" assets/models/blaze_face_full_range.tflite
  cp "$MOBILEFACENET_MODEL" assets/models/mobilefacenet.tflite
  cp "$CLOTHES_SEG_MODEL" assets/models/selfie_multiclass_256x256.tflite
  cp "$MIGAN_MODEL" assets/models/migan_fp16.tflite
  POSE_DET_SHA="$(shasum -a 256 assets/models/pose_detector.tflite | cut -d ' ' -f 1)"
  POSE_LM_SHA="$(shasum -a 256 assets/models/pose_landmarks_detector.tflite | cut -d ' ' -f 1)"
  cat > assets/models/manifest.json <<EOF
{
  "runtime": "com.google.ai.edge.litert:1.0.1",
  "runtimeLicense": "Apache-2.0",
  "embedder": {
    "asset": "models/mobilenet_v3_small.tflite",
    "version": "mediapipe-mobilenet_v3_small-float32",
    "sha256": "$MOBILENET_SHA",
    "source": "https://storage.googleapis.com/mediapipe-models/image_embedder/mobilenet_v3_small/float32/latest/mobilenet_v3_small.tflite",
    "license": "Apache-2.0",
    "inputSize": 224,
    "normMean": 0.0,
    "normStd": 255.0
  },
  "pose": {
    "taskVersion": "mediapipe-pose_landmarker_lite-float16",
    "taskSha256": "$POSE_TASK_SHA",
    "source": "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task",
    "license": "Apache-2.0",
    "detectorAsset": "models/pose_detector.tflite",
    "detectorSha256": "$POSE_DET_SHA",
    "landmarkerAsset": "models/pose_landmarks_detector.tflite",
    "landmarkerSha256": "$POSE_LM_SHA"
  },
  "face": {
    "detectorAsset": "models/blaze_face_full_range.tflite",
    "detectorVersion": "mediapipe-blaze_face_full_range-float16",
    "detectorSha256": "$BLAZEFACE_SHA",
    "detectorLicense": "Apache-2.0",
    "embedderAsset": "models/mobilefacenet.tflite",
    "embedderVersion": "mobilefacenet-112x112-192d",
    "embedderSha256": "$MOBILEFACENET_SHA",
    "embedderLicense": "BSD-3-Clause"
  },
  "segmenter": {
    "asset": "models/selfie_multiclass_256x256.tflite",
    "version": "mediapipe-selfie_multiclass_256x256-float32",
    "sha256": "$CLOTHES_SEG_SHA",
    "license": "Apache-2.0",
    "inputSize": 256,
    "classes": ["background", "hair", "body-skin", "face-skin", "clothes", "others"]
  },
  "inpainter": {
    "asset": "models/migan_fp16.tflite",
    "version": "migan-512-places2-fp16",
    "sha256": "$MIGAN_SHA",
    "license": "MIT",
    "inputSize": 512
  }
}
EOF
  if [[ "$OFFLINE_ONLY" != "1" ]]; then
    if [[ -n "${SHIGUANG_AMAP_ANDROID_KEY:-}" ]]; then
      (umask 077; printf '%s' "$SHIGUANG_AMAP_ANDROID_KEY" > assets/android-map-key.txt)
    fi
    if [[ -n "${SHIGUANG_GOOGLE_MAPS_ANDROID_KEY:-}" ]]; then
      (umask 077; printf '%s' "$SHIGUANG_GOOGLE_MAPS_ANDROID_KEY" > assets/google-map-key.txt)
    fi
  fi
  zip -9 -q -r "$UNALIGNED_APK" assets lib
)

"$ZIPALIGN" -f -p 4 "$UNALIGNED_APK" "$UNSIGNED_APK"
"$ZIPALIGN" -c -p 4 "$UNSIGNED_APK"

umask 077
mkdir -p "$SIGNING_DIR"
if [[ -e "$KEYSTORE" || -e "$PASSWORD_FILE" ]]; then
  if [[ ! -f "$KEYSTORE" || ! -f "$PASSWORD_FILE" ]]; then
    echo "错误：本地测试签名材料不完整，请人工检查 $SIGNING_DIR。" >&2
    exit 1
  fi
else
  od -An -N32 -tx1 /dev/urandom | tr -d ' \n' > "$PASSWORD_FILE"
  keytool -genkeypair -noprompt \
    -alias "$KEY_ALIAS" \
    -keyalg RSA \
    -keysize 3072 \
    -validity 10000 \
    -dname "CN=Shiguang Local Test, OU=Local Development, O=Shiguang, C=CN" \
    -storetype PKCS12 \
    -keystore "$KEYSTORE" \
    -storepass:file "$PASSWORD_FILE" \
    -keypass:file "$PASSWORD_FILE" >/dev/null
fi

if ! keytool -list -alias "$KEY_ALIAS" -keystore "$KEYSTORE" \
  -storepass:file "$PASSWORD_FILE" >/dev/null 2>&1; then
  echo "错误：本地测试签名材料损坏或不匹配，请人工检查 $SIGNING_DIR。" >&2
  exit 1
fi

"$APKSIGNER" sign \
  --ks "$KEYSTORE" \
  --ks-key-alias "$KEY_ALIAS" \
  --ks-pass "file:$PASSWORD_FILE" \
  --out "$SIGNED_APK" \
  "$UNSIGNED_APK"
"$APKSIGNER" verify --verbose "$SIGNED_APK" >/dev/null

BADGING="$BUILD_TMP/badging.txt"
"$AAPT2" dump badging "$SIGNED_APK" > "$BADGING"
if ! grep -Fq "package: name='cn.shiguang.album'" "$BADGING"; then
  echo "错误：APK 包名不是 cn.shiguang.album。" >&2
  exit 1
fi
if [[ "$OFFLINE_ONLY" == "1" ]]; then
  if grep -Fq "android.permission.INTERNET" "$BADGING"; then
    echo "错误：离线调试包仍包含 INTERNET 权限。" >&2
    exit 1
  fi
fi
APK_ENTRIES="$BUILD_TMP/apk-entries.txt"
unzip -Z1 "$SIGNED_APK" > "$APK_ENTRIES"
required_entries=(classes.dex lib/arm64-v8a/libAMapSDK_MAP_v11_3_100.so
  lib/arm64-v8a/libtensorflowlite_jni.so
  lib/arm64-v8a/libtensorflowlite_gpu_jni.so
  assets/google-map.html
  assets/models/manifest.json
  assets/models/mobilenet_v3_small.tflite
  assets/models/pose_detector.tflite
  assets/models/pose_landmarks_detector.tflite
  assets/models/blaze_face_full_range.tflite
  assets/models/mobilefacenet.tflite
  assets/models/selfie_multiclass_256x256.tflite
  assets/models/migan_fp16.tflite
  assets/app-icons/classic.webp assets/app-icons/book-sun.webp
  assets/app-icons/book-plaque.webp assets/app-icons/book-map.webp
  assets/brouter/LICENSE assets/brouter/profiles2/lookups.dat
  assets/brouter/profiles2/car-vario.brf assets/brouter/profiles2/hiking-mountain.brf)
for required_web_file in "${required_web_files[@]}"; do
  required_entries+=("assets/$required_web_file")
done
for required_entry in "${required_entries[@]}"; do
  if ! grep -Fxq "$required_entry" "$APK_ENTRIES"; then
    echo "错误：APK 缺少必要文件：$required_entry" >&2
    exit 1
  fi
done
if ! grep -Eq '^assets/assets/.+' "$APK_ENTRIES"; then
  echo "错误：APK 缺少前端 assets 文件。" >&2
  exit 1
fi
RESOURCE_DUMP="$BUILD_TMP/resources.txt"
"$AAPT2" dump resources "$SIGNED_APK" > "$RESOURCE_DUMP"
for drawable in ic_album ic_album_foreground ic_album_monochrome ic_album_book_bg ic_album_book_sun_fg ic_album_book_plaque_fg ic_album_book_map_fg trail_baby; do
  if ! grep -Fq "drawable/$drawable" "$RESOURCE_DUMP"; then
    echo "错误：APK 缺少 drawable/$drawable 图标资源。" >&2
    exit 1
  fi
done
for mipmap in ic_album_adaptive ic_album_book_sun_adaptive ic_album_book_plaque_adaptive ic_album_book_map_adaptive; do
  if ! grep -Fq "mipmap/$mipmap" "$RESOURCE_DUMP"; then
    echo "错误：APK 缺少 mipmap/$mipmap 自适应启动图标。" >&2
    exit 1
  fi
done

mkdir -p "$OUTPUT_DIR"
if [[ "$APK_NAME" != *-personal.apk ]] && (rg -Fxq 'assets/android-map-key.txt' "$APK_ENTRIES" || rg -Fxq 'assets/google-map-key.txt' "$APK_ENTRIES"); then
  echo "错误：公开安装包不可包含个人地图 Key。" >&2
  exit 1
fi
mv -f "$SIGNED_APK" "$OUTPUT_APK"
echo "APK 构建完成：$OUTPUT_APK"
