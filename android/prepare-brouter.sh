#!/usr/bin/env bash
set -euo pipefail

# Accept a locally downloaded copy of the official tagged source archive.
ANDROID_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SOURCE_ARCHIVE="${1:-}"
SOURCE_SHA="6895a2607ca9c477797996f152455c9c9529135cad5748dfebdc1b9d65ade1ec"
JAR_SHA="1400a9d9cf81988c5cdbb8a4b1185f0f9bdfd030d2de21ab3460cc643809b79c"
if [[ ! -f "$SOURCE_ARCHIVE" ]] || [[ "$(shasum -a 256 "$SOURCE_ARCHIVE" | cut -d ' ' -f 1)" != "$SOURCE_SHA" ]]; then
  echo "请提供官方 BRouter v1.7.10 源码 ZIP，下载地址见 android/README.md。" >&2
  exit 1
fi

work="$(mktemp -d "${TMPDIR:-/tmp}/shiguang-brouter.XXXXXX")"
trap 'rm -rf -- "$work"' EXIT
unzip -q "$SOURCE_ARCHIVE" -d "$work"
mkdir -p "$work/classes" "$ANDROID_DIR/sdk"
cd "$work/brouter-1.7.10"
javac --release 11 -d "$work/classes" \
  brouter-util/src/main/java/btools/util/*.java \
  brouter-expressions/src/main/java/btools/expressions/*.java \
  brouter-codec/src/main/java/btools/codec/*.java \
  brouter-mapaccess/src/main/java/btools/mapaccess/*.java \
  brouter-core/src/main/java/btools/router/*.java
jar --create --date=2026-07-17T14:53:35Z --file "$work/brouter-1.7.10.jar" -C "$work/classes" .
if [[ "$(shasum -a 256 "$work/brouter-1.7.10.jar" | cut -d ' ' -f 1)" != "$JAR_SHA" ]]; then
  echo "BRouter 路由库构建结果与发行版不同，请使用 Microsoft OpenJDK 17.0.20.1。" >&2
  exit 1
fi
cp "$work/brouter-1.7.10.jar" "$ANDROID_DIR/sdk/brouter-1.7.10.jar"
echo "BRouter 1.7.10 路由库已准备完成。"
