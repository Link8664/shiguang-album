package cn.shiguang.album;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.AppOpsManager;
import android.appwidget.AppWidgetManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ComponentName;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.database.ContentObserver;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.drawable.Drawable;
import android.location.Location;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.provider.Settings;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.File;
import java.lang.ref.WeakReference;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;
import android.util.Base64;

public final class MainActivity extends Activity {
    private static final String LOCAL = "https://appassets.androidplatform.net";
    private static final int REQUEST_PHOTOS = 41;
    private static final int REQUEST_TRAIL_AVATAR = 42;
    private static final int REQUEST_DEVICE_LOCATION = 43;
    private static final int REQUEST_TRASH_PHOTO = 44;
    private static final int REQUEST_ROAD_FILES = 45;
    private static final int REQUEST_BIRTHDAY_CALENDAR = 46;
    private static final int REQUEST_PRIVACY_COVER = 47;
    private static final int REQUEST_ITEM_FOOTPRINT_PHOTOS = 48;
    private static final String IMAGES = Build.VERSION.SDK_INT >= 33
            ? Manifest.permission.READ_MEDIA_IMAGES : Manifest.permission.READ_EXTERNAL_STORAGE;
    private static final String VIDEOS = Manifest.permission.READ_MEDIA_VIDEO;
    private static final String SELECTED = Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED;
    private static final String GPS = Manifest.permission.ACCESS_MEDIA_LOCATION;
    private static final Pattern MAP_ERROR = Pattern.compile(
            "\\b(?:INVALID_USER_KEY|INVALID_USER_DOMAIN|INVALID_USER_IP|INVALID_USER_SCODE|"
            + "INVALID_USER_SIGNATURE|USERKEY_PLAT_NOMATCH|SERVICE_NOT_AVAILABLE|"
            + "DAILY_QUERY_OVER_LIMIT|ACCESS_TOO_FREQUENT|IP_QUERY_OVER_LIMIT|"
            + "CUQPS_HAS_EXCEEDED_THE_LIMIT|QPS_HAS_EXCEEDED_THE_LIMIT|"
            + "INSUFFICIENT_PRIVILEGES|USER_DAILY_QUERY_OVER_LIMIT|"
            + "1000[1-9]|1001[026-9]|1002[0-9]|1004[4-8]|10049)\\b");
    private static final String MAIN_CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            + "img-src 'self' data: blob:; font-src 'self'; media-src 'self' blob:; connect-src 'self'; frame-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
    private static final ExecutorService AVATAR_WORKER = Executors.newSingleThreadExecutor();
    private static final ExecutorService ADDRESS_WORKER = Executors.newSingleThreadExecutor();
    private static final Handler UI = new Handler(Looper.getMainLooper());
    private static final String PRIVACY_PREFERENCES = "privacy-preferences";
    private static final String ADDRESS_CONSENT = "address-query-consent";
    // An import may finish after Android has recreated the Activity.
    private static WeakReference<MainActivity> avatarUi = new WeakReference<>(null);
    private static String pendingAvatarChange;
    private static String pendingPrivacyCoverChange;
    private WebView browser;
    private FrameLayout content;
    private volatile boolean darkMode;
    private volatile boolean immersiveFullscreen;
    private volatile boolean viewerFullscreen;
    private volatile boolean uiDarkBars;
    private volatile boolean uiDarkBarsOverridden;
    private int insetTopPx;
    private int insetRightPx;
    private int insetBottomPx;
    private int insetLeftPx;
    private NativeMap nativeMap;
    private GoogleNativeMap googleMap;
    private PhotoLocationCache locationCache;
    private TrailAvatar trailAvatar;
    private TrailAvatar privacyCover;
    private boolean avatarUiReady;
    private boolean choosingAvatar;
    private boolean choosingPrivacyCover;
    private final Map<String, MapFailure> mapFailures = new LinkedHashMap<>();
    private final long startedAt = SystemClock.elapsedRealtime();
    private volatile Session session;
    private boolean requesting;
    private boolean backgrounded;
    private boolean libraryChanged;
    private boolean requestingDeviceLocation;
    private DeviceLocation deviceLocation;
    private PhotoTrash photoTrash;
    private PhotoAddressLookup photoAddressLookup;
    private volatile PhotoWeatherStore weather;
    private AlertDialog weatherConsentDialog;
    private OfflineRoadNetwork roadNetwork;
    private String roadNetworkError;
    private boolean choosingRoadFiles;
    private Session roadImportSession;
    private boolean offlineOnlyBuild;
    private ItemFootprintEngine itemFootprint;
    private boolean choosingItemFootprintPhotos;
    private boolean itemFootprintPersistablePick;
    private volatile boolean cacheResetting;
    private AlertDialog cacheResetDialog;
    private AlertDialog addressConsentDialog;
    private PosterExportBridge posterExport;
    private ReplayRecorder replayRecorder;
    private HapticFeedback haptics;
    private WebOtaManager webOta;
    private final Handler otaWatchdog = new Handler(Looper.getMainLooper());
    private final Runnable otaBootTimeout = () -> {
        if (webOta != null && webOta.rollbackUnconfirmedOnTimeout()) {
            reloadWebBundle();
        }
    };
    private long replaySequence;
    private boolean activityResumed;
    private int pendingWidgetId = AppWidgetManager.INVALID_APPWIDGET_ID;
    private String pendingWidgetPhotoId;
    private AppOpsManager widgetAppOps;
    private final AppOpsManager.OnOpChangedListener widgetPermissionListener = (op, packageName) -> {
        if (getPackageName().equals(packageName)) {
            PhotoWidgetProvider.refreshAfterPermissionChange(MainActivity.this);
            PhotoWeatherStore current = weather;
            if (current != null) current.permissionsChanged();
        }
    };
    private static final class MapFailure {
        final long firstAt;
        long lastAt;
        int count;

        MapFailure(long elapsed) {
            firstAt = elapsed;
            lastAt = elapsed;
            count = 1;
        }
    }
    private final ContentObserver changes = new ContentObserver(new Handler(Looper.getMainLooper())) {
        @Override public void onChange(boolean selfChange) {
            libraryChanged = true;
        }
    };

    private void watchImages() {
        getContentResolver().unregisterContentObserver(changes);
        libraryChanged = false;
        if ((session.permissions & 3) == 2) {
            try {
                getContentResolver().registerContentObserver(
                        MediaStore.Images.Media.EXTERNAL_CONTENT_URI, true, changes);
                if ((session.permissions & 8) != 0 || Build.VERSION.SDK_INT < 33) {
                    getContentResolver().registerContentObserver(
                            MediaStore.Video.Media.EXTERNAL_CONTENT_URI, true, changes);
                }
            } catch (SecurityException ignored) {
                // If the system will not report changes, rebuild on the next return.
                libraryChanged = true;
            }
        }
    }

    // A new capability and catalogue on every permission change. The local
    // WebView only loads packaged content; native export uses a narrow bridge.
    private final class Session {
        final String path = "/phone/" + UUID.randomUUID() + "/";
        final DeviceLibrary library = new DeviceLibrary(MainActivity.this, locationCache);
        final int permissions = permissionState();
    }

    private boolean granted(String permission) {
        return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    private int permissionState() {
        int access = granted(IMAGES) ? 2 : Build.VERSION.SDK_INT >= 34 && granted(SELECTED) ? 1 : 0;
        if (access == 0) return 0;
        int videoBit = Build.VERSION.SDK_INT >= 33 && granted(VIDEOS) ? 8 : 0;
        return access | (granted(GPS) ? 4 : 0) | videoBit;
    }

    @Override protected void onCreate(Bundle savedState) {
        super.onCreate(savedState);
        offlineOnlyBuild = isOfflineOnlyBuild();
        rememberWidgetOpen(getIntent());
        choosingAvatar = savedState != null && savedState.getBoolean("choosingTrailAvatar");
        choosingPrivacyCover = savedState != null && savedState.getBoolean("choosingPrivacyCover");
        choosingItemFootprintPhotos = savedState != null && savedState.getBoolean("choosingItemFootprintPhotos");
        trailAvatar = new TrailAvatar(getApplicationContext());
        privacyCover = new TrailAvatar(getApplicationContext(), "privacy-cover.jpg");
        locationCache = new PhotoLocationCache(getApplicationContext());
        session = new Session();
        weather = PhotoWeatherStore.get(getApplicationContext());
        if ((session.permissions & 6) != 6) PhotoWidgetProvider.clearPlaceOptions(this);
        widgetAppOps = getSystemService(AppOpsManager.class);
        if (widgetAppOps != null) {
            String[] watched = Build.VERSION.SDK_INT >= 33
                    ? new String[]{IMAGES, VIDEOS, GPS, SELECTED}
                    : new String[]{IMAGES, GPS, SELECTED};
            for (String permission : watched) {
                String op = AppOpsManager.permissionToOp(permission);
                if (op == null) continue;
                try { widgetAppOps.startWatchingMode(op, getPackageName(), widgetPermissionListener); }
                catch (RuntimeException ignored) { /* Periodic launcher updates still recheck authorization. */ }
            }
        }
        deviceLocation = new DeviceLocation(this);
        photoAddressLookup = new PhotoAddressLookup(getApplicationContext());
        if ((session.permissions & 4) == 0) photoAddressLookup.clear();
        if (!offlineOnlyBuild) weather.resume();
        photoTrash = new PhotoTrash(this, new PhotoTrash.Callback() {
            @Override public void removed(DeviceLibrary.TrashTarget target) {
                Session active = session;
                if (active != null) {
                    try {
                        active.library.removed(target);
                    } catch (SecurityException staleSession) {
                        // The system dialog may have recreated the Activity. The saved target
                        // remains identity-bound, but the new catalogue has no delivered set.
                        active.library.clear();
                    }
                }
                libraryChanged = false;
                nativeEvent("album-photo-trash", trashResult(target.id, "removed", null));
                PhotoWidgetProvider.refreshAll(MainActivity.this);
                MemoryCardWidgetProvider.refreshAll(MainActivity.this);
            }

            @Override public void removedBatch(java.util.List<DeviceLibrary.TrashTarget> targets, long totalBytes) {
                Session active = session;
                java.util.List<String> ids = new java.util.ArrayList<>(targets.size());
                for (DeviceLibrary.TrashTarget target : targets) ids.add(target.id);
                if (active != null) active.library.removedBatch(targets);
                libraryChanged = false;
                nativeEvent("album-photo-trash-batch", trashBatchResult(ids, "removed", totalBytes, null));
                PhotoWidgetProvider.refreshAll(MainActivity.this);
                MemoryCardWidgetProvider.refreshAll(MainActivity.this);
            }

            @Override public void cancelled(String id) {
                nativeEvent("album-photo-trash", trashResult(id, "cancelled", null));
            }

            @Override public void cancelledBatch(java.util.List<String> ids) {
                nativeEvent("album-photo-trash-batch", trashBatchResult(ids, "cancelled", 0L, null));
            }

            @Override public void error(String id, String message) {
                nativeEvent("album-photo-trash", trashResult(id, "error", message));
            }

            @Override public void errorBatch(java.util.List<String> ids, String message) {
                nativeEvent("album-photo-trash-batch", trashBatchResult(ids, "error", 0L, message));
            }
        });
        if (savedState != null) {
            requestingDeviceLocation = savedState.getBoolean("requestingDeviceLocation");
            choosingRoadFiles = savedState.getBoolean("choosingRoadFiles");
            photoTrash.restore(savedState);
        }
        watchImages();
        content = new FrameLayout(this);
        WebView.setWebContentsDebuggingEnabled(
                (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);
        browser = new WebView(this);
        posterExport = new PosterExportBridge(this, new PosterExportBridge.Host() {
            @Override public void event(String json) {
                nativeEvent("album-export-result", json);
            }

            @Override public void share(String id, File file, String mime, String name,
                    long generation) {
                sharePoster(id, file, mime, name, generation);
            }
        });
        content.addView(browser);
        String defaultKey = "";
        if (!offlineOnlyBuild) {
            try {
                String bundled = new String(asset("android-map-key.txt"), StandardCharsets.UTF_8).trim();
                if (bundled.matches("(?i)[a-f0-9]{32}")) defaultKey = bundled;
            } catch (IOException ignored) { }
        }
        haptics = new HapticFeedback(this);
        haptics.attachView(browser);
        nativeMap = new NativeMap(this, content, this, defaultKey);
        String defaultGoogleKey = "";
        if (!offlineOnlyBuild) {
            try {
                String bundledGoogle = new String(asset("google-map-key.txt"), StandardCharsets.UTF_8).trim();
                if (GoogleMapProjection.isValidApiKey(bundledGoogle)) defaultGoogleKey = bundledGoogle;
            } catch (IOException ignored) { }
        }
        googleMap = new GoogleNativeMap(this, content, this, defaultGoogleKey);
        String savedSkin = getSharedPreferences("shiguang-ui", MODE_PRIVATE).getString("theme-skin", "warm");
        googleMap.setThemeSkin(savedSkin);
        replayRecorder = new ReplayRecorder(this, browser,
                () -> activityResumed && hasWindowFocus() && browser.isShown()
                        && (LOCAL + "/").equals(browser.getUrl()),
                this::replayStatus);
        immersiveFullscreen = getSharedPreferences("shiguang-display", MODE_PRIVATE)
                .getBoolean("immersive", false);
        configureEdgeToEdgeWindow();
        content.setOnApplyWindowInsetsListener((v, insets) -> {
            updateSafeAreaInsets(insets);
            return insets;
        });
        setContentView(content);
        applySystemTheme(getResources().getConfiguration());
        WebSettings settings = browser.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setGeolocationEnabled(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setMediaPlaybackRequiresUserGesture(false);
        browser.addJavascriptInterface(posterExport, PosterExportBridge.JS_NAME);
        browser.addJavascriptInterface(new ReplayControls(), "AlbumReplay");
        browser.addJavascriptInterface(new ItemFootprintBridge(), "AlbumItemFootprint");
        browser.setWebViewClient(new LocalClient());
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        }
        webOta = new WebOtaManager(this, payload -> nativeEvent("album-ota-status", payload.toString()));
        loadWebBundle();
    }

    private void loadWebBundle() {
        otaWatchdog.removeCallbacks(otaBootTimeout);
        if (webOta != null && webOta.beginBoot()) {
            otaWatchdog.postDelayed(otaBootTimeout, 8000L);
        }
        browser.loadUrl(LOCAL + "/");
    }

    private void reloadWebBundle() {
        runOnUiThread(() -> {
            if (isFinishing() || isDestroyed() || browser == null) return;
            browser.clearCache(true);
            loadWebBundle();
        });
    }

    @Override public void onConfigurationChanged(Configuration configuration) {
        super.onConfigurationChanged(configuration);
        if (isDark(configuration) != darkMode) applySystemTheme(configuration);
        if (content != null) content.requestApplyInsets();
    }

    private void configureEdgeToEdgeWindow() {
        android.view.Window window = getWindow();
        android.view.WindowManager.LayoutParams lp = window.getAttributes();
        if (Build.VERSION.SDK_INT >= 28) {
            lp.layoutInDisplayCutoutMode = Build.VERSION.SDK_INT >= 30
                    ? android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                    : android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(lp);
        }
        window.setStatusBarColor(android.graphics.Color.TRANSPARENT);
        window.setNavigationBarColor(android.graphics.Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= 29) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false);
        }
    }

    private void updateSafeAreaInsets(WindowInsets insets) {
        if (insets == null) return;
        int top;
        int right;
        int bottom;
        int left;
        if (Build.VERSION.SDK_INT >= 30) {
            android.graphics.Insets combined = insets.getInsets(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            top = combined.top;
            right = combined.right;
            bottom = combined.bottom;
            left = combined.left;
        } else {
            top = insets.getSystemWindowInsetTop();
            right = insets.getSystemWindowInsetRight();
            bottom = insets.getSystemWindowInsetBottom();
            left = insets.getSystemWindowInsetLeft();
            if (Build.VERSION.SDK_INT >= 28 && insets.getDisplayCutout() != null) {
                android.view.DisplayCutout cutout = insets.getDisplayCutout();
                top = Math.max(top, cutout.getSafeInsetTop());
                right = Math.max(right, cutout.getSafeInsetRight());
                bottom = Math.max(bottom, cutout.getSafeInsetBottom());
                left = Math.max(left, cutout.getSafeInsetLeft());
            }
        }
        if (top == insetTopPx && right == insetRightPx && bottom == insetBottomPx && left == insetLeftPx) {
            return;
        }
        insetTopPx = top;
        insetRightPx = right;
        insetBottomPx = bottom;
        insetLeftPx = left;
        pushSafeAreaInsets();
    }

    private void pushSafeAreaInsets() {
        runOnUiThread(() -> {
            if (browser == null || session == null) return;
            float density = Math.max(1f, getResources().getDisplayMetrics().density);
            int topDp = Math.round(insetTopPx / density);
            int rightDp = Math.round(insetRightPx / density);
            int bottomDp = Math.round(insetBottomPx / density);
            int leftDp = Math.round(insetLeftPx / density);
            String js = "(function(){var r=document.documentElement.style;"
                    + "r.setProperty('--safe-top','" + topDp + "px');"
                    + "r.setProperty('--safe-right','" + rightDp + "px');"
                    + "r.setProperty('--safe-bottom','" + bottomDp + "px');"
                    + "r.setProperty('--safe-left','" + leftDp + "px');"
                    + "})();";
            browser.evaluateJavascript(js, null);
        });
    }

    private static boolean isDark(Configuration configuration) {
        return (configuration.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    private void applyDisplayBars() {
        boolean hideBars = immersiveFullscreen || viewerFullscreen;
        boolean darkIconsBg = uiDarkBarsOverridden ? uiDarkBars : darkMode;
        android.view.Window window = getWindow();
        window.setStatusBarColor(android.graphics.Color.TRANSPARENT);
        window.setNavigationBarColor(android.graphics.Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= 30) {
            android.view.WindowInsetsController bars = window.getInsetsController();
            if (bars != null) {
                int light = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                        | android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                bars.setSystemBarsAppearance(darkIconsBg ? 0 : light, light);
                bars.setSystemBarsBehavior(
                        android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                if (hideBars) {
                    bars.hide(WindowInsets.Type.systemBars());
                } else {
                    bars.show(WindowInsets.Type.systemBars());
                }
            }
        } else {
            View decor = window.getDecorView();
            int flags = View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
            if (!darkIconsBg) {
                flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            }
            if (hideBars) {
                flags |= View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY;
            }
            decor.setSystemUiVisibility(flags);
        }
        if (content != null) content.requestApplyInsets();
    }

    private void applySystemTheme(Configuration configuration) {
        darkMode = isDark(configuration);
        int background = darkMode ? 0xff131818 : 0xfff7f7f2;
        content.setBackgroundColor(background);
        browser.setBackgroundColor(background);
        applyDisplayBars();
        nativeMap.setDarkMode(darkMode);
        googleMap.setDarkMode(darkMode);
        pushSystemTheme();
    }

    private String systemTheme() { return darkMode ? "dark" : "light"; }

    private void pushSystemTheme() {
        nativeEvent("album-system-theme", JSONObject.quote(systemTheme()));
    }

    private void requestPhotos() {
        if (requesting) return;
        requesting = true;
        requestPermissions(Build.VERSION.SDK_INT >= 34 ? new String[]{IMAGES, VIDEOS, SELECTED, GPS}
                : Build.VERSION.SDK_INT >= 33 ? new String[]{IMAGES, VIDEOS, GPS}
                : new String[]{IMAGES, GPS}, REQUEST_PHOTOS);
    }

    private void locateDevice() {
        if (requestingDeviceLocation || deviceLocation.active()) {
            nativeEvent("album-device-position-error", JSONObject.quote("正在获取设备位置"));
            return;
        }
        if (!granted(Manifest.permission.ACCESS_COARSE_LOCATION)
                && !granted(Manifest.permission.ACCESS_FINE_LOCATION)) {
            requestingDeviceLocation = true;
            requestPermissions(new String[] { Manifest.permission.ACCESS_COARSE_LOCATION,
                    Manifest.permission.ACCESS_FINE_LOCATION }, REQUEST_DEVICE_LOCATION);
            return;
        }
        startDeviceLocation();
    }

    private void startDeviceLocation() {
        deviceLocation.start(new DeviceLocation.Callback() {
            @Override public void success(Location location) {
                try {
                    JSONObject position = new JSONObject()
                            .put("lat", location.getLatitude())
                            .put("lng", location.getLongitude())
                            .put("accuracy", location.hasAccuracy()
                                    ? Math.max(0.0f, location.getAccuracy()) : 0.0f);
                    nativeEvent("album-device-position", position.toString());
                } catch (Exception invalid) {
                    nativeEvent("album-device-position-error", JSONObject.quote("无法读取设备位置"));
                }
            }

            @Override public void error(String message) {
                nativeEvent("album-device-position-error", JSONObject.quote(message));
            }
        });
    }

    private static String trashResult(String id, String status, String message) {
        try {
            JSONObject result = new JSONObject().put("id", id).put("status", status);
            if (message != null) result.put("message", message);
            return result.toString();
        } catch (Exception impossible) {
            return "{\"id\":\"\",\"status\":\"error\"}";
        }
    }

    private static boolean sameTarget(DeviceLibrary.TrashTarget left, DeviceLibrary.TrashTarget right) {
        return left.id.equals(right.id) && left.volume.equals(right.volume)
                && left.mediaVersion.equals(right.mediaVersion)
                && left.changeToken.equals(right.changeToken);
    }

    private boolean addressRequestActive(Session expected, DeviceLibrary.TrashTarget target) {
        if (expected != session || expected.permissions != permissionState()
                || !((LOCAL + "/").equals(browser.getUrl()))) return false;
        try {
            return sameTarget(target, expected.library.trashTarget(target.id));
        } catch (Exception stale) {
            return false;
        }
    }

    private void addressEvent(String id, String address, String error) {
        try {
            JSONObject detail = new JSONObject().put("id", id);
            if (address != null) detail.put("address", address);
            if (error != null) detail.put("error", error);
            nativeEvent("album-photo-address", detail.toString());
        } catch (Exception impossible) {
            nativeEvent("album-photo-address", "{\"error\":\"地址查询失败\"}");
        }
    }

    private boolean hasAddressConsent() {
        return hasAddressConsent(this);
    }

    static boolean hasAddressConsent(android.content.Context context) {
        return context.getSharedPreferences(PRIVACY_PREFERENCES, MODE_PRIVATE)
                .getBoolean(ADDRESS_CONSENT, false);
    }

    private void setAddressConsent(boolean enabled) {
        SharedPreferences preferences = getSharedPreferences(PRIVACY_PREFERENCES, MODE_PRIVATE);
        preferences.edit().putBoolean(ADDRESS_CONSENT, enabled).apply();
        if (!enabled) PhotoBackfillJobService.cancel(this, true);
        nativeEvent("album-address-preference", "{\"enabled\":" + enabled + "}");
    }

    private void startAddressLookup(final Session expected, final DeviceLibrary.TrashTarget identity,
            final double latitude, final double longitude) {
        photoAddressLookup.lookup(latitude, longitude,
                () -> addressRequestActive(expected, identity), (label, error) -> {
                    if (!addressRequestActive(expected, identity)) {
                        if (expected == session) {
                            addressEvent(identity.id, null, "照片已发生变化，请重试");
                        }
                        return;
                    }
                    addressEvent(identity.id, label, error);
                });
    }

    private void resolvePhotoAddress(final Session expected, final String id) {
        final DeviceLibrary.TrashTarget identity;
        try {
            identity = expected.library.trashTarget(id);
        } catch (Exception unavailable) {
            addressEvent(id, null, "照片不可用，请刷新后重试");
            return;
        }
        ADDRESS_WORKER.execute(() -> {
            try {
                JSONObject position = expected.library.addressPosition(id);
                if (!"gps".equals(position.optString("status"))) {
                    runOnUiThread(() -> {
                        if (addressRequestActive(expected, identity)) {
                            addressEvent(id, null, "这张照片没有可解析的拍摄位置");
                        }
                    });
                    return;
                }
                double latitude = position.getDouble("lat");
                double longitude = position.getDouble("lng");
                runOnUiThread(() -> prepareAddressLookup(expected, identity, latitude, longitude));
            } catch (Exception unavailable) {
                runOnUiThread(() -> {
                    if (expected == session) addressEvent(id, null, "无法读取照片拍摄位置");
                });
            }
        });
    }

    private void prepareAddressLookup(final Session expected, final DeviceLibrary.TrashTarget identity,
            final double latitude, final double longitude) {
        if (!addressRequestActive(expected, identity)) {
            if (expected == session) addressEvent(identity.id, null, "照片已发生变化，请重试");
            return;
        }
        String cached = photoAddressLookup.cached(latitude, longitude);
        if (cached != null) {
            addressEvent(identity.id, cached, null);
            return;
        }
        if (hasAddressConsent()) {
            startAddressLookup(expected, identity, latitude, longitude);
            return;
        }
        if (addressConsentDialog != null) {
            addressEvent(identity.id, null, "请先完成地址查询确认");
            return;
        }
        addressConsentDialog = new AlertDialog.Builder(this)
                .setTitle("查询照片地址？")
                .setMessage("将照片经纬度交给 Android 系统地址服务，查询过程可能联网，服务提供方取决于设备设置。同意后，本机后续由你主动发起的地址查询不再重复确认；可随时在设置中取消。地址标签在本机的有效期为7天。")
                .setNegativeButton("取消", (dialog, which) ->
                        addressEvent(identity.id, null, "已取消地址查询"))
                .setOnCancelListener(dialog ->
                        addressEvent(identity.id, null, "已取消地址查询"))
                .setPositiveButton("同意并查询", (dialog, which) -> {
                    if (!addressRequestActive(expected, identity)) {
                        addressEvent(identity.id, null, "照片已发生变化，请重试");
                        return;
                    }
                    setAddressConsent(true);
                    startAddressLookup(expected, identity, latitude, longitude);
                })
                .create();
        addressConsentDialog.setOnDismissListener(dialog -> addressConsentDialog = null);
        addressConsentDialog.show();
    }

    private void configureAddressConsent() {
        if (addressConsentDialog != null) return;
        AlertDialog.Builder builder = new AlertDialog.Builder(this)
                .setTitle("地址查询授权");
        if (!hasAddressConsent()) {
            addressConsentDialog = builder
                    .setMessage("当前未授权。下次你主动查询未缓存的照片地址时，会先说明可能联网并请你确认。已有地址缓存不会被删除。")
                    .setPositiveButton("知道了", null)
                    .create();
        } else {
            addressConsentDialog = builder
                    .setMessage("取消后不会删除照片或已有地址缓存；正在进行的地址查询会停止。下次主动查询未缓存地址时，将再次请你确认。")
                    .setNegativeButton("保留授权", null)
                    .setPositiveButton("取消授权", (dialog, which) -> {
                        setAddressConsent(false);
                        photoAddressLookup.cancelPending("地址查询授权已取消");
                    })
                    .create();
        }
        addressConsentDialog.setOnDismissListener(dialog -> addressConsentDialog = null);
        addressConsentDialog.show();
    }

    private void contextPreference(boolean refreshBirthdays, String error) {
        try {
            JSONObject detail = new JSONObject().put("weatherEnabled", weather.enabled())
                    .put("birthdayEnabled", BirthdayCalendar.enabled(this))
                    .put("refreshBirthdays", refreshBirthdays);
            if (error != null) detail.put("error", error);
            nativeEvent("album-context-preference", detail.toString());
        } catch (Exception ignored) { /* Fixed local preference values. */ }
    }

    private void toggleWeather() {
        if (weatherConsentDialog != null) return;
        if (weather.enabled()) {
            weather.setEnabled(false);
            contextPreference(false, null);
            return;
        }
        weatherConsentDialog = new AlertDialog.Builder(this)
                .setTitle("启用历史天气")
                .setMessage("拾光会使用照片的拍摄日期和约 0.1° 精度的地理区域坐标向 Open-Meteo 查询逐小时天气。天气记录保存在本机，支持离线查看和后台补全。你可以随时关闭查询。")
                .setNegativeButton("取消", null)
                .setPositiveButton("同意并启用", (dialog, which) -> {
                    weather.setEnabled(true);
                    weather.resume();
                    boolean queued = PhotoBackfillJobService.schedule(MainActivity.this);
                    contextPreference(false, null);
                    if (queued) nativeEvent("album-backfill-queued", "true");
                }).create();
        weatherConsentDialog.setOnDismissListener(dialog -> weatherConsentDialog = null);
        weatherConsentDialog.show();
    }

    private void toggleBirthdays() {
        if (BirthdayCalendar.enabled(this)) {
            BirthdayCalendar.setEnabled(this, false);
            contextPreference(true, null);
        } else if (granted(Manifest.permission.READ_CALENDAR)) {
            BirthdayCalendar.setEnabled(this, true);
            contextPreference(true, null);
        } else {
            requestPermissions(new String[]{Manifest.permission.READ_CALENDAR}, REQUEST_BIRTHDAY_CALENDAR);
        }
    }

    private void trashPhoto(Session expected, DeviceLibrary.TrashTarget target) {
        if (expected != session || expected.permissions != permissionState()
                || !((LOCAL + "/").equals(browser.getUrl()))) {
            nativeEvent("album-photo-trash", trashResult(target.id, "error", "照片权限或相册已发生变化，请刷新后重试"));
            return;
        }
        photoTrash.begin(this, target, REQUEST_TRASH_PHOTO);
    }

    private void trashPhotos(Session expected, java.util.List<DeviceLibrary.TrashTarget> targets,
            java.util.List<String> requestedIds) {
        if (expected != session || expected.permissions != permissionState()
                || !((LOCAL + "/").equals(browser.getUrl()))) {
            nativeEvent("album-photo-trash-batch", trashBatchResult(requestedIds, "error", 0L, "照片权限或相册已发生变化，请刷新后重试"));
            return;
        }
        photoTrash.beginBatch(this, targets, REQUEST_TRASH_PHOTO);
    }

    private static String trashBatchResult(java.util.List<String> ids, String status, long bytes, String message) {
        try {
            JSONArray array = new JSONArray();
            if (ids != null) for (String id : ids) array.put(id);
            JSONObject obj = new JSONObject().put("ids", array).put("status", status).put("bytes", Math.max(0L, bytes));
            if (message != null && !message.isEmpty()) obj.put("message", message);
            return obj.toString();
        } catch (Exception impossible) {
            return "{\"ids\":[],\"status\":\"error\",\"bytes\":0}";
        }
    }

    private void chooseTrailAvatar(boolean gif) {
        if (choosingAvatar || choosingPrivacyCover) return;
        choosingAvatar = true;
        if (!pickImage(REQUEST_TRAIL_AVATAR, gif)) {
            choosingAvatar = false;
            nativeEvent("album-trail-avatar-error", JSONObject.quote("系统图片选择器不可用"));
        }
    }

    private void choosePrivacyCover() {
        if (choosingAvatar || choosingPrivacyCover) return;
        choosingPrivacyCover = true;
        if (!pickImage(REQUEST_PRIVACY_COVER, false)) {
            choosingPrivacyCover = false;
            nativeEvent("album-privacy-cover-error", JSONObject.quote("系统图片选择器不可用"));
        }
    }

    private boolean pickImage(int request, boolean gif) {
        if (!gif && Build.VERSION.SDK_INT >= 33) {
            Intent picker = new Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*");
            try {
                startActivityForResult(picker, request);
                return true;
            } catch (ActivityNotFoundException ignored) { }
        }
        Intent documents = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                .setType(gif ? "image/gif" : "image/*").addCategory(Intent.CATEGORY_OPENABLE);
        try {
            startActivityForResult(documents, request);
            return true;
        } catch (ActivityNotFoundException ignored) {
            return false;
        }
    }

    private void chooseRoadFiles() {
        if (choosingRoadFiles) return;
        choosingRoadFiles = true;
        roadImportSession = session;
        Intent documents = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                .setType("*/*")
                .addCategory(Intent.CATEGORY_OPENABLE)
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        try {
            startActivityForResult(documents, REQUEST_ROAD_FILES);
        } catch (ActivityNotFoundException unavailable) {
            choosingRoadFiles = false;
            roadImportSession = null;
            nativeEvent("album-road-error", JSONObject.quote("系统文件选择器不可用"));
        }
    }

    private boolean isOfflineOnlyBuild() {
        try {
            ApplicationInfo appInfo = getPackageManager().getApplicationInfo(
                    getPackageName(), PackageManager.GET_META_DATA);
            return appInfo.metaData != null
                    && appInfo.metaData.getBoolean("cn.shiguang.album.OFFLINE_ONLY", false);
        } catch (Exception ignored) {
            return false;
        }
    }

    private synchronized ItemFootprintEngine itemFootprintLocked() {
        if (itemFootprint == null) {
            itemFootprint = new ItemFootprintEngine(getApplicationContext(), offlineOnlyBuild, this::nativeEvent);
        }
        return itemFootprint;
    }

    private void chooseItemFootprintPhotos(boolean persistableDocs) {
        if (choosingItemFootprintPhotos) return;
        choosingItemFootprintPhotos = true;
        itemFootprintPersistablePick = persistableDocs;
        if (!persistableDocs && Build.VERSION.SDK_INT >= 33) {
            Intent picker = new Intent(MediaStore.ACTION_PICK_IMAGES)
                    .setType("image/*")
                    .putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, 100);
            try {
                startActivityForResult(picker, REQUEST_ITEM_FOOTPRINT_PHOTOS);
                return;
            } catch (ActivityNotFoundException ignored) { }
        }
        Intent docs = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                .setType("image/*")
                .addCategory(Intent.CATEGORY_OPENABLE)
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        itemFootprintPersistablePick = true;
        try {
            startActivityForResult(docs, REQUEST_ITEM_FOOTPRINT_PHOTOS);
        } catch (ActivityNotFoundException unavailable) {
            choosingItemFootprintPhotos = false;
            nativeEvent("item-footprint-picked", "{\"error\":\"系统照片选择器不可用\"}");
        }
    }

    private synchronized OfflineRoadNetwork roadNetworkLocked(boolean create) {
        if (roadNetwork != null || !create) return roadNetwork;
        try {
            roadNetwork = new OfflineRoadNetwork(getApplicationContext());
            roadNetworkError = null;
        } catch (RuntimeException | LinkageError failure) {
            roadNetworkError = "离线路由组件不可用";
        }
        return roadNetwork;
    }

    private synchronized String roadNetworkMessage() {
        return roadNetworkError == null ? "离线路由组件不可用" : roadNetworkError;
    }

    private void removeTrailAvatar() {
        TrailAvatar store = trailAvatar;
        AVATAR_WORKER.execute(() -> {
            store.remove();
            avatarChanged("album-trail-avatar-removed");
        });
    }

    private void removePrivacyCover() {
        TrailAvatar store = privacyCover;
        AVATAR_WORKER.execute(() -> {
            store.remove();
            avatarChanged("album-privacy-cover-removed");
        });
    }

    private static void avatarChanged(String event) {
        UI.post(() -> {
            if (event.startsWith("album-privacy-cover-")) pendingPrivacyCoverChange = event;
            else pendingAvatarChange = event;
            MainActivity activity = avatarUi.get();
            if (activity != null) activity.deliverAvatarChange();
        });
    }

    private void deliverAvatarChange() {
        if (!avatarUiReady || session == null) return;
        if (pendingAvatarChange != null) {
            String event = pendingAvatarChange;
            pendingAvatarChange = null;
            nativeMap.refreshTrailAvatar();
            googleMap.refreshTrailAvatar();
            nativeEvent(event, "true");
        }
        if (pendingPrivacyCoverChange != null) {
            String event = pendingPrivacyCoverChange;
            pendingPrivacyCoverChange = null;
            nativeEvent(event, Long.toString(privacyCover.revision()));
        }
    }

    private static void imagePickerError(String event, String message) {
        UI.post(() -> {
            MainActivity activity = avatarUi.get();
            if (activity != null) activity.nativeEvent(event, JSONObject.quote(message));
        });
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        state.putBoolean("choosingTrailAvatar", choosingAvatar);
        state.putBoolean("choosingPrivacyCover", choosingPrivacyCover);
        state.putBoolean("requestingDeviceLocation", requestingDeviceLocation);
        state.putBoolean("choosingRoadFiles", choosingRoadFiles);
        state.putBoolean("choosingItemFootprintPhotos", choosingItemFootprintPhotos);
        photoTrash.save(state);
        super.onSaveInstanceState(state);
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == REQUEST_TRASH_PHOTO) {
            photoTrash.onActivityResult(result);
            return;
        }
        if (request == REQUEST_ITEM_FOOTPRINT_PHOTOS) {
            choosingItemFootprintPhotos = false;
            boolean persistable = itemFootprintPersistablePick;
            if (result != RESULT_OK || data == null) {
                nativeEvent("item-footprint-picked", "{\"cancelled\":true}");
                return;
            }
            final java.util.List<Uri> picked = new java.util.ArrayList<>();
            ClipData clip = data.getClipData();
            if (clip != null) {
                for (int i = 0; i < clip.getItemCount() && picked.size() < 300; i++) {
                    Uri u = clip.getItemAt(i).getUri();
                    if (u != null) picked.add(u);
                }
            } else if (data.getData() != null) {
                picked.add(data.getData());
            }
            if (picked.isEmpty()) {
                nativeEvent("item-footprint-picked", "{\"cancelled\":true}");
                return;
            }
            ItemFootprintEngine engine = itemFootprintLocked();
            engine.rpcExecutor().execute(() -> {
                try {
                    JSONObject summary = engine.addPickedUris(picked, persistable, true);
                    nativeEvent("item-footprint-picked", summary.toString());
                } catch (Throwable err) {
                    String msg = err.getMessage() != null ? err.getMessage() : "导入所选照片失败";
                    nativeEvent("item-footprint-picked", "{\"error\":" + JSONObject.quote(msg) + "}");
                }
            });
            return;
        }
        if (request == REQUEST_ROAD_FILES) {
            choosingRoadFiles = false;
            Session importSession = roadImportSession;
            roadImportSession = null;
            if (result != RESULT_OK || data == null) return;
            java.util.List<Uri> selected = new java.util.ArrayList<>();
            ClipData clip = data.getClipData();
            if (clip != null) {
                for (int i = 0; i < clip.getItemCount() && selected.size() < 64; i++) {
                    Uri uri = clip.getItemAt(i).getUri();
                    if (uri != null) selected.add(uri);
                }
            } else if (data.getData() != null) {
                selected.add(data.getData());
            }
            synchronized (this) {
                if (importSession == null || importSession != session || cacheResetting) return;
                OfflineRoadNetwork roads = roadNetworkLocked(true);
                if (roads != null) roads.importFiles(selected);
                else nativeEvent("album-road-error", JSONObject.quote(roadNetworkMessage()));
            }
            return;
        }
        if (request != REQUEST_TRAIL_AVATAR && request != REQUEST_PRIVACY_COVER) return;
        boolean isCover = request == REQUEST_PRIVACY_COVER;
        if (isCover) choosingPrivacyCover = false;
        else choosingAvatar = false;
        if (result != RESULT_OK || data == null || data.getData() == null) return;
        Uri picked = data.getData();
        TrailAvatar store = isCover ? privacyCover : trailAvatar;
        String eventPrefix = isCover ? "album-privacy-cover-" : "album-trail-avatar-";
        AVATAR_WORKER.execute(() -> {
            try {
                if (isCover) store.saveStill(picked);
                else store.save(picked);
                avatarChanged(eventPrefix + "saved");
            } catch (TrailAvatar.GifTooLarge failure) {
                imagePickerError(eventPrefix + "error", "GIF 须在 8 MB 以内，最长边不超过 1280 像素");
            } catch (IOException | RuntimeException failure) {
                imagePickerError(eventPrefix + "error", "无法读取这张图片，请换一张试试");
            }
        });
    }

    Drawable trailAvatarDrawable() throws IOException { return trailAvatar.drawable(); }

    Bitmap privacyCoverBitmap(long revision) throws IOException {
        byte[] data = privacyCover.bytes(revision);
        return data == null ? null : BitmapFactory.decodeByteArray(data, 0, data.length);
    }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        super.onRequestPermissionsResult(code, names, results);
        if (code == REQUEST_BIRTHDAY_CALENDAR) {
            boolean allowed = granted(Manifest.permission.READ_CALENDAR);
            BirthdayCalendar.setEnabled(this, allowed);
            contextPreference(true, allowed ? null : "未获得日历读取权限，可在系统应用权限设置中授权后重试");
            return;
        }
        if (code == REQUEST_DEVICE_LOCATION) {
            requestingDeviceLocation = false;
            if (granted(Manifest.permission.ACCESS_COARSE_LOCATION)
                    || granted(Manifest.permission.ACCESS_FINE_LOCATION)) startDeviceLocation();
            else nativeEvent("album-device-position-error", JSONObject.quote("未获得设备定位权限"));
            return;
        }
        if (code != REQUEST_PHOTOS) return;
        requesting = false;
        backgrounded = false;
        renew();
    }

    private synchronized void renew() {
        if (cacheResetting) {
            Session active = session;
            if (active != null) active.library.retire();
            return;
        }
        Session old = session;
        posterExport.setTrusted(false);
        replayRecorder.reset();
        replaySequence = 0;
        posterExport.setTrusted(true);
        Session fresh = new Session();
        session = fresh;
        photoAddressLookup.cancel();
        if (roadNetwork != null) roadNetwork.resetRoutes();
        if ((old.permissions & 4) != 0 && (fresh.permissions & 4) == 0) {
            photoAddressLookup.clear();
        }
        if (old.permissions != fresh.permissions || (fresh.permissions & 3) == 1) {
            PhotoBackfillJobService.cancel(this, false);
            weather.permissionsChanged();
        }
        if (!offlineOnlyBuild) weather.resume();
        old.library.retire();
        nativeMap.close();
        googleMap.close();
        watchImages();
        // Only the packaged main document receives this session's URL prefix.
        browser.evaluateJavascript("window.dispatchEvent(new CustomEvent('album-access',{detail:'"
                + fresh.path + "'}))", null);
        if (old.permissions != fresh.permissions || (fresh.permissions & 3) == 1) {
            PhotoWidgetProvider.refreshAfterPermissionChange(this);
        } else {
            PhotoWidgetProvider.refreshAll(this);
        }
    }

    private void rememberWidgetOpen(Intent intent) {
        if (intent == null) return;
        int widgetId = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        String photoId = intent.getStringExtra(PhotoWidgetProvider.EXTRA_PHOTO_ID);
        boolean validPhoto = photoId != null && photoId.matches("[A-Za-z0-9_:-]{1,64}");
        boolean ownsMap = PhotoWidgetProvider.ownsWidget(this, widgetId);
        if (!ownsMap && !validPhoto) return;
        synchronized (this) {
            if (ownsMap) pendingWidgetId = widgetId;
            if (validPhoto) pendingWidgetPhotoId = photoId;
        }
        intent.removeExtra(PhotoWidgetProvider.EXTRA_PERIOD);
        intent.removeExtra(PhotoWidgetProvider.EXTRA_WIDGET_MODE);
        intent.removeExtra(PhotoWidgetProvider.EXTRA_ALBUM_ID);
        intent.removeExtra(PhotoWidgetProvider.EXTRA_PLACE_NAME);
        intent.removeExtra(PhotoWidgetProvider.EXTRA_PLACE_BOUNDS);
        intent.removeExtra(PhotoWidgetProvider.EXTRA_PHOTO_ID);
        intent.removeExtra(AppWidgetManager.EXTRA_APPWIDGET_ID);
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        rememberWidgetOpen(intent);
        synchronized (this) {
            if (pendingWidgetId != AppWidgetManager.INVALID_APPWIDGET_ID || pendingWidgetPhotoId != null) {
                nativeEvent("album-widget-available", "true");
            }
        }
    }

    @Override protected void onStop() {
        activityResumed = false;
        weather.foregroundStopped();
        if (!requesting && !requestingDeviceLocation && !choosingAvatar && !choosingRoadFiles
                && !choosingItemFootprintPhotos && !photoTrash.active()) {
            backgrounded = true;
        }
        super.onStop();
    }

    @Override protected void onResume() {
        super.onResume();
        activityResumed = true;
        applyDisplayBars();
        avatarUi = new WeakReference<>(this);
        deliverAvatarChange();
        if (!requesting && session != null && (session.permissions != permissionState()
                || (backgrounded && ((session.permissions & 3) == 1 || libraryChanged)))) renew();
        backgrounded = false;
        photoTrash.resume(this, REQUEST_TRASH_PHOTO);
        nativeMap.setResumed(true);
        googleMap.setResumed(true);
        replayRecorder.setResumed(true);
        PhotoWidgetProvider.refreshAll(this);
        if (!offlineOnlyBuild) weather.foregroundStarted();
        contextPreference(true, null);
    }

    @Override public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) applyDisplayBars();
    }

    @Override protected void onPause() {
        activityResumed = false;
        replayRecorder.setResumed(false);
        boolean locating = deviceLocation.active();
        deviceLocation.cancel();
        if (locating) nativeEvent("album-device-position-error", JSONObject.quote("定位已暂停"));
        nativeMap.setResumed(false);
        googleMap.setResumed(false);
        if (haptics != null) haptics.cancelTrail();
        super.onPause();
    }

    @Override public void onBackPressed() { back(); }

    private long lastExitBackAt;

    private void back() {
        browser.evaluateJavascript("window.albumBack ? window.albumBack() : false", value -> {
            if ("true".equals(value)) {
                lastExitBackAt = 0L;
                return;
            }
            long now = SystemClock.elapsedRealtime();
            if (now - lastExitBackAt <= 2200L) {
                finish();
            } else {
                lastExitBackAt = now;
                android.widget.Toast.makeText(this, "再按一次返回键退出拾光",
                        android.widget.Toast.LENGTH_SHORT).show();
            }
        });
    }

    @Override protected synchronized void onDestroy() {
        otaWatchdog.removeCallbacks(otaBootTimeout);
        if (haptics != null) haptics.cancelTrail();
        if (widgetAppOps != null) widgetAppOps.stopWatchingMode(widgetPermissionListener);
        Session old = session;
        session = null;
        if (cacheResetDialog != null) {
            cacheResetDialog.setOnCancelListener(null);
            cacheResetDialog.dismiss();
            cacheResetDialog = null;
        }
        if (addressConsentDialog != null) {
            addressConsentDialog.setOnCancelListener(null);
            addressConsentDialog.setOnDismissListener(null);
            addressConsentDialog.dismiss();
            addressConsentDialog = null;
        }
        if (weatherConsentDialog != null) {
            weatherConsentDialog.setOnDismissListener(null);
            weatherConsentDialog.dismiss();
            weatherConsentDialog = null;
        }
        if (avatarUi.get() == this) avatarUi.clear();
        getContentResolver().unregisterContentObserver(changes);
        if (old != null) old.library.retire();
        deviceLocation.cancel();
        locationCache.shutdown();
        photoAddressLookup.close();
        if (roadNetwork != null) {
            roadNetwork.close();
            roadNetwork = null;
        }
        if (itemFootprint != null) {
            itemFootprint.close();
            itemFootprint = null;
        }
        nativeMap.destroy();
        googleMap.destroy();
        replayRecorder.close();
        posterExport.close();
        browser.removeJavascriptInterface(PosterExportBridge.JS_NAME);
        browser.removeJavascriptInterface("AlbumReplay");
        browser.removeJavascriptInterface("AlbumItemFootprint");
        browser.destroy();
        super.onDestroy();
    }

    private final class LocalClient extends WebViewClient {
        @Override public void onPageStarted(WebView view, String url, Bitmap favicon) {
            posterExport.setTrusted(false);
            replayRecorder.reset();
            replaySequence = 0;
        }

        @Override public void onPageFinished(WebView view, String url) {
            if (LOCAL.concat("/").equals(url)) {
                posterExport.setTrusted(true);
                pushSystemTheme();
                pushSafeAreaInsets();
            }
        }

        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (!request.isForMainFrame()) return false;
            Session current = session;
            if (current != null && !cacheResetting && request.hasGesture() && (LOCAL + "/").equals(view.getUrl())) {
                String url = request.getUrl().toString();
                if (url.equals(LOCAL + current.path + "request")) requestPhotos();
                if (url.equals(LOCAL + current.path + "refresh")) renew();
                if (url.equals(LOCAL + current.path + "locate-device")) locateDevice();
                String addressPrefix = LOCAL + current.path + "resolve-photo-address/";
                if (url.startsWith(addressPrefix)) {
                    resolvePhotoAddress(current, url.substring(addressPrefix.length()));
                }
                if (url.equals(LOCAL + current.path + "clear-photo-addresses")) {
                    PhotoBackfillJobService.cancel(MainActivity.this, true);
                    photoAddressLookup.clear();
                    nativeEvent("album-photo-address-cleared", "true");
                }
                if (url.equals(LOCAL + current.path + "address-settings")) {
                    configureAddressConsent();
                }
                if (url.equals(LOCAL + current.path + "weather-toggle")) toggleWeather();
                if (url.equals(LOCAL + current.path + "queue-photo-backfill")) {
                    boolean queued = PhotoBackfillJobService.schedule(MainActivity.this);
                    nativeEvent("album-backfill-queued", queued ? "true" : "false");
                }
                if (url.equals(LOCAL + current.path + "queue-route-backfill")) {
                    boolean queued = PhotoBackfillJobService.scheduleRoutes(MainActivity.this);
                    nativeEvent("album-backfill-queued", queued ? "true" : "false");
                }
                if (url.equals(LOCAL + current.path + "cancel-photo-backfill")) PhotoBackfillJobService.pause(MainActivity.this);
                if (url.equals(LOCAL + current.path + "birthday-toggle")) toggleBirthdays();
                if (url.equals(LOCAL + current.path + "weather-source")) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://open-meteo.com/en/license"))); }
                    catch (ActivityNotFoundException unavailable) { contextPreference(false, "无法打开天气数据许可页面"); }
                }
                if (url.equals(LOCAL + current.path + "weather-clear")) {
                    weather.setEnabled(false);
                    weather.clear();
                    contextPreference(false, null);
                    nativeEvent("album-weather-cleared", "true");
                }
                if (url.equals(LOCAL + current.path + "clear-location-cache")) {
                    confirmLocationCacheReset(current, false);
                }
                if (url.equals(LOCAL + current.path + "rebuild-location-cache")) {
                    confirmLocationCacheReset(current, true);
                }
                String trashPrefix = LOCAL + current.path + "trash-photo/";
                if (url.startsWith(trashPrefix)) {
                    String id = Uri.decode(url.substring(trashPrefix.length())).trim();
                    ADDRESS_WORKER.execute(() -> {
                        try {
                            java.util.List<DeviceLibrary.TrashTarget> resolved =
                                    current.library.resolveTrashTargets(java.util.Collections.singletonList(id));
                            runOnUiThread(() -> {
                                if (resolved.isEmpty()) {
                                    nativeEvent("album-photo-trash", trashResult(id, "error", "照片已不存在或权限变化，请刷新后重试"));
                                } else {
                                    trashPhoto(current, resolved.get(0));
                                }
                            });
                        } catch (Exception failure) {
                            runOnUiThread(() -> nativeEvent("album-photo-trash", trashResult(id, "error", "照片不可删除，请刷新后重试")));
                        }
                    });
                }
                String trashBatchPrefix = LOCAL + current.path + "trash-photos/";
                if (url.startsWith(trashBatchPrefix)) {
                    String raw = Uri.decode(url.substring(trashBatchPrefix.length()));
                    java.util.List<String> ids = new java.util.ArrayList<>();
                    for (String part : raw.split(",")) {
                        String id = part.trim();
                        if (id.isEmpty() || ids.size() >= 50) continue;
                        ids.add(id);
                    }
                    ADDRESS_WORKER.execute(() -> {
                        try {
                            java.util.List<DeviceLibrary.TrashTarget> targets = current.library.resolveTrashTargets(ids);
                            runOnUiThread(() -> trashPhotos(current, targets, ids));
                        } catch (Exception failure) {
                            runOnUiThread(() -> nativeEvent("album-photo-trash-batch",
                                    trashBatchResult(ids, "error", 0L, "无法读取待清理照片，请检查相册权限后重试")));
                        }
                    });
                }
                if (url.equals(LOCAL + current.path + "map-settings")) nativeMap.configure();
                if (url.equals(LOCAL + current.path + "google-map-settings")) googleMap.configure();
                if (url.equals(LOCAL + current.path + "road-import")) chooseRoadFiles();
                String roadDeletePrefix = LOCAL + current.path + "road-delete/";
                if (url.startsWith(roadDeletePrefix)) {
                    synchronized (MainActivity.this) {
                        if (current == session && !cacheResetting) {
                            OfflineRoadNetwork roads = roadNetworkLocked(true);
                            try { if (roads != null) roads.delete(url.substring(roadDeletePrefix.length())); }
                            catch (IllegalArgumentException ignored) { }
                        }
                    }
                }
                if (url.equals(LOCAL + current.path + "road-clear-cache")) {
                    synchronized (MainActivity.this) {
                        if (current == session && !cacheResetting) {
                            OfflineRoadNetwork roads = roadNetworkLocked(true);
                            if (roads != null) roads.clearCache();
                        }
                    }
                }
                if (url.equals(LOCAL + current.path + "pick-trail-avatar")) chooseTrailAvatar(false);
                if (url.equals(LOCAL + current.path + "pick-trail-gif")) chooseTrailAvatar(true);
                if (url.equals(LOCAL + current.path + "remove-trail-avatar")) removeTrailAvatar();
                if (url.equals(LOCAL + current.path + "pick-privacy-cover")) choosePrivacyCover();
                if (url.equals(LOCAL + current.path + "remove-privacy-cover")) removePrivacyCover();
                if (url.equals(LOCAL + current.path + "widget-pin")) {
                    new AlertDialog.Builder(MainActivity.this)
                            .setTitle("添加桌面小组件")
                            .setItems(new String[] {
                                    "拾光回忆卡片（拍立得照片 + 诗词 + 一键换一张）",
                                    "拾光足迹地图（热力 + 轨迹 + 照片气泡）"
                            }, (dialog, which) -> {
                                boolean requested = which == 0
                                        ? MemoryCardWidgetProvider.requestPin(MainActivity.this)
                                        : PhotoWidgetProvider.requestPin(MainActivity.this);
                                if (!requested) {
                                    nativeEvent("album-widget-status", JSONObject.quote("长按手机桌面空白处，在小组件中找到「拾光回忆卡片」或「拾光足迹」。"));
                                }
                            })
                            .setNegativeButton("取消", null)
                            .show();
                }
                String exportPrefix = LOCAL + current.path + "authorize-export/";
                if (url.startsWith(exportPrefix)) {
                    JSONObject authorization = posterExport.authorize(url.substring(exportPrefix.length()));
                    if (authorization != null) {
                        nativeEvent("album-export-authorized", authorization.toString());
                    }
                }
                if (url.equals(LOCAL + current.path + "settings")) {
                    startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.parse("package:" + getPackageName())));
                }
            }
            return true;
        }

        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            String url = uri.toString();
            Session active = session;
            if (active == null || !"GET".equals(request.getMethod())) return failure(403);
            try {
                if (request.isForMainFrame()) {
                    if (!url.equals(LOCAL + "/")) return failure(403);
                    String html = new String(webAsset("index.html"), StandardCharsets.UTF_8);
                    return response("text/html", bytes(html.replace("__DEVICE_PATH__", active.path)
                            .replace("__DEVICE_PLATFORM__", "android")
                            .replace("__COLOR_SCHEME__", systemTheme())), MAIN_CSP);
                }
                if (url.startsWith(LOCAL + active.path)) {
                    String route = url.substring((LOCAL + active.path).length());
                    if (cacheResetting) return failure(403);
                    WebResourceResponse result = media(active, route, request.getRequestHeaders());
                    return !cacheResetting && active == session && active.permissions == permissionState() ? result : failure(403);
                }
                if (url.equals(LOCAL + "/world-countries.geojson")) {
                    return response("application/geo+json", asset("world-countries.geojson"), null);
                }
                if (url.equals(LOCAL + "/poster-water.geojson")) {
                    return response("application/geo+json", asset("poster-water.geojson"), null);
                }
                if (url.equals(LOCAL + "/" + TrailAvatar.BABY_GIF)) {
                    return response("image/gif", asset(TrailAvatar.BABY_GIF), null);
                }
                if (url.startsWith(LOCAL + "/demo-photos/")) {
                    String path = url.substring(LOCAL.length() + 1);
                    if (!path.matches("demo-photos/[a-z-]+\\.webp")) return failure(404);
                    return response("image/webp", asset(path), null);
                }
                if (url.startsWith(LOCAL + "/app-icons/")) {
                    String path = url.substring(LOCAL.length() + 1);
                    if (!path.matches("app-icons/[a-z-]+\\.webp")) return failure(404);
                    return response("image/webp", asset(path), null);
                }
                if (url.startsWith(LOCAL + "/assets/")) {
                    String path = url.substring(LOCAL.length() + 1);
                    if (path.equals("assets/festival-serif.otf") || path.equals("assets/festival-serif-hant.otf")) {
                        return response("font/otf", asset(path), null);
                    }
                    if (path.matches("assets/memory-poetry-[A-Za-z0-9_-]+\\.json")) {
                        return response("application/json", openBundledAssetWithFallback(path, "memory-poetry-", ".json"), null);
                    }
                    if (path.matches("assets/memory-serif-[A-Za-z0-9_-]+\\.woff")) {
                        return response("font/woff", openBundledAssetWithFallback(path, "memory-serif-", ".woff"), null);
                    }
                    if (path.matches("assets/verse-serif-[A-Za-z0-9_-]+\\.woff2")) {
                        return response("font/woff2", openBundledAssetWithFallback(path, "verse-serif-", ".woff2"), null);
                    }
                    if (!path.matches("assets/[A-Za-z0-9_.-]+\\.(js|css)")) return failure(404);
                    return response(path.endsWith(".js") ? "text/javascript" : "text/css", webAsset(path), null);
                }
                return failure(403);
            } catch (SecurityException e) { return failure(403); }
            catch (Exception e) { return failure(500); }
        }
    }

    void trailBasemapWaiting(boolean waiting) {
        if (replayRecorder != null) replayRecorder.setMapLoading(waiting);
    }

    private void replayStatus(long id, String status, String message) {
        try {
            nativeEvent("album-replay-video", new JSONObject().put("id", id).put("status", status)
                    .put("message", message).toString());
        } catch (Exception ignored) { }
    }

    public final class ReplayControls {
        private boolean valid(String path) {
            Session current = session;
            return current != null && current.path.equals(path) && !cacheResetting
                    && current.permissions == permissionState() && (LOCAL + "/").equals(browser.getUrl());
        }

        @android.webkit.JavascriptInterface public void update(String path, long id, long sequence, String state) {
            runOnUiThread(() -> {
                if (!valid(path) || sequence <= replaySequence) return;
                replaySequence = sequence;
                replayRecorder.update(id, state);
            });
        }

        @android.webkit.JavascriptInterface public void exportMovie(String path, long id, String action) {
            runOnUiThread(() -> {
                File movie = valid(path) && activityResumed && hasWindowFocus() ? replayRecorder.movie(id) : null;
                if (movie == null) nativeEvent("album-export-result", PosterExportBridge.result("replay-" + id,
                        action, "error", "回放视频已失效，请重新播放", null));
                else posterExport.exportReplay(id, movie, action);
            });
        }
    }

    public final class ItemFootprintBridge {
        private boolean validOnUi(String path) {
            Session current = session;
            return current != null && current.path.equals(path) && !cacheResetting
                    && (LOCAL + "/").equals(browser.getUrl());
        }

        private void reply(String requestId, boolean ok, Object dataOrError) {
            try {
                JSONObject env = new JSONObject()
                        .put("requestId", requestId)
                        .put("ok", ok);
                if (ok) env.put("data", dataOrError == null ? JSONObject.NULL : dataOrError);
                else env.put("error", dataOrError == null ? "操作失败" : dataOrError.toString());
                nativeEvent("item-footprint-rpc", env.toString());
            } catch (Exception ignored) { }
        }

        @android.webkit.JavascriptInterface public void invoke(String path, String requestId, String action, String payloadJson) {
            runOnUiThread(() -> {
                if (!validOnUi(path)) {
                    reply(requestId, false, "页面会话已失效，请重试");
                    return;
                }
                final Session active = session;
                if ("pickSystemPhotos".equals(action)) {
                    boolean persistable = false;
                    try {
                        if (payloadJson != null && !payloadJson.isEmpty()) {
                            persistable = new JSONObject(payloadJson).optBoolean("persistableDocs", false);
                        }
                    } catch (Exception ignored) { }
                    chooseItemFootprintPhotos(persistable);
                    reply(requestId, true, new JSONObject());
                    return;
                }
                final ItemFootprintEngine engine = itemFootprintLocked();
                engine.rpcExecutor().execute(() -> {
                    try {
                        JSONObject payload = (payloadJson != null && !payloadJson.isEmpty())
                                ? new JSONObject(payloadJson) : new JSONObject();
                        JSONObject result;
                        if ("workspace".equals(action)) {
                            result = engine.getWorkspaceState();
                        } else if ("addAlbumPhotos".equals(action)) {
                            JSONArray ids = payload.optJSONArray("photoIds");
                            if (ids == null) ids = new JSONArray();
                            result = engine.addAlbumPhotos(active != null ? active.library : null,
                                    ids, payload.optBoolean("enqueue", true));
                        } else if ("ensureAlbumPhoto".equals(action)) {
                            result = engine.ensureAlbumPhoto(active != null ? active.library : null,
                                    payload.getString("photoId"));
                        } else if ("revalidate".equals(action)) {
                            result = engine.revalidatePhotos();
                        } else if ("startScan".equals(action)) {
                            result = engine.startScan(payload.optBoolean("autoPose", true),
                                    payload.optBoolean("includeNeedsInput", false));
                        } else if ("pauseScan".equals(action)) {
                            result = engine.pauseScan(payload.optString("reason", "已手动暂停"));
                        } else if ("resumeScan".equals(action)) {
                            result = engine.resumeScan();
                        } else if ("cancelScan".equals(action)) {
                            result = engine.cancelScan();
                        } else if ("detectRegions".equals(action)) {
                            result = engine.detectRegionsForPhoto(payload.getString("photoId"));
                        } else if ("saveManualRegion".equals(action)) {
                            JSONObject box = payload.getJSONObject("box");
                            result = engine.saveManualRegion(
                                    payload.getString("photoId"),
                                    payload.optString("regionId", ""),
                                    (float) box.getDouble("left"),
                                    (float) box.getDouble("top"),
                                    (float) box.getDouble("right"),
                                    (float) box.getDouble("bottom"),
                                    payload.optString("personTag", "unknown"),
                                    payload.optString("category", "upper_garment"));
                        } else if ("deleteRegion".equals(action)) {
                            result = engine.deleteRegion(payload.getString("regionId"));
                        } else if ("setRegionPersonTag".equals(action)) {
                            result = engine.setRegionPersonTag(
                                    payload.getString("regionId"),
                                    payload.getString("personTag"));
                        } else if ("search".equals(action)) {
                            result = engine.search(
                                    payload.getString("queryRegionId"),
                                    payload.optString("itemId", ""),
                                    payload.optString("scoringMode", "visual_color"),
                                    payload.optString("personFilter", "all"),
                                    payload.optBoolean("excludeSameDate", false));
                        } else if ("createItem".equals(action)) {
                            result = engine.createItem(
                                    payload.getString("name"),
                                    payload.optString("initialRegionId", ""));
                        } else if ("renameItem".equals(action)) {
                            result = engine.renameItem(
                                    payload.getString("itemId"),
                                    payload.getString("name"));
                        } else if ("deleteItem".equals(action)) {
                            result = engine.deleteItem(payload.getString("itemId"));
                        } else if ("setDecision".equals(action)) {
                            result = engine.setDecision(
                                    payload.getString("itemId"),
                                    payload.getString("regionId"),
                                    payload.getString("decision"));
                        } else if ("undoDecision".equals(action)) {
                            result = engine.undoDecision(
                                    payload.getString("itemId"),
                                    payload.getString("regionId"));
                        } else if ("setItemCover".equals(action)) {
                            result = engine.setItemCover(
                                    payload.getString("itemId"),
                                    payload.getString("regionId"));
                        } else if ("getItemDetail".equals(action)) {
                            result = engine.getItemDetail(payload.getString("itemId"));
                        } else if ("diagnostics".equals(action)) {
                            result = engine.diagnosticsJson();
                        } else if ("runBenchmark".equals(action)) {
                            result = engine.runSpeedBenchmark(
                                    payload.optInt("vectorCount", 3000),
                                    payload.optInt("runs", 30));
                        } else if ("clearAll".equals(action)) {
                            result = engine.clearAllData();
                        } else if ("overview".equals(action)) {
                            result = engine.people().overviewJson();
                        } else if ("importAlbumScope".equals(action)) {
                            result = engine.people().importAlbumScope(
                                    active != null ? active.library : null,
                                    payload.optInt("limit", 0),
                                    payload.optBoolean("autoStart", true));
                        } else if ("startFaceScan".equals(action)) {
                            result = engine.people().startFaceScan();
                        } else if ("pauseFaceScan".equals(action)) {
                            result = engine.people().pauseFaceScan(payload.optString("reason", "已暂停扫描"));
                        } else if ("cancelFaceScan".equals(action)) {
                            result = engine.people().cancelFaceScan();
                        } else if ("listPeople".equals(action)) {
                            result = engine.people().listPeopleJson(payload.optBoolean("includeIgnored", true));
                        } else if ("getPersonDetail".equals(action)) {
                            result = engine.people().getPersonDetailJson(
                                    payload.getString("clusterId"),
                                    payload.optInt("offset", 0),
                                    payload.optInt("limit", 60));
                        } else if ("updatePerson".equals(action)) {
                            result = engine.people().updatePersonJson(
                                    payload.getString("clusterId"),
                                    payload.has("name") && !payload.isNull("name") ? payload.getString("name") : null,
                                    payload.has("isMe") && !payload.isNull("isMe") ? payload.getBoolean("isMe") : null,
                                    payload.has("isIgnored") && !payload.isNull("isIgnored") ? payload.getBoolean("isIgnored") : null,
                                    payload.has("isPinned") && !payload.isNull("isPinned") ? payload.getBoolean("isPinned") : null,
                                    payload.has("coverFaceId") && !payload.isNull("coverFaceId") ? payload.getString("coverFaceId") : null);
                        } else if ("mergePeople".equals(action)) {
                            result = engine.people().mergePeopleJson(
                                    payload.getString("sourceClusterId"),
                                    payload.getString("targetClusterId"));
                        } else if ("batchIgnorePeople".equals(action)) {
                            JSONArray arr = payload.getJSONArray("clusterIds");
                            java.util.List<String> ids = new java.util.ArrayList<String>(arr.length());
                            for (int i = 0; i < arr.length(); i++) ids.add(arr.getString(i));
                            result = engine.people().batchIgnorePeopleJson(ids, payload.optBoolean("isIgnored", true));
                        } else if ("batchMergePeople".equals(action)) {
                            JSONArray arr = payload.getJSONArray("clusterIds");
                            java.util.List<String> ids = new java.util.ArrayList<String>(arr.length());
                            for (int i = 0; i < arr.length(); i++) ids.add(arr.getString(i));
                            result = engine.people().batchMergePeopleJson(ids, payload.getString("targetClusterId"));
                        } else if ("reassignFaces".equals(action)) {
                            JSONArray arr = payload.getJSONArray("faceIds");
                            java.util.List<String> ids = new java.util.ArrayList<String>(arr.length());
                            for (int i = 0; i < arr.length(); i++) ids.add(arr.getString(i));
                            result = engine.people().reassignFacesJson(ids, payload.getString("targetClusterId"));
                        } else if ("excludeFaces".equals(action)) {
                            JSONArray arr = payload.getJSONArray("faceIds");
                            java.util.List<String> ids = new java.util.ArrayList<String>(arr.length());
                            for (int i = 0; i < arr.length(); i++) ids.add(arr.getString(i));
                            result = engine.people().excludeFacesJson(ids);
                        } else if ("restoreFaces".equals(action)) {
                            JSONArray arr = payload.getJSONArray("faceIds");
                            java.util.List<String> ids = new java.util.ArrayList<String>(arr.length());
                            for (int i = 0; i < arr.length(); i++) ids.add(arr.getString(i));
                            result = engine.people().restoreFacesJson(ids, payload.getString("clusterId"));
                        } else if ("reclusterPeople".equals(action)) {
                            result = engine.people().reclusterPeopleJson();
                        } else if ("startWardrobeExtract".equals(action)) {
                            result = engine.people().startWardrobeExtract(payload.getString("clusterId"));
                        } else if ("reextractWardrobe".equals(action)) {
                            result = engine.people().reextractWardrobeJson(payload.getString("clusterId"));
                        } else if ("deleteCutout".equals(action)) {
                            result = engine.people().deleteCutoutJson(payload.getString("regionId"));
                        } else if ("magicEraseCutout".equals(action)) {
                            result = engine.people().magicEraseCutoutJson(
                                    payload.getString("regionId"),
                                    payload.getJSONArray("strokes"),
                                    payload.optBoolean("transparentMode", false));
                        } else if ("restoreCutoutOriginal".equals(action)) {
                            result = engine.people().restoreCutoutOriginalJson(payload.getString("regionId"));
                        } else if ("stopWardrobeExtract".equals(action)) {
                            result = engine.people().stopWardrobeExtract();
                        } else if ("listWardrobe".equals(action)) {
                            result = engine.people().listWardrobeJson(
                                    payload.optString("clusterId", "all"),
                                    payload.optString("category", "all"),
                                    payload.optInt("offset", 0),
                                    payload.optInt("limit", 80));
                        } else if ("detectTryOnAnchors".equals(action)) {
                            result = engine.people().detectTryOnAnchorsJson(
                                    payload.getString("photoId"),
                                    payload.optString("clusterId", ""));
                        } else if ("saveTryOnOutfit".equals(action)) {
                            result = engine.people().saveTryOnOutfitJson(
                                    payload.optString("name", "我的穿搭"),
                                    payload.optString("basePhotoId", ""),
                                    payload.optString("mode", "tryon"),
                                    payload.optString("layersJson", "[]"),
                                    payload.getString("pngBase64"));
                        } else if ("listTryOnOutfits".equals(action)) {
                            result = engine.people().listTryOnOutfitsJson();
                        } else if ("deleteTryOnOutfit".equals(action)) {
                            result = engine.people().deleteTryOnOutfitJson(payload.getString("outfitId"));
                        } else {
                            reply(requestId, false, "未知操作：" + action);
                            return;
                        }
                        reply(requestId, true, result);
                    } catch (Throwable err) {
                        String msg = err.getMessage() != null ? err.getMessage() : err.getClass().getSimpleName();
                        reply(requestId, false, msg);
                    }
                });
            });
        }
    }

    void nativeEvent(String name, String detailJson) {
        runOnUiThread(() -> {
            if (session != null && (LOCAL + "/").equals(browser.getUrl())) {
                browser.evaluateJavascript("window.dispatchEvent(new CustomEvent(" + JSONObject.quote(name)
                        + ",{detail:" + detailJson + "}))", null);
            }
        });
    }

    private void sharePoster(String id, File file, String mime, String name, long generation) {
        runOnUiThread(() -> {
            if (session == null || isFinishing() || isDestroyed()) {
                file.delete();
                return;
            }
            if (!posterExport.isCurrentGeneration(generation)) {
                file.delete();
                nativeEvent("album-export-result", PosterExportBridge.result(id, "share", "error",
                        "页面状态已变化，请重新点击分享", null));
                return;
            }
            if (!activityResumed || !hasWindowFocus()) {
                file.delete();
                nativeEvent("album-export-result", PosterExportBridge.result(id, "share", "error",
                        "应用已离开前台，请返回后重新点击分享", null));
                return;
            }
            Uri uri = null;
            try {
                uri = PosterExportProvider.register(this, getPackageName() + ".exports",
                        file, mime, name);
                Intent send = new Intent(Intent.ACTION_SEND).setType(mime)
                        .putExtra(Intent.EXTRA_STREAM, uri)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                send.setClipData(ClipData.newRawUri(name, uri));
                Intent chooser = Intent.createChooser(send, mime.startsWith("video/") ? "分享拾光视频" : "分享拾光海报");
                chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startActivity(chooser);
                nativeEvent("album-export-result", PosterExportBridge.result(id, "share", "success",
                        "已打开系统分享面板", null));
            } catch (IOException failure) {
                file.delete();
                nativeEvent("album-export-result", PosterExportBridge.result(id, "share", "error",
                        "无法准备分享文件，请重试", null));
            } catch (ActivityNotFoundException | SecurityException failure) {
                file.delete();
                if (uri != null) PosterExportProvider.discard(this, uri);
                nativeEvent("album-export-result", PosterExportBridge.result(id, "share", "error",
                        "系统中没有可用的分享应用", null));
            } catch (RuntimeException failure) {
                file.delete();
                if (uri != null) PosterExportProvider.discard(this, uri);
                nativeEvent("album-export-result", PosterExportBridge.result(id, "share", "error",
                        "无法打开系统分享面板", null));
            }
        });
    }

    private void confirmLocationCacheReset(Session expected, boolean rebuild) {
        if (expected != session || cacheResetting || cacheResetDialog != null || isFinishing() || isDestroyed()) return;
        if (photoTrash.active()) {
            cacheStatusEvent("error", "请先完成系统照片删除确认");
            return;
        }
        String action = rebuild ? "清理并重建" : "清理";
        cacheResetDialog = new AlertDialog.Builder(this)
                .setTitle(action + "位置索引？")
                .setMessage("只会清理拾光保存在本机的位置索引，不会删除原图、地图 Key 或足迹头像。"
                        + (rebuild ? "完成后会重新读取相册位置。" : "需要时可稍后重新建立。"))
                .setNegativeButton("取消", (dialog, which) -> {
                    cacheResetDialog = null;
                    cacheStatusEvent("cancelled", null);
                })
                .setPositiveButton(action, (dialog, which) -> {
                    cacheResetDialog = null;
                    beginLocationCacheReset(expected, rebuild);
                })
                .create();
        cacheResetDialog.setOnCancelListener(dialog -> {
            cacheResetDialog = null;
            cacheStatusEvent("cancelled", null);
        });
        cacheResetDialog.show();
    }

    private synchronized void beginLocationCacheReset(Session expected, boolean rebuild) {
        if (expected != session || cacheResetting) {
            cacheStatusEvent("cancelled", null);
            return;
        }
        synchronized (this) {
            cacheResetting = true;
            PhotoWidgetProvider.clearPlaceOptions(this);
        }
        PhotoWidgetProvider.invalidateSnapshots(this);
        PhotoBackfillJobService.cancel(this, false);
        replayRecorder.reset();
        cacheStatusEvent("working", rebuild ? "正在清理并重建位置索引" : "正在清理位置索引");
        expected.library.retire();
        photoAddressLookup.cancel();
        if (roadNetwork != null) roadNetwork.resetRoutes();
        nativeMap.close();
        googleMap.close();
        locationCache.clearAsync(success -> UI.post(
                () -> finishLocationCacheReset(expected, rebuild, success)));
    }

    private synchronized void finishLocationCacheReset(Session expected, boolean rebuild, boolean success) {
        if (expected != session || session == null) return;
        Session fresh = new Session();
        session = fresh;
        if ((expected.permissions & 4) != 0 && (fresh.permissions & 4) == 0) photoAddressLookup.clear();
        cacheResetting = false;
        libraryChanged = false;
        watchImages();
        if (success) {
            PhotoWidgetProvider.refreshAll(this);
            try {
                nativeEvent("album-cache-reset", new JSONObject()
                        .put("path", fresh.path).put("rebuild", rebuild).toString());
            } catch (Exception encodingFailure) {
                browser.evaluateJavascript("window.dispatchEvent(new CustomEvent('album-access',{detail:'"
                        + fresh.path + "'}))", null);
                cacheStatusEvent("error", "位置索引已清理，但页面状态恢复失败");
            }
        } else {
            browser.evaluateJavascript("window.dispatchEvent(new CustomEvent('album-access',{detail:'"
                    + fresh.path + "'}))", null);
            cacheStatusEvent("error", "位置索引清理失败，已恢复相册访问");
        }
    }

    private void cacheStatusEvent(String status, String message) {
        try {
            JSONObject detail = new JSONObject().put("status", status);
            if (message != null) detail.put("message", message);
            nativeEvent("album-cache-status", detail.toString());
        } catch (Exception ignored) {
            // All values are fixed local strings and cannot fail JSON encoding in practice.
        }
    }

    void recordMapException(Throwable error) {
        if (error == null) return;
        String message = error.getMessage();
        Matcher match = MAP_ERROR.matcher(message == null ? "" : message);
        recordMapFailure("原生 SDK · " + error.getClass().getSimpleName() + (match.find() ? " · " + match.group() : ""));
    }

    Bitmap mapThumbnail(String id, String sample, boolean wide) throws Exception {
        byte[] image;
        if (id.matches("demo-[0-9]{2}") && sample.matches("(kyoto-(temple|street)|fuji-(lake|town)|tokyo-(night|street))")) {
            image = asset("demo-photos/" + sample + ".webp");
        } else {
            Session active = session;
            if (active == null || (active.permissions & 3) == 0 || active.permissions != permissionState()
                    || !DeviceLibrary.isPhotoId(id)) return null;
            image = wide ? active.library.image(id, true, 768) : active.library.image(id, false);
            if (active != session || active.permissions != permissionState()) return null;
        }
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inSampleSize = wide ? 1 : 2;
        Bitmap decoded = BitmapFactory.decodeByteArray(image, 0, image.length, options);
        return DeviceLibrary.isVideoId(id) ? drawVideoPlayBadge(decoded) : decoded;
    }

    private android.content.SharedPreferences mapPrefs() {
        return getSharedPreferences("shiguang-map", MODE_PRIVATE);
    }

    String activeMapProvider() {
        if (offlineOnlyBuild) return "offline";
        String saved = mapPrefs().getString("map-provider", "");
        if ("google".equals(saved)) return googleMap.hasKey() ? "google" : "offline";
        if ("amap".equals(saved)) return nativeMap.hasKey() ? "amap" : "offline";
        if ("offline".equals(saved)) return "offline";
        // Backward compatibility with legacy prefer-online preference.
        if (nativeMap.onlinePreferred()) return "amap";
        if (googleMap.hasKey()) return "google";
        return "offline";
    }

    private boolean usingGoogleMap() {
        return "google".equals(activeMapProvider());
    }

    boolean setMapProviderPreference(String provider) {
        if ("offline".equals(provider) || offlineOnlyBuild) {
            mapPrefs().edit().putString("map-provider", "offline").apply();
            nativeMap.preferOnline(false);
            nativeMap.close();
            googleMap.close();
            return "offline".equals(provider);
        }
        if ("amap".equals(provider)) {
            if (!nativeMap.hasKey()) return false;
            googleMap.close();
            mapPrefs().edit().putString("map-provider", "amap").apply();
            nativeMap.preferOnline(true);
            return true;
        }
        if ("google".equals(provider)) {
            if (!googleMap.hasKey()) return false;
            nativeMap.close();
            mapPrefs().edit().putString("map-provider", "google").apply();
            return true;
        }
        if ("online".equals(provider)) {
            if (googleMap.hasKey() && "google".equals(mapPrefs().getString("map-provider", ""))) {
                return setMapProviderPreference("google");
            }
            if (nativeMap.hasKey()) return setMapProviderPreference("amap");
            if (googleMap.hasKey()) return setMapProviderPreference("google");
            return false;
        }
        return false;
    }

    void onAmapKeyChanged(boolean configured) {
        if (configured) {
            setMapProviderPreference("amap");
        } else if ("amap".equals(mapPrefs().getString("map-provider", ""))) {
            setMapProviderPreference(googleMap.hasKey() ? "google" : "offline");
        }
        nativeEvent("album-map-config", (nativeMap.hasKey() || googleMap.hasKey()) ? "true" : "false");
    }

    void onGoogleMapKeyChanged(boolean configured) {
        if (configured) {
            setMapProviderPreference("google");
        } else if ("google".equals(mapPrefs().getString("map-provider", ""))) {
            setMapProviderPreference(nativeMap.hasKey() ? "amap" : "offline");
        }
        nativeEvent("album-map-config", (nativeMap.hasKey() || googleMap.hasKey()) ? "true" : "false");
    }

    private void mapCommand(Session active, String encoded) throws Exception {
        if (encoded.length() > 32000) throw new IllegalArgumentException("Invalid map command");
        JSONObject command = new JSONObject(new String(Base64.decode(encoded, Base64.URL_SAFE), StandardCharsets.UTF_8));
        runOnUiThread(() -> {
            if (cacheResetting || active != session || !((LOCAL + "/").equals(browser.getUrl()))) return;
            long instance = command.optLong("instance");
            long sequence = command.optLong("sequence");
            String type = command.optString("type");
            if ("close".equals(type)) {
                nativeMap.close(instance, sequence);
                googleMap.close(instance, sequence);
                return;
            }
            if ("hide".equals(type)) {
                nativeMap.hide(instance, sequence);
                googleMap.hide(instance, sequence);
                return;
            }
            if (usingGoogleMap()) {
                nativeMap.close();
                switch (type) {
                    case "show":
                        int left = Math.max(0, command.optInt("left"));
                        int top = Math.max(0, command.optInt("top"));
                        int width = Math.min(browser.getWidth() - left, command.optInt("width"));
                        int height = Math.min(browser.getHeight() - top, command.optInt("height"));
                        if (width > 0 && height > 0) googleMap.show(left, top, width, height, instance, sequence,
                                command.optJSONObject("privacyCover"), command.optString("mapStyle", null));
                        break;
                    case "photos": googleMap.update(command); break;
                    case "heat": googleMap.updateHeat(command); break;
                    case "place-search": googleMap.searchPlace(command); break;
                    case "place-search-cancel": googleMap.cancelPlaceSearch(instance, sequence); break;
                    case "place-target": googleMap.showPlace(command); break;
                    case "trail": googleMap.updateTrail(command); break;
                    case "trail-context": googleMap.updateTrailContext(command); break;
                    case "trail-style": googleMap.updateTrailStyle(command); break;
                    case "map-style": googleMap.updateMapStyle(command); break;
                    case "map-elements": googleMap.updateMapElements(command); break;
                    case "bubble-style": googleMap.updateBubbleStyle(command); break;
                    case "locate": googleMap.locate(instance); break;
                    case "device-position": googleMap.showDevicePosition(command); break;
                    default: break;
                }
                return;
            }
            googleMap.close();
            switch (type) {
                case "show":
                    int left = Math.max(0, command.optInt("left"));
                    int top = Math.max(0, command.optInt("top"));
                    int width = Math.min(browser.getWidth() - left, command.optInt("width"));
                    int height = Math.min(browser.getHeight() - top, command.optInt("height"));
                    if (width > 0 && height > 0) nativeMap.show(left, top, width, height, instance, sequence,
                            command.optJSONObject("privacyCover"), command.optString("mapStyle", null));
                    break;
                case "photos": nativeMap.update(command); break;
                case "heat": nativeMap.updateHeat(command); break;
                case "place-search": nativeMap.searchPlace(command); break;
                case "place-search-cancel": nativeMap.cancelPlaceSearch(instance, sequence); break;
                case "place-target": nativeMap.showPlace(command); break;
                case "trail": nativeMap.updateTrail(command); break;
                case "trail-context": nativeMap.updateTrailContext(command); break;
                case "trail-style": nativeMap.updateTrailStyle(command); break;
                case "map-style": nativeMap.updateMapStyle(command); break;
                case "bubble-style": nativeMap.updateBubbleStyle(command); break;
                case "locate": nativeMap.locate(instance); break;
                case "device-position": nativeMap.showDevicePosition(command); break;
                default: break;
            }
        });
    }

    void hapticTrailMove(double distanceMeters, int durationMs, String kind) {
        if (haptics != null) haptics.playTrailMove(distanceMeters, durationMs, kind);
    }

    void hapticTrailCancel() {
        if (haptics != null) haptics.cancelTrail();
    }

    void recordMapFailure(String message) {
        synchronized (mapFailures) {
            long elapsed = SystemClock.elapsedRealtime() - startedAt;
            MapFailure failure = mapFailures.remove(message);
            if (failure == null) failure = new MapFailure(elapsed);
            else {
                failure.lastAt = elapsed;
                failure.count++;
            }
            mapFailures.put(message, failure);
            if (mapFailures.size() > 40) mapFailures.remove(mapFailures.keySet().iterator().next());
        }
    }

    private JSONArray mapLog() {
        JSONArray log = new JSONArray();
        long baseTime = System.currentTimeMillis() - (SystemClock.elapsedRealtime() - startedAt);
        android.content.pm.PackageInfo webViewPackage = WebView.getCurrentWebViewPackage();
        String webViewVersion = webViewPackage == null ? null : webViewPackage.versionName;
        String androidVersion = "Android API " + Build.VERSION.SDK_INT;
        if (webViewVersion != null && webViewVersion.matches("[0-9.]{1,32}")) {
            androidVersion += " · WebView " + webViewVersion;
        }
        log.put(new JSONArray().put(baseTime).put(androidVersion));
        synchronized (mapFailures) {
            for (Map.Entry<String, MapFailure> entry : mapFailures.entrySet()) {
                MapFailure failure = entry.getValue();
                String message = entry.getKey();
                if (failure.count > 1) {
                    message += " · 共 " + failure.count + " 次，跨 " + (failure.lastAt - failure.firstAt) + " ms";
                }
                log.put(new JSONArray().put(baseTime + failure.lastAt).put(message));
            }
        }
        return log;
    }

    private synchronized WebResourceResponse roadMedia(Session active, String route) throws Exception {
        if (active != session || cacheResetting || active.permissions != permissionState()) return failure(403);
        OfflineRoadNetwork roads = roadNetworkLocked(true);
        if (roads == null) {
            if (route.equals("road-status")) {
                return json(new JSONObject().put("tiles", new JSONArray())
                        .put("cache", new JSONObject().put("count", 0).put("bytes", 0))
                        .put("jobs", new JSONArray()).put("revision", "unavailable")
                        .put("available", false).put("message", roadNetworkMessage()).toString());
            }
            long id = 0L;
            if (route.startsWith("road-route-status/")) {
                try { id = positiveLong(route.substring("road-route-status/".length())); }
                catch (IllegalArgumentException invalid) { return failure(400); }
            } else if (route.startsWith("road-route/")) {
                try {
                    String encoded = route.substring("road-route/".length());
                    JSONObject payload = new JSONObject(new String(
                            Base64.decode(encoded, Base64.URL_SAFE | Base64.NO_WRAP), StandardCharsets.UTF_8));
                    id = positiveLong(Long.toString(payload.optLong("id")));
                } catch (Exception invalid) { return failure(400); }
            }
            if (route.startsWith("road-route")) {
                return json(new JSONObject().put("id", id).put("status", "unavailable")
                        .put("message", roadNetworkMessage()).toString());
            }
            return failure(503);
        }
        if (route.equals("road-status")) return json(roads.status().toString());
        if (route.startsWith("road-download/")) {
            String tile = route.substring("road-download/".length());
            try { roads.download(tile); }
            catch (IllegalArgumentException invalid) { return failure(400); }
            return json("{}");
        }
        if (route.startsWith("road-cancel/")) {
            String tile = route.substring("road-cancel/".length());
            try { roads.cancelDownload(tile); }
            catch (IllegalArgumentException invalid) { return failure(400); }
            return json("{}");
        }
        if (route.startsWith("road-delete/")) {
            String tile = route.substring("road-delete/".length());
            try { return json(new JSONObject().put("deleted", roads.delete(tile)).toString()); }
            catch (IllegalArgumentException invalid) { return failure(400); }
        }
        if (route.equals("road-clear-cache")) {
            roads.clearCache();
            return json("{}");
        }
        if (route.startsWith("road-route-cancel/")) {
            try { roads.cancelRoute(positiveLong(route.substring("road-route-cancel/".length()))); }
            catch (IllegalArgumentException invalid) { return failure(400); }
            return json("{}");
        }
        if (route.startsWith("road-route-status/")) {
            try { return json(roads.routeStatus(positiveLong(
                    route.substring("road-route-status/".length()))).toString()); }
            catch (IllegalArgumentException invalid) { return failure(400); }
        }
        if (route.startsWith("road-cached/")) {
            String encoded = route.substring("road-cached/".length());
            if (encoded.isEmpty() || encoded.length() > 12_000 || !encoded.matches("[A-Za-z0-9_-]+={0,2}")) return failure(400);
            try {
                byte[] decoded = Base64.decode(encoded, Base64.URL_SAFE | Base64.NO_WRAP);
                return json(roads.cachedRoutes(new JSONObject(new String(decoded, StandardCharsets.UTF_8))).toString());
            } catch (IllegalArgumentException | org.json.JSONException invalid) { return failure(400); }
        }
        if (route.startsWith("road-route/")) {
            String encoded = route.substring("road-route/".length());
            if (encoded.isEmpty() || encoded.length() > 4096 || !encoded.matches("[A-Za-z0-9_-]+={0,2}")) {
                return failure(400);
            }
            try {
                byte[] decoded = Base64.decode(encoded, Base64.URL_SAFE | Base64.NO_WRAP);
                return json(roads.submitRoute(new JSONObject(
                        new String(decoded, StandardCharsets.UTF_8))).toString());
            } catch (IllegalArgumentException | org.json.JSONException invalid) {
                return failure(400);
            }
        }
        return failure(404);
    }

    private WebResourceResponse itemFootprintMedia(Session active, String route) throws Exception {
        if (active != session || cacheResetting) return failure(403);
        ItemFootprintEngine engine = itemFootprintLocked();
        if (route.startsWith("item-footprint/thumb/")) {
            String photoId = route.substring("item-footprint/thumb/".length());
            int q = photoId.indexOf('?');
            if (q >= 0) photoId = photoId.substring(0, q);
            if (photoId.isEmpty() || photoId.length() > 128) return failure(400);
            byte[] jpeg = engine.photoImageBytes(photoId, false);
            return jpeg == null ? failure(404) : response("image/jpeg", jpeg, null);
        }
        if (route.startsWith("item-footprint/photo/")) {
            String photoId = route.substring("item-footprint/photo/".length());
            int q = photoId.indexOf('?');
            if (q >= 0) photoId = photoId.substring(0, q);
            if (photoId.isEmpty() || photoId.length() > 128) return failure(400);
            byte[] jpeg = engine.photoImageBytes(photoId, true);
            return jpeg == null ? failure(404) : response("image/jpeg", jpeg, null);
        }
        if (route.startsWith("item-footprint/crop/")) {
            String regionId = route.substring("item-footprint/crop/".length());
            int q = regionId.indexOf('?');
            if (q >= 0) regionId = regionId.substring(0, q);
            if (regionId.isEmpty() || regionId.length() > 128) return failure(400);
            byte[] jpeg = engine.regionCropBytes(regionId);
            return jpeg == null ? failure(404) : response("image/jpeg", jpeg, null);
        }
        if (route.startsWith("item-footprint/face/")) {
            String faceId = route.substring("item-footprint/face/".length());
            int q = faceId.indexOf('?');
            if (q >= 0) faceId = faceId.substring(0, q);
            if (faceId.isEmpty() || faceId.length() > 128) return failure(400);
            byte[] jpeg = engine.people().faceAvatarBytes(faceId);
            return jpeg == null ? failure(404) : response("image/jpeg", jpeg, null);
        }
        if (route.startsWith("item-footprint/cutout/")) {
            String regionId = route.substring("item-footprint/cutout/".length());
            int q = regionId.indexOf('?');
            if (q >= 0) regionId = regionId.substring(0, q);
            if (regionId.isEmpty() || regionId.length() > 128) return failure(400);
            byte[] png = engine.people().cutoutPngBytes(regionId);
            return png == null ? failure(404) : response("image/png", png, null);
        }
        if (route.startsWith("item-footprint/outfit/")) {
            String outfitId = route.substring("item-footprint/outfit/".length());
            int q = outfitId.indexOf('?');
            if (q >= 0) outfitId = outfitId.substring(0, q);
            if (outfitId.isEmpty() || outfitId.length() > 128) return failure(400);
            byte[] png = engine.people().outfitPngBytes(outfitId);
            return png == null ? failure(404) : response("image/png", png, null);
        }
        return failure(404);
    }

    private WebResourceResponse media(Session active, String route, Map<String, String> requestHeaders) throws Exception {
        if (route.startsWith("ota-")) return otaMedia(route);
        if (route.startsWith("road-")) return roadMedia(active, route);
        if (route.startsWith("item-footprint/")) return itemFootprintMedia(active, route);
        if (route.equals("weather-status")) return json(weather.status().toString());
        if (route.equals("weather-log")) return json(weather.diagnostics().toString());
        if (route.startsWith("weather-request/")) {
            if (!weather.enabled() || (active.permissions & 4) == 0 || active.permissions != permissionState()) return failure(403);
            String encoded = route.substring("weather-request/".length());
            if (encoded.length() > 16000 || !encoded.matches("[A-Za-z0-9_-]+={0,2}")) return failure(400);
            JSONObject payload = new JSONObject(new String(Base64.decode(encoded, Base64.URL_SAFE | Base64.NO_WRAP), StandardCharsets.UTF_8));
            JSONArray items = payload.getJSONArray("items");
            if (items.length() > 32) return failure(400);
            java.util.List<PhotoWeatherStore.Request> requests = active.library.weatherRequests(items);
            if (active != session || active.permissions != permissionState() || !weather.enabled()) return failure(403);
            return json(weather.request(requests, payload.optBoolean("urgent"), payload.optBoolean("cacheOnly")).toString());
        }
        if (route.startsWith("birthday-year/")) {
            if (!BirthdayCalendar.enabled(this) || active.permissions == 0 || active.permissions != permissionState()) return failure(403);
            String year = route.substring("birthday-year/".length());
            if (!year.matches("[0-9]{4}")) return failure(400);
            return json(BirthdayCalendar.year(this, Integer.parseInt(year)).toString());
        }
        if (route.equals("widget-open")) {
            synchronized (this) {
                if (active != session || cacheResetting || active.permissions != permissionState() || active.permissions == 0) return failure(403);
                if (pendingWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID && pendingWidgetPhotoId == null) return json("null");
                JSONObject request = pendingWidgetId != AppWidgetManager.INVALID_APPWIDGET_ID
                        ? PhotoWidgetProvider.loadConfigPayload(this, pendingWidgetId)
                        : null;
                pendingWidgetId = AppWidgetManager.INVALID_APPWIDGET_ID;
                String photoId = pendingWidgetPhotoId;
                pendingWidgetPhotoId = null;
                if (request == null && photoId != null) {
                    request = new JSONObject();
                }
                if (request != null) {
                    request.put("autoplay", false);
                    if (photoId != null) request.put("photoId", photoId);
                }
                return json(request == null ? "null" : request.toString());
            }
        }
        if (route.equals("widget-refresh")) {
            PhotoWidgetProvider.refreshAll(this);
            if (usingGoogleMap()) googleMap.refreshWidgetBasemaps();
            else nativeMap.refreshWidgetBasemaps();
            return json("{}");
        }
        if (route.startsWith("widget-places/")) {
            String encoded = route.substring("widget-places/".length());
            if (encoded.length() > 32000) return failure(400);
            JSONArray places = new JSONArray(new String(Base64.decode(encoded, Base64.URL_SAFE), StandardCharsets.UTF_8));
            boolean changed;
            synchronized (this) {
                if (active != session || cacheResetting || (active.permissions & 6) != 6 || (permissionState() & 6) != 6) return failure(403);
                changed = PhotoWidgetProvider.savePlaceOptions(this, places);
            }
            if (changed) PhotoWidgetProvider.refreshAll(this);
            return json("{}");
        }
        if (route.equals("trail-avatar-status") || route.equals("privacy-cover-status")) {
            runOnUiThread(() -> {
                if (active != session) return;
                avatarUiReady = true;
                deliverAvatarChange();
            });
            return json(route.equals("trail-avatar-status") ? Boolean.toString(trailAvatar.exists()) : Long.toString(privacyCover.revision()));
        }
        if (route.equals("trail-avatar") || route.matches("trail-avatar\\?v=[0-9]+")) {
            if (!trailAvatar.exists()) return failure(404);
            byte[] image = trailAvatar.bytes();
            return response(TrailAvatar.isGif(image) ? "image/gif" : "image/jpeg", image, null);
        }
        if (route.matches("privacy-cover\\?v=[0-9]+")) {
            byte[] image = privacyCover.bytes(positiveLong(route.substring("privacy-cover?v=".length())));
            return image == null ? failure(404) : response("image/jpeg", image, null);
        }
        int access = permissionState();
        if (route.startsWith("poster-map-cancel/")) {
            if (access == 0 || active != session || active.permissions != access) return failure(403);
            String[] cancel = route.substring("poster-map-cancel/".length()).split("/", -1);
            if (cancel.length < 1 || cancel.length > 2) return failure(400);
            long generation;
            Long id;
            try {
                generation = positiveLong(cancel[0]);
                id = cancel.length == 2 ? positiveLong(cancel[1]) : null;
            } catch (IllegalArgumentException invalid) {
                return failure(400);
            }
            nativeMap.cancelPosterMap(generation, id);
            googleMap.cancelPosterMap(generation, id);
            return json("{}");
        }
        if (route.startsWith("poster-map-image/")) {
            if (access == 0 || active != session || active.permissions != access) return failure(403);
            String[] image = route.substring("poster-map-image/".length()).split("/", -1);
            if (image.length != 2) return failure(400);
            long imageGeneration;
            long imageId;
            try {
                imageGeneration = positiveLong(image[0]);
                imageId = positiveLong(image[1]);
            } catch (IllegalArgumentException invalid) {
                return failure(400);
            }
            byte[] data = usingGoogleMap()
                    ? googleMap.takePosterMapImage(imageGeneration, imageId)
                    : nativeMap.takePosterMapImage(imageGeneration, imageId);
            if (data == null) {
                data = usingGoogleMap()
                        ? nativeMap.takePosterMapImage(imageGeneration, imageId)
                        : googleMap.takePosterMapImage(imageGeneration, imageId);
            }
            if (data == null) return failure(404);
            if (active != session || active.permissions != permissionState()) return failure(403);
            return response("image/jpeg", data, null);
        }
        if (route.startsWith("poster-map-status/")) {
            if (access == 0 || active != session || active.permissions != access) return failure(403);
            String[] status = route.substring("poster-map-status/".length()).split("/", -1);
            if (status.length != 2) return failure(400);
            long statusGeneration;
            long statusId;
            try {
                statusGeneration = positiveLong(status[0]);
                statusId = positiveLong(status[1]);
            } catch (IllegalArgumentException invalid) {
                return failure(400);
            }
            try {
                PosterMapCapture.Result result = usingGoogleMap()
                        ? googleMap.posterMapStatus(statusGeneration, statusId)
                        : nativeMap.posterMapStatus(statusGeneration, statusId);
                if (result == null) return json("{\"pending\":true}");
                String imagePath = active.path + "poster-map-image/" + result.generation + "/" + result.id;
                return json(result.metadata(imagePath).toString());
            } catch (PosterMapCapture.Failure failed) {
                return failure(failed.status);
            }
        }
        if (route.startsWith("poster-map/")) {
            if (access == 0 || active != session || active.permissions != access) return failure(403);
            String encoded = route.substring("poster-map/".length());
            if (encoded.isEmpty() || encoded.length() > 64000 || !encoded.matches("[A-Za-z0-9_-]+={0,2}")) {
                return failure(400);
            }
            PosterMapCapture.Request posterRequest;
            try {
                posterRequest = PosterMapCapture.Request.parse(new JSONObject(new String(
                        Base64.decode(encoded, Base64.URL_SAFE), StandardCharsets.UTF_8)));
            } catch (PosterMapCapture.Failure invalid) {
                return failure(invalid.status);
            } catch (Exception invalid) {
                return failure(400);
            }
            if (usingGoogleMap()) {
                googleMap.capturePosterMap(posterRequest, () -> active == session && !cacheResetting
                        && active.permissions == permissionState() && (LOCAL + "/").equals(browser.getUrl()));
            } else {
                nativeMap.capturePosterMap(posterRequest, () -> active == session && !cacheResetting
                        && active.permissions == permissionState() && (LOCAL + "/").equals(browser.getUrl()));
            }
            return json("{\"pending\":true}");
        }
        if (route.startsWith("map-command/")) {
            mapCommand(active, route.substring("map-command/".length()));
            return json("{}");
        }
        if (route.equals("map-log")) return json(mapLog().toString());
        if (route.equals("cache-status")) {
            PhotoLocationCache.Status status = locationCache.status();
            return json(new JSONObject()
                    .put("locations", status.locations)
                    .put("located", status.located)
                    .put("addresses", photoAddressLookup.count())
                    .put("backfill", PhotoBackfillJobService.status(this))
                    .put("bytes", status.bytes).toString());
        }
        if (route.startsWith("haptic/")) {
            final String cue = route.substring("haptic/".length());
            if ("trail-cancel".equals(cue)) {
                runOnUiThread(() -> { if (haptics != null) haptics.cancelTrail(); });
                return json("{}");
            }
            runOnUiThread(() -> { if (haptics != null) haptics.playCardCue(cue); });
            return json("{}");
        }
        if (route.startsWith("haptic-trail/")) {
            String[] parts = route.substring("haptic-trail/".length()).split("/");
            if (parts.length >= 3) {
                try {
                    final double dist = Double.parseDouble(parts[0]);
                    final int dur = Integer.parseInt(parts[1]);
                    final String kind = parts[2];
                    runOnUiThread(() -> { if (haptics != null) haptics.playTrailMove(dist, dur, kind); });
                } catch (NumberFormatException ignored) { }
            }
            return json("{}");
        }
        if (route.startsWith("haptic-preference/")) {
            String[] parts = route.substring("haptic-preference/".length()).split("/");
            if (parts.length == 2 && haptics != null) {
                boolean enabled = "on".equals(parts[1]);
                if ("cards".equals(parts[0])) {
                    haptics.setCardsEnabled(enabled);
                    return json("{}");
                }
                if ("trail".equals(parts[0])) {
                    haptics.setTrailEnabled(enabled);
                    return json("{}");
                }
            }
            return failure(400);
        }
        if (route.startsWith("display-mode/")) {
            String spec = route.substring("display-mode/".length());
            if ("immersive-on".equals(spec) || "immersive-off".equals(spec)) {
                final boolean on = "immersive-on".equals(spec);
                immersiveFullscreen = on;
                getSharedPreferences("shiguang-display", MODE_PRIVATE).edit().putBoolean("immersive", on).apply();
                runOnUiThread(this::applyDisplayBars);
                return json("{}");
            }
            if ("viewer-on".equals(spec) || "viewer-off".equals(spec)) {
                viewerFullscreen = "viewer-on".equals(spec);
                runOnUiThread(this::applyDisplayBars);
                return json("{}");
            }
            if ("bars-dark".equals(spec) || "bars-light".equals(spec) || "bars-auto".equals(spec)) {
                if ("bars-auto".equals(spec)) {
                    uiDarkBarsOverridden = false;
                } else {
                    uiDarkBarsOverridden = true;
                    uiDarkBars = "bars-dark".equals(spec);
                }
                runOnUiThread(this::applyDisplayBars);
                return json("{}");
            }
            return failure(400);
        }
        if (route.equals("app-icon-status")) {
            return json("{\"icon\":" + JSONObject.quote(activeAppIconId()) + ",\"supported\":true}");
        }
        if (route.startsWith("app-icon-set/")) {
            String target = route.substring("app-icon-set/".length());
            if (!isSupportedAppIcon(target)) return failure(400);
            setActiveAppIcon(target);
            return json("{\"icon\":" + JSONObject.quote(target) + ",\"ok\":true}");
        }
        if (route.startsWith("theme-skin/")) {
            String nextSkin = route.substring("theme-skin/".length());
            if (!nextSkin.matches("[a-z0-9_-]{1,24}")) return failure(400);
            String previousSkin = getSharedPreferences("shiguang-ui", MODE_PRIVATE).getString("theme-skin", "warm");
            getSharedPreferences("shiguang-ui", MODE_PRIVATE).edit().putString("theme-skin", nextSkin).apply();
            runOnUiThread(() -> {
                if (googleMap != null) googleMap.setThemeSkin(nextSkin);
            });
            if (!nextSkin.equals(previousSkin)) {
                MemoryCardWidgetProvider.refreshAll(this);
                PhotoWidgetProvider.refreshAll(this);
            }
            return json("{\"skin\":" + JSONObject.quote(nextSkin) + "}");
        }
        if (route.startsWith("map-preference/")) {
            String target = route.substring("map-preference/".length());
            if ("retry".equals(target)) return json("{}");
            if ("offline".equals(target)) {
                mapPrefs().edit().putString("map-provider", "offline").apply();
                runOnUiThread(() -> { if (active == session) setMapProviderPreference("offline"); });
                return json("{}");
            }
            if ("amap".equals(target)) {
                if (!nativeMap.hasKey()) return failure(400);
                mapPrefs().edit().putString("map-provider", "amap").apply();
                runOnUiThread(() -> { if (active == session) setMapProviderPreference("amap"); });
                return json("{}");
            }
            if ("google".equals(target)) {
                if (!googleMap.hasKey()) return failure(400);
                mapPrefs().edit().putString("map-provider", "google").apply();
                runOnUiThread(() -> { if (active == session) setMapProviderPreference("google"); });
                return json("{}");
            }
            if ("online".equals(target)) {
                String chosen = nativeMap.hasKey() ? "amap" : googleMap.hasKey() ? "google" : null;
                if (chosen == null) return failure(400);
                mapPrefs().edit().putString("map-provider", chosen).apply();
                final String finalChosen = chosen;
                runOnUiThread(() -> { if (active == session) setMapProviderPreference(finalChosen); });
                return json("{}");
            }
            return failure(400);
        }
        if (route.equals("access")) {
            String provider = activeMapProvider();
            boolean amapReady = nativeMap.hasKey();
            boolean googleReady = googleMap.hasKey();
            boolean configured = amapReady || googleReady;
            boolean enabled = !"offline".equals(provider);
            return json("{\"allowed\":" + (access != 0)
                    + ",\"partial\":" + ((access & 3) == 1) + ",\"location\":" + ((access & 4) != 0)
                    + ",\"mapConfigured\":" + configured + ",\"mapEnabled\":" + enabled
                    + ",\"mapProvider\":\"" + provider + "\""
                    + ",\"mapProviders\":[\"offline\",\"amap\",\"google\"]"
                    + ",\"amapConfigured\":" + amapReady
                    + ",\"googleConfigured\":" + googleReady
                    + ",\"addressConsent\":" + hasAddressConsent() + ",\"weatherEnabled\":" + weather.enabled()
                    + ",\"birthdayEnabled\":" + BirthdayCalendar.enabled(this) + "}");
        }
        if (access == 0 || active.permissions != access) return failure(403);
        if (route.equals("albums")) return json(active.library.albums().toString());
        String[] parts = route.split("/", -1);
        if (parts.length == 2 && ("thumb".equals(parts[0]) || "preview".equals(parts[0]))) {
            return response("image/jpeg", active.library.image(parts[1], "preview".equals(parts[0])), null);
        }
        if (parts.length == 3 && "preview".equals(parts[0]) && parts[2].matches("[0-9]{3,4}")) {
            return response("image/jpeg", active.library.image(parts[1], true, Integer.parseInt(parts[2])), null);
        }
        if (parts.length == 2 && "video".equals(parts[0])) {
            return streamVideo(active, parts[1], requestHeaders);
        }
        if (parts.length == 2 && "index".equals(parts[0])) {
            return json(active.library.index(parts[1]).toString());
        }
        if (parts.length == 4 && "locations".equals(parts[0])) {
            return json(active.library.locations(parts[1], Integer.parseInt(parts[2]),
                    Integer.parseInt(parts[3])).toString());
        }
        if (parts.length == 2 && "photo-location-references".equals(parts[0])) {
            return json(active.library.nearbyPhotoPositions(parts[1]).toString());
        }
        if (parts.length == 2 && "photo-address".equals(parts[0])) {
            JSONObject position = active.library.addressPosition(parts[1]);
            String address = "gps".equals(position.optString("status"))
                    ? photoAddressLookup.cached(position.getDouble("lat"), position.getDouble("lng")) : null;
            String area = "gps".equals(position.optString("status")) && hasAddressConsent()
                    ? photoAddressLookup.cachedArea(position.getDouble("lat"), position.getDouble("lng")) : null;
            return json(new JSONObject().put("address", address == null ? JSONObject.NULL : address)
                    .put("area", area == null ? JSONObject.NULL : area)
                    .put("enabled", PhotoAddressLookup.available()).toString());
        }
        return failure(404);
    }

    private WebResourceResponse streamVideo(Session active, String id, Map<String, String> requestHeaders) throws Exception {
        DeviceLibrary.VideoStream video = active.library.openVideo(id);
        long total = video.length;
        String rangeHeader = null;
        if (requestHeaders != null) {
            for (Map.Entry<String, String> entry : requestHeaders.entrySet()) {
                if ("range".equalsIgnoreCase(entry.getKey())) {
                    rangeHeader = entry.getValue();
                    break;
                }
            }
        }

        long start = 0L;
        long end = total > 0L ? total - 1L : -1L;
        boolean partial = false;
        if (total > 0L && rangeHeader != null && rangeHeader.startsWith("bytes=")) {
            String spec = rangeHeader.substring("bytes=".length()).trim();
            int comma = spec.indexOf(',');
            if (comma >= 0) spec = spec.substring(0, comma).trim();
            int dash = spec.indexOf('-');
            if (dash >= 0) {
                String startStr = spec.substring(0, dash).trim();
                String endStr = spec.substring(dash + 1).trim();
                try {
                    if (!startStr.isEmpty()) {
                        start = Long.parseLong(startStr);
                        end = endStr.isEmpty() ? total - 1L : Math.min(total - 1L, Long.parseLong(endStr));
                    } else if (!endStr.isEmpty()) {
                        long suffix = Long.parseLong(endStr);
                        start = Math.max(0L, total - suffix);
                        end = total - 1L;
                    }
                    if (start < 0L || start >= total || end < start) {
                        try { video.afd.close(); } catch (IOException ignored) { }
                        return failure(416);
                    }
                    partial = true;
                } catch (NumberFormatException ignored) {
                    start = 0L;
                    end = total - 1L;
                    partial = false;
                }
            }
        }

        FileInputStream rawStream = video.afd.createInputStream();
        try {
            if (start > 0L) {
                rawStream.getChannel().position(rawStream.getChannel().position() + start);
            }
        } catch (IOException seekFailure) {
            try { rawStream.close(); } catch (IOException ignored) { }
            try { video.afd.close(); } catch (IOException ignored) { }
            throw seekFailure;
        }

        long remaining = total > 0L ? (end - start + 1L) : -1L;
        InputStream stream = new BoundedVideoInputStream(rawStream, video.afd, remaining);
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        headers.put("Referrer-Policy", "same-origin");
        headers.put("X-Content-Type-Options", "nosniff");
        headers.put("Cross-Origin-Resource-Policy", "same-origin");
        headers.put("Accept-Ranges", "bytes");
        if (remaining >= 0L) headers.put("Content-Length", Long.toString(remaining));
        if (partial && total > 0L) {
            headers.put("Content-Range", "bytes " + start + "-" + end + "/" + total);
            return new WebResourceResponse(video.mimeType, null, 206, "Partial Content", headers, stream);
        }
        return new WebResourceResponse(video.mimeType, null, 200, "OK", headers, stream);
    }

    private static final class BoundedVideoInputStream extends InputStream {
        private final InputStream delegate;
        private final android.content.res.AssetFileDescriptor afd;
        private long remaining;
        private boolean closed;

        BoundedVideoInputStream(InputStream delegate, android.content.res.AssetFileDescriptor afd, long remaining) {
            this.delegate = delegate;
            this.afd = afd;
            this.remaining = remaining;
        }

        @Override public int read() throws IOException {
            if (remaining == 0L) return -1;
            int value = delegate.read();
            if (value >= 0 && remaining > 0L) remaining--;
            return value;
        }

        @Override public int read(byte[] buffer, int offset, int length) throws IOException {
            if (remaining == 0L) return -1;
            int toRead = remaining > 0L ? (int) Math.min(length, remaining) : length;
            int count = delegate.read(buffer, offset, toRead);
            if (count > 0 && remaining > 0L) remaining -= count;
            return count;
        }

        @Override public void close() throws IOException {
            if (closed) return;
            closed = true;
            try {
                delegate.close();
            } finally {
                try { afd.close(); } catch (IOException ignored) { }
            }
        }
    }

    private static Bitmap drawVideoPlayBadge(Bitmap source) {
        if (source == null) return null;
        Bitmap copy = source.isMutable() ? source : source.copy(Bitmap.Config.ARGB_8888, true);
        if (copy == null) return source;
        if (copy != source) source.recycle();
        int w = copy.getWidth();
        int h = copy.getHeight();
        float minDim = Math.min(w, h);
        float radius = Math.max(10f, minDim * 0.17f);
        float cx = w * 0.5f;
        float cy = h * 0.5f;
        Canvas canvas = new Canvas(copy);
        Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
        fill.setColor(0x99000000);
        canvas.drawCircle(cx, cy, radius, fill);
        Paint ring = new Paint(Paint.ANTI_ALIAS_FLAG);
        ring.setStyle(Paint.Style.STROKE);
        ring.setStrokeWidth(Math.max(1.5f, radius * 0.12f));
        ring.setColor(0xCCFFFFFF);
        canvas.drawCircle(cx, cy, radius, ring);
        Paint triPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        triPaint.setColor(0xFFFFFFFF);
        Path tri = new Path();
        float triR = radius * 0.46f;
        tri.moveTo(cx - triR * 0.55f, cy - triR * 0.85f);
        tri.lineTo(cx + triR * 0.95f, cy);
        tri.lineTo(cx - triR * 0.55f, cy + triR * 0.85f);
        tri.close();
        canvas.drawPath(tri, triPaint);
        return copy;
    }

    private WebResourceResponse otaMedia(String route) {
        WebOtaManager ota = webOta;
        if (ota == null) return failure(404);
        if ("ota-status".equals(route)) {
            return json(ota.statusJson().toString());
        }
        if ("ota-ready".equals(route)) {
            otaWatchdog.removeCallbacks(otaBootTimeout);
            ota.confirmBootReady();
            return json(ota.statusJson().toString());
        }
        if ("ota-check".equals(route)) {
            ota.checkForUpdate(false);
            return json(ota.statusJson().toString());
        }
        if ("ota-check-silent".equals(route)) {
            ota.checkForUpdate(true);
            return json(ota.statusJson().toString());
        }
        if ("ota-download".equals(route)) {
            ota.downloadAndInstallLatest();
            return json(ota.statusJson().toString());
        }
        if ("ota-reload".equals(route)) {
            reloadWebBundle();
            return json("{\"ok\":true}");
        }
        if ("ota-rollback".equals(route)) {
            ota.rollbackToBuiltIn();
            reloadWebBundle();
            return json("{\"ok\":true}");
        }
        if ("ota-open-apk".equals(route)) {
            String targetUrl = ota.latestApkReleaseUrl();
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(targetUrl)));
                } catch (Exception ignored) { }
            });
            return json("{\"ok\":true}");
        }
        if ("ota-mirror".equals(route) || route.startsWith("ota-mirror/")) {
            String mirror = "";
            if (route.startsWith("ota-mirror/")) {
                String encoded = route.substring("ota-mirror/".length());
                if (encoded.length() > 512 || !encoded.matches("[A-Za-z0-9_-]*={0,2}")) return failure(400);
                if (!encoded.isEmpty()) {
                    mirror = new String(Base64.decode(encoded, Base64.URL_SAFE | Base64.NO_WRAP), StandardCharsets.UTF_8);
                }
            }
            if (!ota.setMirrorPrefix(mirror)) return failure(400);
            return json(ota.statusJson().toString());
        }
        return failure(404);
    }

    private byte[] webAsset(String path) throws IOException {
        WebOtaManager ota = webOta;
        if (ota != null) {
            byte[] override = ota.readActiveAsset(path);
            if (override != null) return override;
        }
        return asset(path);
    }

    /**
     * Opens a large built-in hashed asset (fonts, poetry corpus). If an OTA bundle references
     * a different build hash than what is packaged in an older APK, falls back cleanly by prefix/suffix
     * so cross-version Web OTA updates never 404 on static fonts or poetry data.
     */
    private InputStream openBundledAssetWithFallback(String path, String prefix, String suffix) throws IOException {
        try {
            return getAssets().open(path);
        } catch (IOException missingExact) {
            String[] names = getAssets().list("assets");
            if (names != null) {
                for (String name : names) {
                    if (name.startsWith(prefix) && name.endsWith(suffix)) {
                        return getAssets().open("assets/" + name);
                    }
                }
            }
            throw missingExact;
        }
    }

    private byte[] asset(String path) throws IOException {
        try (InputStream input = getAssets().open(path);
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[16384];
            int size;
            while ((size = input.read(buffer)) != -1) output.write(buffer, 0, size);
            return output.toByteArray();
        }
    }

    private static long positiveLong(String value) {
        if (value == null || !value.matches("[1-9][0-9]{0,18}")) throw new IllegalArgumentException();
        long parsed = Long.parseLong(value);
        if (parsed <= 0) throw new IllegalArgumentException();
        return parsed;
    }

    private static byte[] bytes(String text) { return text.getBytes(StandardCharsets.UTF_8); }
    private static WebResourceResponse json(String text) { return response("application/json", bytes(text), null); }
    private static WebResourceResponse failure(int status) {
        return new WebResourceResponse("text/plain", "UTF-8", status, "Unavailable",
                java.util.Collections.singletonMap("Cache-Control", "no-store"), new ByteArrayInputStream(new byte[0]));
    }

    private static WebResourceResponse response(String type, byte[] data, String csp) {
        return response(type, new ByteArrayInputStream(data), csp);
    }

    private static final String[] APP_ICON_IDS = new String[] {
            "classic", "book-sun", "book-plaque", "book-map"
    };
    private static final String[] APP_ICON_ALIASES = new String[] {
            "cn.shiguang.album.LauncherClassic",
            "cn.shiguang.album.LauncherBookSun",
            "cn.shiguang.album.LauncherBookPlaque",
            "cn.shiguang.album.LauncherBookMap"
    };

    private static boolean isSupportedAppIcon(String id) {
        for (String candidate : APP_ICON_IDS) {
            if (candidate.equals(id)) return true;
        }
        return false;
    }

    private String activeAppIconId() {
        PackageManager pm = getPackageManager();
        for (int i = 0; i < APP_ICON_ALIASES.length; i++) {
            int state = pm.getComponentEnabledSetting(new ComponentName(this, APP_ICON_ALIASES[i]));
            if (state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) {
                return APP_ICON_IDS[i];
            }
        }
        String saved = getSharedPreferences("shiguang-ui", MODE_PRIVATE).getString("app-icon", "classic");
        return isSupportedAppIcon(saved) ? saved : "classic";
    }

    private void setActiveAppIcon(String iconId) {
        if (iconId.equals(activeAppIconId())) {
            getSharedPreferences("shiguang-ui", MODE_PRIVATE).edit().putString("app-icon", iconId).apply();
            return;
        }
        PackageManager pm = getPackageManager();
        int targetIndex = 0;
        for (int i = 0; i < APP_ICON_IDS.length; i++) {
            if (APP_ICON_IDS[i].equals(iconId)) {
                targetIndex = i;
                break;
            }
        }
        // Enable the target launcher alias first so the app always has an active launcher entry.
        pm.setComponentEnabledSetting(
                new ComponentName(this, APP_ICON_ALIASES[targetIndex]),
                PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
                PackageManager.DONT_KILL_APP);
        for (int i = 0; i < APP_ICON_ALIASES.length; i++) {
            if (i == targetIndex) continue;
            pm.setComponentEnabledSetting(
                    new ComponentName(this, APP_ICON_ALIASES[i]),
                    PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                    PackageManager.DONT_KILL_APP);
        }
        getSharedPreferences("shiguang-ui", MODE_PRIVATE).edit().putString("app-icon", iconId).apply();
    }

    private static WebResourceResponse response(String type, InputStream data, String csp) {
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        headers.put("Referrer-Policy", "same-origin");
        headers.put("X-Content-Type-Options", "nosniff");
        if (csp != null) headers.put("Content-Security-Policy", csp);
        if (!type.equals("text/html")) headers.put("Cross-Origin-Resource-Policy", "same-origin");
        return new WebResourceResponse(type, type.startsWith("image/") ? null : "UTF-8",
                200, "OK", headers, data);
    }
}
