#!/bin/sh
set -eu

cd "$SRCROOT/.."
if [ -x /opt/homebrew/opt/node@24/bin/node ]; then
  SHIGUANG_NODE=/opt/homebrew/opt/node@24/bin/node
else
  SHIGUANG_NODE=$(command -v node || true)
fi
if [ -z "$SHIGUANG_NODE" ] || [ ! -d node_modules/vite ]; then
  echo 'error: Install Node.js 24 and run npm ci in the project root first.' >&2
  exit 1
fi

"$SHIGUANG_NODE" ios/build-web.mjs "$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH/MobileWeb"
SG_RESOURCES="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH"
/bin/bash "$SRCROOT/BRouter/build.sh" "$SG_RESOURCES"
