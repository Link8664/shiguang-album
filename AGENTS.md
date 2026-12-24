# Shiguang Repository Guidelines for Coding Agents

## Overview
- **拾光（Shiguang）** is a cross-platform photo map album (`cn.shiguang.album`) with shared mobile WebView UI in `android/web/`, Android native shell in `android/src/` (built without Gradle via `android/build.sh`), iOS native shell in `ios/`, and standalone Web app + unit tests in `src/`.

## Environment, Build, and Tests
- **Bootstrap build environment**: `bash scripts/setup-android-env.sh` (installs Microsoft OpenJDK `17.0.20.1`, Android SDK `build-tools;36.0.0` & `platforms;android-36`, verified AMap SDK JAR, BRouter `1.7.10` JAR, and `npm ci`).
- **Unit tests**: `npm test` (runs `src/lib/*.test.ts` with Node `--experimental-strip-types --test`).
- **Web builds**:
  - Android mobile WebView bundle: `npm run build:android-web`
  - iOS shared WebView bundle: `npm run build:ios-web`
  - Standalone Web app: `npm run build:web`
- **Android APK builds**:
  - Debug APK: `npm run apk:debug`
  - Release APK: `npm run apk` (requires JDK 17 and `ANDROID_HOME` with API 36 + build-tools 36.0.0; verifies APK signature, required assets, and absence of personal map keys in public builds).

## Map Architecture & Security Invariants
- Android supports three map providers selectable in Settings (`地图底图`): **`offline`**, **`amap`**, and **`google`** (`MainActivity.java`, `android/web/library.ts`, `android/web/main.tsx`).
- **AMap** uses native `NativeMap.java` + `PosterMapCapture.java`.
- **Google Maps** uses an isolated WebView (`GoogleNativeMap.java`, `GooglePosterMapCapture.java`, `GoogleMapProjection.java`, `android/assets/google-map.html`) with shared native `MapPhotoLayer.java` overlays and runtime-configurable Google Maps JavaScript API Key (`google-map-settings`).
- **Security**:
  - Never relax the main album WebView's `https://appassets.androidplatform.net` sandbox or expose `/phone/...` routes to third-party origins.
  - Never commit API keys (`android-map-key.txt`, `google-map-key.txt`, `ios-map-key.txt`), `android/.signing/`, or tokens into Git.

## Android Release Workflow (Preferred — Automatic After Verification)
Releases are automated via GitHub Actions (`.github/workflows/android-release.yml`), which uses repository Secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_CERT_SHA1`) and built-in `GITHUB_TOKEN`. **User preference**: once a batch of changes is implemented and verified, automatically bump the version, commit, push to `main`, and push the matching tag to trigger the release without pausing to ask for confirmation:
1. Update the version consistently in:
   - `android/AndroidManifest.xml` (`versionCode` + `versionName`)
   - `android/build.sh` (`APK_BASENAME` + `AAPT2_OPTIONS`)
   - `android/README.md`
2. Run `npm test` (and `npm run build:android-web` / `npm run apk` when verifying locally).
3. Commit and push to `main`.
4. Push a matching tag `v<versionName>` (e.g. `git tag v1.0.44 && git push origin v1.0.44`), or trigger `.github/workflows/android-release.yml` via `workflow_dispatch`.
5. GitHub Actions automatically runs tests, builds and signs `Shiguang-<version>-signed.apk` with the original release certificate (`SHA-1: 8B:8F:37:00:B6:36:79:F2:75:CB:70:92:97:26:80:DD:11:A4:30:B6`), packages `web-bundle.zip` + `ota-manifest.json`, exports `Shiguang-<version>-source.zip`, and publishes the GitHub Release.
6. **Fast Web OTA Hot-Update (`ota-*` tag)**: If a batch of changes ONLY modifies Web UI/logic (`android/web/`, `src/`) with NO native Java/Manifest changes, you can publish a ~30s pure-Web hot update by pushing an `ota-<version>` tag (e.g. `git tag ota-1.0.65.1 && git push origin ota-1.0.65.1`) to trigger `.github/workflows/web-ota-release.yml` (users update in-app via Settings -> 应用更新与热更新 without reinstalling the APK).
   - **Cross-version compatibility (`android/ota-compat.json`)**: Keep `minNativeVersionCode` unchanged for pure-Web iterations so older APKs (`>= 66`) can hot-update across versions. Only raise `minNativeVersionCode` / `minNativeApiLevel` when new Web code strictly requires newly added Android native bridge APIs.
7. Release notifications are delivered via GitHub's native Release watch email (optional SMTP email step in `scripts/send-release-email.py` is skipped automatically when SMTP Secrets are unset). Do not manually send release emails unless explicitly requested.

## Communication & Progress Reporting (User Preference)
- **Do NOT silently code for long stretches.** Every few steps (e.g. after diagnosing a root cause, finishing a design/code milestone, or starting/finishing verification), proactively output a concise Chinese summary of **your current思路 (reasoning/plan)**, **what was just completed**, and **what comes next**.
- Keep updates brief and structured so the user can steer early if needed.

