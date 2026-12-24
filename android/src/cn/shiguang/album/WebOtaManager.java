package cn.shiguang.album;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Build;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Safe, local-sandbox-preserving WebView OTA hot-update manager.
 *
 * Security & reliability invariants:
 * - Only serves whitelisted static files (index.html and assets/*.js|css) from private app storage.
 * - Enforces SHA-256 verification before extracting any downloaded bundle.
 * - Rejects zip-slip traversal, unknown extensions, oversized entries (>8 MB) or bundles (>16 MB).
 * - Enforces minNativeVersionCode gating so incompatible JS never loads on an older APK shell.
 * - Auto-rolls back to built-in APK assets if a newly activated bundle fails to send its
 *   startup heartbeat (ota-ready) across 2 boot attempts or within the watchdog timeout.
 * - Automatically clears stale OTA bundles when a newer APK versionCode is installed.
 */
final class WebOtaManager {
    static final String DEFAULT_MANIFEST_URL =
            "https://github.com/Link8664/shiguang-album/releases/latest/download/ota-manifest.json";
    private static final String PREFS = "shiguang-web-ota";
    private static final String KEY_ACTIVE_VERSION = "active-version";
    private static final String KEY_ACTIVE_BUILD = "active-build";
    private static final String KEY_ACTIVE_DIR = "active-dir";
    private static final String KEY_ACTIVE_APK_CODE = "active-apk-code";
    private static final String KEY_CONFIRMED = "confirmed";
    private static final String KEY_BOOT_ATTEMPTS = "boot-attempts";
    private static final String KEY_BLOCKED_VERSION = "blocked-version";
    private static final String KEY_MIRROR_PREFIX = "mirror-prefix";
    private static final String KEY_LAST_CHECK = "last-check";

    private static final int MAX_ZIP_BYTES = 16 * 1024 * 1024;
    private static final int MAX_ENTRY_BYTES = 8 * 1024 * 1024;
    private static final int MAX_ENTRIES = 64;
    private static final Pattern SAFE_ASSET = Pattern.compile("^assets/[A-Za-z0-9_.-]+\\.(js|css)$");

    interface Listener {
        void onOtaEvent(JSONObject payload);
    }

    private static final ExecutorService WORKER = Executors.newSingleThreadExecutor();

    private final Context context;
    private final SharedPreferences prefs;
    private final File rootDir;
    private final String nativeVersionName;
    private final int nativeVersionCode;
    private final Listener listener;

    private volatile File activeDir;
    private volatile String activeVersion;
    private volatile int activeBuild;
    private volatile boolean activeConfirmed;
    private volatile boolean working;

    // Latest fetched remote manifest snapshot (in-memory for current session)
    private volatile JSONObject latestManifest;
    private volatile String lastStatus = "idle";
    private volatile String lastMessage = "";

    WebOtaManager(Context context, Listener listener) {
        this.context = context.getApplicationContext();
        this.prefs = this.context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        this.rootDir = new File(this.context.getFilesDir(), "web-ota");
        this.listener = listener;

        String vName = "1.0.0";
        int vCode = 1;
        try {
            PackageInfo info = this.context.getPackageManager()
                    .getPackageInfo(this.context.getPackageName(), 0);
            if (info.versionName != null) vName = info.versionName;
            vCode = Build.VERSION.SDK_INT >= 28 ? (int) info.getLongVersionCode() : info.versionCode;
        } catch (PackageManager.NameNotFoundException ignored) { }
        this.nativeVersionName = vName;
        this.nativeVersionCode = vCode;

        restoreActiveBundle();
    }

    private synchronized void restoreActiveBundle() {
        String ver = prefs.getString(KEY_ACTIVE_VERSION, "");
        String dirName = prefs.getString(KEY_ACTIVE_DIR, "");
        int build = prefs.getInt(KEY_ACTIVE_BUILD, 0);
        int apkCode = prefs.getInt(KEY_ACTIVE_APK_CODE, 0);
        boolean confirmed = prefs.getBoolean(KEY_CONFIRMED, false);
        int attempts = prefs.getInt(KEY_BOOT_ATTEMPTS, 0);

        if (ver == null || ver.isEmpty() || dirName == null || dirName.isEmpty()) {
            clearActiveState(false);
            return;
        }

        // If user upgraded the APK itself to a version >= the OTA bundle, prefer the freshly
        // installed APK's built-in bundle and retire the stale OTA directory to avoid version inversion.
        if (nativeVersionCode > apkCode
                && (compareSemver(nativeVersionName, ver) >= 0 || nativeVersionCode >= build)) {
            clearActiveState(true);
            return;
        }

        File candidate = new File(rootDir, dirName);
        if (!isValidBundleDir(candidate)) {
            clearActiveState(true);
            return;
        }

        // Auto-rollback guard: if an unconfirmed OTA bundle failed to confirm after 2 attempts, block & revert.
        if (!confirmed && attempts >= 2) {
            prefs.edit().putString(KEY_BLOCKED_VERSION, ver).apply();
            clearActiveState(true);
            lastStatus = "rolled_back";
            lastMessage = "热更新 " + ver + " 启动异常，已自动回退到内置版本";
            return;
        }

        activeDir = candidate;
        activeVersion = ver;
        activeBuild = build;
        activeConfirmed = confirmed;
    }

    /** Called right before WebView loads LOCAL + "/" to track boot attempts for unconfirmed OTA bundles. */
    synchronized boolean beginBoot() {
        if (activeDir == null || activeVersion == null) return false;
        if (!activeConfirmed) {
            int next = prefs.getInt(KEY_BOOT_ATTEMPTS, 0) + 1;
            prefs.edit().putInt(KEY_BOOT_ATTEMPTS, next).apply();
            return true; // Caller should arm startup watchdog
        }
        return false;
    }

    /** Called by web frontend once React mounts cleanly. Confirms current OTA bundle as healthy. */
    synchronized void confirmBootReady() {
        if (activeDir != null && !activeConfirmed) {
            activeConfirmed = true;
            prefs.edit()
                    .putBoolean(KEY_CONFIRMED, true)
                    .putInt(KEY_BOOT_ATTEMPTS, 0)
                    .apply();
        }
    }

    /** Triggered by the startup watchdog if an unconfirmed OTA bundle fails to boot in time. */
    synchronized boolean rollbackUnconfirmedOnTimeout() {
        if (activeDir == null || activeConfirmed) return false;
        String failed = activeVersion;
        if (failed != null && !failed.isEmpty()) {
            prefs.edit().putString(KEY_BLOCKED_VERSION, failed).apply();
        }
        clearActiveState(true);
        lastStatus = "rolled_back";
        lastMessage = "热更新 " + (failed == null ? "" : failed) + " 响应超时，已自动回退到内置版本";
        emitStatus();
        return true;
    }

    /** Manual user rollback to APK built-in assets. */
    synchronized void rollbackToBuiltIn() {
        clearActiveState(true);
        lastStatus = "rolled_back";
        lastMessage = "已恢复使用内置版本";
        emitStatus();
    }

    /**
     * Reads a whitelisted static web asset from the active OTA bundle, or returns null
     * so MainActivity transparently falls back to APK built-in assets.
     */
    byte[] readActiveAsset(String path) {
        File dir = activeDir;
        if (dir == null || path == null) return null;
        if (!"index.html".equals(path) && !SAFE_ASSET.matcher(path).matches()) return null;
        File file = new File(dir, path);
        if (!file.isFile()) return null;
        try {
            String rootCanon = dir.getCanonicalPath();
            String fileCanon = file.getCanonicalPath();
            if (!fileCanon.startsWith(rootCanon + File.separator)) return null;
            return readAllBytes(file, MAX_ENTRY_BYTES);
        } catch (IOException ignored) {
            return null;
        }
    }

    synchronized String mirrorPrefix() {
        String raw = prefs.getString(KEY_MIRROR_PREFIX, "");
        return raw == null ? "" : raw.trim();
    }

    synchronized boolean setMirrorPrefix(String raw) {
        String trimmed = raw == null ? "" : raw.trim();
        if (!trimmed.isEmpty()) {
            if (!trimmed.startsWith("https://") || trimmed.length() > 240
                    || trimmed.contains("\n") || trimmed.contains("\r") || trimmed.contains(" ")) {
                return false;
            }
            if (!trimmed.endsWith("/")) trimmed = trimmed + "/";
        }
        prefs.edit().putString(KEY_MIRROR_PREFIX, trimmed).apply();
        emitStatus();
        return true;
    }

    private String resolveUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isEmpty()) return "";
        String mirror = mirrorPrefix();
        if (mirror.isEmpty()) return rawUrl;
        if (rawUrl.startsWith("https://github.com/") || rawUrl.startsWith("https://objects.githubusercontent.com/")) {
            return mirror + rawUrl;
        }
        return rawUrl;
    }

    synchronized JSONObject statusJson() {
        JSONObject out = new JSONObject();
        try {
            out.put("nativeVersionName", nativeVersionName);
            out.put("nativeVersionCode", nativeVersionCode);
            out.put("activeVersion", activeVersion == null ? nativeVersionName : activeVersion);
            out.put("activeBuild", activeVersion == null ? nativeVersionCode : activeBuild);
            out.put("usingOta", activeDir != null && activeVersion != null);
            out.put("confirmed", activeDir == null || activeConfirmed);
            out.put("working", working);
            out.put("status", lastStatus);
            out.put("message", lastMessage);
            out.put("mirrorPrefix", mirrorPrefix());
            out.put("lastCheck", prefs.getLong(KEY_LAST_CHECK, 0L));

            JSONObject remote = latestManifest;
            if (remote != null) {
                JSONObject info = new JSONObject();
                info.put("bundleVersion", remote.optString("bundleVersion", ""));
                info.put("bundleBuild", remote.optInt("bundleBuild", 0));
                info.put("minNativeVersionCode", remote.optInt("minNativeVersionCode", 0));
                info.put("notes", remote.optString("notes", ""));
                info.put("publishedAt", remote.optString("publishedAt", ""));
                JSONObject bundle = remote.optJSONObject("bundle");
                if (bundle != null) {
                    info.put("bundleSize", bundle.optLong("size", 0L));
                    info.put("bundleSha256", bundle.optString("sha256", ""));
                }
                JSONObject apk = remote.optJSONObject("apk");
                if (apk != null) {
                    info.put("apkVersionName", apk.optString("versionName", ""));
                    info.put("apkVersionCode", apk.optInt("versionCode", 0));
                    info.put("apkUrl", apk.optString("url", ""));
                    info.put("releaseUrl", apk.optString("releaseUrl", ""));
                }
                out.put("remote", info);
            }
        } catch (Exception ignored) { }
        return out;
    }

    synchronized String latestApkReleaseUrl() {
        JSONObject remote = latestManifest;
        if (remote != null) {
            JSONObject apk = remote.optJSONObject("apk");
            if (apk != null) {
                String rel = apk.optString("releaseUrl", "");
                if (rel.startsWith("https://")) return rel;
                String direct = apk.optString("url", "");
                if (direct.startsWith("https://")) return direct;
            }
        }
        return "https://github.com/Link8664/shiguang-album/releases/latest";
    }

    void checkForUpdate(boolean silent) {
        synchronized (this) {
            if (working) return;
            working = true;
            if (!silent) {
                lastStatus = "checking";
                lastMessage = "正在检查更新…";
                emitStatus();
            }
        }
        WORKER.execute(() -> {
            try {
                String manifestUrl = resolveUrl(DEFAULT_MANIFEST_URL);
                byte[] body = httpGetBytes(manifestUrl, 256 * 1024, 12000, 15000);
                JSONObject manifest = new JSONObject(new String(body, StandardCharsets.UTF_8));
                int schema = manifest.optInt("schemaVersion", 0);
                if (schema < 1) throw new IOException("更新清单格式无效");
                if (schema > 1) {
                    synchronized (this) {
                        latestManifest = manifest;
                        prefs.edit().putLong(KEY_LAST_CHECK, System.currentTimeMillis()).apply();
                        lastStatus = "apk_required";
                        lastMessage = "发现新版拾光（需要安装新版 APK 才能支持最新更新格式）";
                        working = false;
                    }
                    emitStatus();
                    return;
                }

                JSONObject target = pickCompatibleTarget(manifest);
                if (target == null) {
                    String topVer = manifest.optString("bundleVersion", "").trim();
                    synchronized (this) {
                        latestManifest = manifest;
                        prefs.edit().putLong(KEY_LAST_CHECK, System.currentTimeMillis()).apply();
                        lastStatus = "apk_required";
                        lastMessage = "发现新版 " + topVer + "（包含原生能力升级，需要安装新版 APK）";
                        working = false;
                    }
                    emitStatus();
                    return;
                }

                String remoteVersion = target.optString("bundleVersion", "").trim();
                int remoteBuild = target.optInt("bundleBuild", 0);
                JSONObject bundle = target.optJSONObject("bundle");
                if (remoteVersion.isEmpty() || bundle == null
                        || bundle.optString("url", "").isEmpty()
                        || !bundle.optString("sha256", "").matches("^[0-9a-fA-F]{64}$")) {
                    throw new IOException("更新清单缺少有效的热更新包信息");
                }

                synchronized (this) {
                    latestManifest = manifest;
                    prefs.edit().putLong(KEY_LAST_CHECK, System.currentTimeMillis()).apply();
                    String currentVer = activeVersion != null ? activeVersion : nativeVersionName;
                    int currentBuild = activeVersion != null ? activeBuild : nativeVersionCode;
                    String blocked = prefs.getString(KEY_BLOCKED_VERSION, "");

                    if (!isNewer(remoteVersion, remoteBuild, currentVer, currentBuild)) {
                        JSONObject apk = manifest.optJSONObject("apk");
                        int remoteApkCode = apk != null ? apk.optInt("versionCode", 0) : 0;
                        String remoteApkName = apk != null ? apk.optString("versionName", "") : "";
                        if (remoteApkCode > nativeVersionCode && !remoteApkName.isEmpty()) {
                            lastStatus = "apk_required";
                            lastMessage = "发现新版 APK " + remoteApkName + "（当前 Web 已是兼容最新版）";
                        } else {
                            lastStatus = "up_to_date";
                            lastMessage = "当前已是最新版本（" + currentVer + "）";
                        }
                    } else if (remoteVersion.equals(blocked)) {
                        lastStatus = "blocked";
                        lastMessage = "版本 " + remoteVersion + " 曾启动失败并自动回退，可等待下一个版本";
                    } else {
                        lastStatus = "ota_available";
                        lastMessage = "发现可热更新版本 " + remoteVersion;
                    }
                    working = false;
                }
                emitStatus();
            } catch (Exception e) {
                synchronized (this) {
                    working = false;
                    if (!silent) {
                        lastStatus = "error";
                        lastMessage = "检查更新失败：" + friendlyError(e);
                    }
                }
                if (!silent) emitStatus();
            }
        });
    }

    private JSONObject pickCompatibleTarget(JSONObject manifest) {
        if (isTargetCompatible(manifest)) return manifest;
        org.json.JSONArray fallbacks = manifest.optJSONArray("compatibleBundles");
        if (fallbacks == null) return null;
        for (int i = 0; i < fallbacks.length(); i += 1) {
            JSONObject entry = fallbacks.optJSONObject(i);
            if (entry != null && isTargetCompatible(entry)) return entry;
        }
        return null;
    }

    private boolean isTargetCompatible(JSONObject target) {
        int minNative = target.optInt("minNativeVersionCode", 0);
        int maxNative = target.optInt("maxNativeVersionCode", 0);
        int minApi = target.optInt("minNativeApiLevel", 0);
        if (minNative > nativeVersionCode) return false;
        if (maxNative > 0 && nativeVersionCode > maxNative) return false;
        if (minApi > 1) return false;
        JSONObject bundle = target.optJSONObject("bundle");
        return bundle != null && !bundle.optString("url", "").isEmpty()
                && bundle.optString("sha256", "").matches("^[0-9a-fA-F]{64}$");
    }

    void downloadAndInstallLatest() {
        final JSONObject target;
        synchronized (this) {
            if (working) return;
            if (latestManifest == null) {
                lastStatus = "error";
                lastMessage = "请先检查更新";
                emitStatus();
                return;
            }
            target = pickCompatibleTarget(latestManifest);
            if (target == null) {
                lastStatus = "apk_required";
                lastMessage = "该版本包含原生升级，请下载安装新版 APK";
                emitStatus();
                return;
            }
            working = true;
            lastStatus = "downloading";
            lastMessage = "正在下载热更新包…";
            emitStatus();
        }

        WORKER.execute(() -> {
            File tmpZip = null;
            File stageDir = null;
            try {
                String remoteVersion = target.getString("bundleVersion").trim();
                int remoteBuild = target.optInt("bundleBuild", 0);
                JSONObject bundle = target.getJSONObject("bundle");
                String expectedSha = bundle.getString("sha256").toLowerCase(Locale.US);
                String downloadUrl = resolveUrl(bundle.getString("url"));
                if (!downloadUrl.startsWith("https://")) {
                    throw new IOException("热更新地址仅支持 HTTPS");
                }

                if (!rootDir.exists() && !rootDir.mkdirs()) {
                    throw new IOException("无法创建热更新目录");
                }
                tmpZip = new File(rootDir, "download-" + System.currentTimeMillis() + ".zip");
                String actualSha = httpDownloadWithSha256(downloadUrl, tmpZip, MAX_ZIP_BYTES);
                if (!expectedSha.equals(actualSha)) {
                    throw new IOException("安装包校验失败（SHA-256 不匹配）");
                }

                synchronized (this) {
                    lastStatus = "installing";
                    lastMessage = "校验通过，正在解压…";
                }
                emitStatus();

                String dirName = "bundle-" + sanitizeDirToken(remoteVersion) + "-" + System.currentTimeMillis();
                stageDir = new File(rootDir, dirName);
                if (!stageDir.mkdirs()) throw new IOException("无法创建解压目录");
                extractVerifiedZip(tmpZip, stageDir);
                if (!isValidBundleDir(stageDir)) {
                    throw new IOException("热更新包缺少必要入口文件");
                }

                File oldDir;
                synchronized (this) {
                    oldDir = activeDir;
                    activeDir = stageDir;
                    activeVersion = remoteVersion;
                    activeBuild = remoteBuild;
                    activeConfirmed = false;
                    prefs.edit()
                            .putString(KEY_ACTIVE_VERSION, remoteVersion)
                            .putInt(KEY_ACTIVE_BUILD, remoteBuild)
                            .putString(KEY_ACTIVE_DIR, dirName)
                            .putInt(KEY_ACTIVE_APK_CODE, nativeVersionCode)
                            .putBoolean(KEY_CONFIRMED, false)
                            .putInt(KEY_BOOT_ATTEMPTS, 0)
                            .remove(KEY_BLOCKED_VERSION)
                            .apply();
                    working = false;
                    lastStatus = "ready_to_reload";
                    lastMessage = "热更新 " + remoteVersion + " 已就绪，点击刷新立即生效";
                }
                stageDir = null; // Ownership transferred to activeDir
                if (oldDir != null && !oldDir.equals(activeDir)) {
                    deleteRecursively(oldDir);
                }
                cleanupOrphanDirs();
                emitStatus();
            } catch (Exception e) {
                synchronized (this) {
                    working = false;
                    lastStatus = "error";
                    lastMessage = "热更新失败：" + friendlyError(e);
                }
                emitStatus();
            } finally {
                if (tmpZip != null) tmpZip.delete();
                if (stageDir != null) deleteRecursively(stageDir);
            }
        });
    }

    private void emitStatus() {
        if (listener != null) listener.onOtaEvent(statusJson());
    }

    private synchronized void clearActiveState(boolean deleteFiles) {
        File old = activeDir;
        activeDir = null;
        activeVersion = null;
        activeBuild = 0;
        activeConfirmed = true;
        prefs.edit()
                .remove(KEY_ACTIVE_VERSION)
                .remove(KEY_ACTIVE_BUILD)
                .remove(KEY_ACTIVE_DIR)
                .remove(KEY_ACTIVE_APK_CODE)
                .putBoolean(KEY_CONFIRMED, false)
                .putInt(KEY_BOOT_ATTEMPTS, 0)
                .apply();
        if (deleteFiles) {
            if (old != null) deleteRecursively(old);
            cleanupOrphanDirs();
        }
    }

    private void cleanupOrphanDirs() {
        if (!rootDir.isDirectory()) return;
        File[] children = rootDir.listFiles();
        if (children == null) return;
        File keep = activeDir;
        for (File child : children) {
            if (keep != null && child.equals(keep)) continue;
            deleteRecursively(child);
        }
    }

    private static boolean isValidBundleDir(File dir) {
        if (dir == null || !dir.isDirectory()) return false;
        File index = new File(dir, "index.html");
        File assets = new File(dir, "assets");
        if (!index.isFile() || index.length() < 120 || !assets.isDirectory()) return false;
        File[] assetFiles = assets.listFiles();
        return assetFiles != null && assetFiles.length > 0;
    }

    private static void extractVerifiedZip(File zipFile, File targetDir) throws IOException {
        String rootCanon = targetDir.getCanonicalPath();
        int count = 0;
        long total = 0;
        try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(new FileInputStream(zipFile)))) {
            ZipEntry entry;
            byte[] buf = new byte[16384];
            while ((entry = zis.getNextEntry()) != null) {
                if (entry.isDirectory()) continue;
                String name = entry.getName().replace('\\', '/');
                if (name.startsWith("./")) name = name.substring(2);
                if (!"index.html".equals(name) && !SAFE_ASSET.matcher(name).matches()) {
                    throw new IOException("热更新包包含未允许的文件：" + name);
                }
                count += 1;
                if (count > MAX_ENTRIES) throw new IOException("热更新包文件数超限");

                File out = new File(targetDir, name);
                File parent = out.getParentFile();
                if (parent != null && !parent.exists() && !parent.mkdirs()) {
                    throw new IOException("无法创建目录");
                }
                String outCanon = out.getCanonicalPath();
                if (!outCanon.startsWith(rootCanon + File.separator)) {
                    throw new IOException("检测到非法路径");
                }
                long entryBytes = 0;
                try (FileOutputStream fos = new FileOutputStream(out)) {
                    int n;
                    while ((n = zis.read(buf)) != -1) {
                        entryBytes += n;
                        total += n;
                        if (entryBytes > MAX_ENTRY_BYTES || total > MAX_ZIP_BYTES * 2L) {
                            throw new IOException("热更新包体积超限");
                        }
                        fos.write(buf, 0, n);
                    }
                }
            }
        }
    }

    private static byte[] httpGetBytes(String urlText, int maxBytes, int connectMs, int readMs) throws IOException {
        HttpURLConnection conn = openFollowingRedirects(urlText, connectMs, readMs);
        try {
            int code = conn.getResponseCode();
            if (code != 200) throw new IOException("HTTP " + code);
            try (InputStream in = new BufferedInputStream(conn.getInputStream());
                 ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buf = new byte[8192];
                int n;
                int total = 0;
                while ((n = in.read(buf)) != -1) {
                    total += n;
                    if (total > maxBytes) throw new IOException("响应过大");
                    out.write(buf, 0, n);
                }
                return out.toByteArray();
            }
        } finally {
            conn.disconnect();
        }
    }

    private static String httpDownloadWithSha256(String urlText, File dest, int maxBytes) throws Exception {
        HttpURLConnection conn = openFollowingRedirects(urlText, 15000, 30000);
        try {
            int code = conn.getResponseCode();
            if (code != 200) throw new IOException("HTTP " + code);
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            try (InputStream in = new BufferedInputStream(conn.getInputStream());
                 FileOutputStream fos = new FileOutputStream(dest)) {
                byte[] buf = new byte[16384];
                int n;
                long total = 0;
                while ((n = in.read(buf)) != -1) {
                    total += n;
                    if (total > maxBytes) throw new IOException("热更新包超过大小限制");
                    md.update(buf, 0, n);
                    fos.write(buf, 0, n);
                }
            }
            return toHex(md.digest());
        } finally {
            conn.disconnect();
        }
    }

    private static HttpURLConnection openFollowingRedirects(String urlText, int connectMs, int readMs) throws IOException {
        String current = urlText;
        for (int hop = 0; hop < 6; hop += 1) {
            if (!current.startsWith("https://")) throw new IOException("仅允许 HTTPS 连接");
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(connectMs);
            conn.setReadTimeout(readMs);
            conn.setRequestProperty("User-Agent", "Shiguang-Android-OTA/1");
            conn.setRequestProperty("Cache-Control", "no-cache");
            int code = conn.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) throw new IOException("无效重定向");
                current = new URL(new URL(current), loc).toString();
                continue;
            }
            return conn;
        }
        throw new IOException("重定向次数过多");
    }

    static boolean isNewer(String remoteVer, int remoteBuild, String currentVer, int currentBuild) {
        int cmp = compareSemver(remoteVer, currentVer);
        if (cmp != 0) return cmp > 0;
        return remoteBuild > currentBuild;
    }

    static int compareSemver(String a, String b) {
        String[] pa = (a == null ? "" : a).split("\\.");
        String[] pb = (b == null ? "" : b).split("\\.");
        int len = Math.max(pa.length, pb.length);
        for (int i = 0; i < len; i += 1) {
            int va = i < pa.length ? parseIntSafe(pa[i]) : 0;
            int vb = i < pb.length ? parseIntSafe(pb[i]) : 0;
            if (va != vb) return Integer.compare(va, vb);
        }
        return 0;
    }

    private static int parseIntSafe(String raw) {
        String digits = raw == null ? "" : raw.replaceAll("[^0-9]", "");
        if (digits.isEmpty()) return 0;
        try { return Integer.parseInt(digits); } catch (NumberFormatException ignored) { return 0; }
    }

    private static String sanitizeDirToken(String raw) {
        return raw.replaceAll("[^A-Za-z0-9._-]", "_");
    }

    private static byte[] readAllBytes(File file, int maxBytes) throws IOException {
        if (file.length() > maxBytes) throw new IOException("File too large");
        try (InputStream in = new BufferedInputStream(new FileInputStream(file));
             ByteArrayOutputStream out = new ByteArrayOutputStream((int) file.length())) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            return out.toByteArray();
        }
    }

    private static void deleteRecursively(File target) {
        if (target == null || !target.exists()) return;
        if (target.isDirectory()) {
            File[] children = target.listFiles();
            if (children != null) {
                for (File child : children) deleteRecursively(child);
            }
        }
        target.delete();
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) sb.append(String.format(Locale.US, "%02x", b & 0xff));
        return sb.toString();
    }

    private static String friendlyError(Exception e) {
        String msg = e.getMessage();
        if (msg == null || msg.trim().isEmpty()) return e.getClass().getSimpleName();
        if (msg.contains("Unable to resolve host") || msg.contains("timed out") || msg.contains("Connection reset")) {
            return "网络无法连接 GitHub，可在下方填写镜像加速地址后重试";
        }
        return msg.length() > 80 ? msg.substring(0, 80) : msg;
    }
}
