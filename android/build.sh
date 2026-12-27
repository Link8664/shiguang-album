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
APK_BASENAME="Shiguang-1.0.68"
AAPT2_OPTIONS=(--min-sdk-version 29 --target-sdk-version 36 --version-code 69 --version-name 1.0.68)
JAVAC_OPTIONS=(--release 8 -encoding UTF-8)
case "$BUILD_MODE" in
  release) D8_MODE=--release ;;
  debug)
    APK_BASENAME="$APK_BASENAME-debug"
    WEB_DIR="$ANDROID_DIR/build/web-debug"
    AAPT2_OPTIONS+=(--debug-mode)
    JAVAC_OPTIONS+=(-g)
    D8_MODE=--debug
    ;;
  *) echo "错误：构建模式只支持 release 或 debug。" >&2; exit 1 ;;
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
  all) AMAP_LIBS='lib/*/*.so' ;;
  arm64-v8a) AMAP_LIBS='lib/arm64-v8a/*.so' ;;
  *) echo "错误：Android ABI 只支持 all 或 arm64-v8a。" >&2; exit 1 ;;
esac
AMAP_SDK="$ANDROID_DIR/sdk/amap-11.3.100.jar"
AMAP_SHA="4a3bf1c9863a8853908cb8a5c9d0bf274d894dc3affcf0e38009402c8c2387a6"
BROUTER_SDK="$ANDROID_DIR/sdk/brouter-1.7.10.jar"
BROUTER_SHA="1400a9d9cf81988c5cdbb8a4b1185f0f9bdfd030d2de21ab3460cc643809b79c"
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
npm run build:android-web -- "$BUILD_MODE"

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

COMPILED_RES="$BUILD_TMP/compiled-res.zip"
UNALIGNED_APK="$BUILD_TMP/unaligned.apk"
UNSIGNED_APK="$BUILD_TMP/unsigned.apk"
SIGNED_APK="$BUILD_TMP/$APK_NAME"
CLASSES_DIR="$BUILD_TMP/classes"
DEX_DIR="$BUILD_TMP/dex"
AMAP_FILES="$BUILD_TMP/amap"
mkdir -p "$CLASSES_DIR" "$DEX_DIR" "$AMAP_FILES"

"$AAPT2" compile --dir "$RES_DIR" -o "$COMPILED_RES"
"$AAPT2" link \
  -o "$UNALIGNED_APK" \
  --manifest "$MANIFEST" \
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
javac "${JAVAC_OPTIONS[@]}" -cp "$ANDROID_JAR:$AMAP_SDK:$BROUTER_SDK" -d "$CLASSES_DIR" "${java_sources[@]}"

class_files=()
while IFS= read -r -d '' class_file; do
  class_files+=("$class_file")
done < <(find "$CLASSES_DIR" -type f -name '*.class' -print0)
"$D8" "$D8_MODE" --min-api 29 --lib "$ANDROID_JAR" --output "$DEX_DIR" "$AMAP_SDK" "$BROUTER_SDK" "${class_files[@]}"
(
  cd "$DEX_DIR"
  zip -9 -q "$UNALIGNED_APK" classes*.dex
)
(
  cd "$AMAP_FILES"
  unzip -q "$AMAP_SDK" 'assets/*' "$AMAP_LIBS"
  cp -R "$ANDROID_DIR/assets/brouter" assets/brouter
  cp -R "$ANDROID_DIR/assets/app-icons" assets/app-icons
  cp "$ANDROID_DIR/assets/google-map.html" assets/google-map.html
  if [[ -n "${SHIGUANG_AMAP_ANDROID_KEY:-}" ]]; then
    (umask 077; printf '%s' "$SHIGUANG_AMAP_ANDROID_KEY" > assets/android-map-key.txt)
  fi
  if [[ -n "${SHIGUANG_GOOGLE_MAPS_ANDROID_KEY:-}" ]]; then
    (umask 077; printf '%s' "$SHIGUANG_GOOGLE_MAPS_ANDROID_KEY" > assets/google-map-key.txt)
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
APK_ENTRIES="$BUILD_TMP/apk-entries.txt"
unzip -Z1 "$SIGNED_APK" > "$APK_ENTRIES"
required_entries=(classes.dex lib/arm64-v8a/libAMapSDK_MAP_v11_3_100.so
  assets/google-map.html
  assets/app-icons/classic.webp assets/app-icons/glass.webp
  assets/app-icons/book-sun.webp assets/app-icons/book-plaque.webp assets/app-icons/book-map.webp
  assets/app-icons/vintage.webp assets/app-icons/polaroid.webp assets/app-icons/gameboy.webp
  assets/app-icons/nixie.webp assets/app-icons/delorean.webp assets/app-icons/portal.webp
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
for drawable in ic_album ic_album_foreground ic_album_monochrome ic_album_book_bg ic_album_book_sun_fg ic_album_book_plaque_fg ic_album_book_map_fg ic_album_glass_fg ic_album_vintage_fg ic_album_polaroid_fg ic_album_gameboy_fg ic_album_nixie_fg ic_album_delorean_fg ic_album_portal_fg trail_baby; do
  if ! grep -Fq "drawable/$drawable" "$RESOURCE_DUMP"; then
    echo "错误：APK 缺少 drawable/$drawable 图标资源。" >&2
    exit 1
  fi
done
for mipmap in ic_album_adaptive ic_album_glass_adaptive ic_album_book_sun_adaptive ic_album_book_plaque_adaptive ic_album_book_map_adaptive ic_album_vintage_adaptive ic_album_polaroid_adaptive ic_album_gameboy_adaptive ic_album_nixie_adaptive ic_album_delorean_adaptive ic_album_portal_adaptive; do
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
