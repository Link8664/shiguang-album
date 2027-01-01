package cn.shiguang.album;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Point;
import android.graphics.Rect;
import android.graphics.drawable.Drawable;
import android.location.Address;
import android.location.Geocoder;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.text.InputType;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;

/** Isolated WebView-hosted Google Maps JS API controller with shared native MapPhotoLayer overlay. */
final class GoogleNativeMap {
    private static final String HOST_URL = "https://appassets.androidplatform.net/google-map.html";
    private static final String PRIVACY_URL = "https://policies.google.com/privacy";
    private static final int MAX_HEAT_BUCKETS = 640;
    private static final int MAX_ROUTE_POINTS = 250_000;
    private static final int MAX_ROUTE_CHUNK = 512;
    private static final double HEAT_COORDINATE_SCALE = 100_000;
    private static final long BASEMAP_SLOW_MS = 30_000;

    private final Activity activity;
    private final FrameLayout host;
    private final MainActivity callbacks;
    private final SharedPreferences preferences;
    private final String defaultKey;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final GooglePosterMapCapture posterCapture;
    private final GooglePosterMapCapture widgetCapture;
    private final ExecutorService thumbnails = Executors.newSingleThreadExecutor();
    private static final class CachedThumbnail {
        final Bitmap bitmap;
        final boolean masked;

        CachedThumbnail(Bitmap bitmap, boolean masked) {
            this.bitmap = bitmap;
            this.masked = masked;
        }
    }

    private final ExecutorService geocodePool = Executors.newSingleThreadExecutor();
    private final Map<String, CachedThumbnail> recentThumbnails = new LinkedHashMap<>(24, .75f, true);

    private WebView view;
    private MapPhotoLayer layer;
    private boolean pageLoaded;
    private volatile boolean loaded;
    private volatile boolean resumed;
    private boolean darkMode;
    private boolean satelliteMode;
    private boolean requested;
    private boolean renderPending;
    private boolean slowLoadReported;
    private long startedAt;
    private long mapGeneration;

    private double cameraLat = 35.0;
    private double cameraLng = 105.0;
    private double cameraZoom = 4.0;
    private double[] cameraBounds;

    private AlertDialog consentDialog;
    private Runnable consentAction;
    private AlertDialog keyDialog;
    private EditText keyInput;

    private long instanceSequence;
    private long visibilitySequence;
    private long photoSequence;
    private long heatSequence;
    private long searchSequence;
    private long targetSequence;
    private long deviceSequence;
    private long bubbleStyleSequence;
    private long trailContextSequence;
    private long trailStyleSequence;
    private long mapStyleSequence;
    private long mapElementsSequence;
    private long trailSequence;

    private boolean showCities = true;
    private boolean showRoads = false;
    private boolean showPoi = false;
    private boolean showTransit = false;
    private boolean showParks = false;
    private boolean softenLight = true;

    private double deviceLat = Double.NaN;
    private double deviceLng = Double.NaN;
    private double deviceAccuracy = Double.NaN;

    private String scope;
    private Position current;
    private Position trailPhoto;
    private Position pendingThumbnail;
    private Future<?> thumbnailWork;
    private long thumbnailVersion;
    private boolean thumbnailLoading;
    private Map<Long, HeatLocation> hotspots = new LinkedHashMap<>();

    private String privacyEmoji = "";
    private long privacyImageRevision;
    private long privacyImageVersion;
    private Bitmap privacyThumbnail;
    private boolean privacyMosaic;
    private boolean privacyFaceOnly;

    private String bubbleShape = "circle";
    private String bubbleSize = "medium";

    private boolean firstPosition = true;
    private boolean touched;
    private boolean moved;
    private boolean fingerDown;
    private boolean cameraSettled;

    private int pendingTarget;
    private int displayedTarget;
    private double pendingTargetLat = Double.NaN;
    private double pendingTargetLng = Double.NaN;

    private int activeSearchRequest;
    private String activeSearchKeyword = "";

    private long deviceHoldRoute;
    private int deviceHoldStep = -1;
    private String deviceHoldPhotoId;

    private long trailId;
    private long trailTripId;
    private int trailStep;
    private long trailSeek;
    private int trailLineStep = -1;
    private int routeTotal;
    private List<Coord> route = new ArrayList<>();
    private final List<Integer> routeBreaks = new ArrayList<>();
    private final List<RouteEdge> routeEdges = new ArrayList<>();
    private boolean routeEdgeModel;
    private int trailLight = 0xffbb461b;
    private int trailDark = 0xffffac62;
    private int trailWidth = 4;
    private boolean trailGlow = true;
    private boolean simplifyTrailLabels;
    private String themeSkin = "warm";
    private boolean routeLineVisible = true;
    private boolean routePhotoVisible = true;
    private Coord trailVisualPosition;
    private ValueAnimator trailAnimator;
    private long trailAnimationToken;
    private boolean roadFollowInterrupted;
    private int trailCameraScene = -1;
    private double trailCameraSuggestion = Double.NaN;
    private long fittedTrailId;

    private enum TrailImage { AVATAR, BABY_GIF }
    private TrailImage trailImageSource;
    private Drawable trailImage;
    private Future<?> trailImageWork;
    private long trailImageVersion;
    private String trailEmoji = "";
    private boolean trailHidden;

    private List<MapText.Readout> trailContextReadouts = Collections.emptyList();
    private MapWeather.Reading trailContextWeather;
    private boolean trailContextEffects;
    private boolean trailContextAnimate;
    private String trailContextSignature = "";

    private Runnable trailFrameTimeout;
    private long trailFrameVersion;
    private long trailFrameRoute;
    private int trailFrameStep;
    private long trailFrameSeek;
    private boolean trailFramePhotoReady;
    private boolean trailFrameEmitted;

    private final Runnable renderLayer = this::renderPhotoLayer;
    private final Runnable refreshWidgets = this::captureWidgetBasemaps;
    private final Runnable slowLoadNotice = this::reportSlowLoad;

    private static final class Coord {
        final double lat;
        final double lng;

        Coord(double lat, double lng) {
            this.lat = lat;
            this.lng = lng;
        }
    }

    private static final class Position {
        final String id;
        final double lat;
        final double lng;
        final String sample;

        Position(String id, double lat, double lng, String sample) {
            this.id = id;
            this.lat = lat;
            this.lng = lng;
            this.sample = sample;
        }
    }

    private static final class HeatLocation {
        final double lat;
        final double lng;
        final int count;

        HeatLocation(double lat, double lng, int count) {
            this.lat = lat;
            this.lng = lng;
            this.count = count;
        }
    }

    private static final class RouteEdge {
        final int index;
        final String kind;
        final String emoji;
        final List<Coord> geometry;

        RouteEdge(int index, String kind, String emoji, List<Coord> geometry) {
            this.index = index;
            this.kind = kind;
            this.emoji = emoji;
            this.geometry = geometry;
        }
    }

    GoogleNativeMap(Activity activity, FrameLayout host, MainActivity callbacks, String defaultKey) {
        this.activity = activity;
        this.host = host;
        this.callbacks = callbacks;
        this.defaultKey = defaultKey == null ? "" : defaultKey.trim();
        this.preferences = activity.getSharedPreferences("shiguang-map", Context.MODE_PRIVATE);
        this.satelliteMode = "satellite".equals(preferences.getString("map-style", "standard"));
        loadMapElements();
        this.posterCapture = new GooglePosterMapCapture(activity, host, this);
        this.widgetCapture = new GooglePosterMapCapture(activity, host, this);
    }

    String apiKey() {
        String configured = preferences.getString("google-android-key", "");
        return configured.isEmpty() ? defaultKey : configured;
    }

    boolean hasKey() {
        return GoogleMapProjection.isValidApiKey(apiKey());
    }

    boolean hasConsent() {
        return preferences.getBoolean("google-consent", false);
    }

    private Context dialogContext() {
        return new android.view.ContextThemeWrapper(activity, darkMode
                ? android.R.style.Theme_Material_Dialog_Alert : android.R.style.Theme_Material_Light_Dialog_Alert);
    }

    void configure() {
        configure(null);
    }

    private void configure(String draft) {
        Context context = dialogContext();
        final EditText field = new EditText(context);
        field.setSingleLine(true);
        field.setHint("填写 Google Maps JavaScript API Key");
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD
                | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        field.setText(draft == null ? apiKey() : draft);
        field.setSelectAllOnFocus(draft == null);
        if (draft != null) field.setSelection(draft.length());
        int pad = (int) (20 * activity.getResources().getDisplayMetrics().density);
        LinearLayout form = new LinearLayout(context);
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(pad, pad / 2, pad, 0);
        TextView description = new TextView(context);
        description.setText(defaultKey.isEmpty()
                ? "Key 保存在本机，需在 Google Cloud 启用 Maps JavaScript API。清除后可切换其他底图。"
                : "Key 保存在本机，需启用 Maps JavaScript API。可覆盖内置 Key，也可恢复内置 Key。");
        form.addView(description);
        form.addView(field);
        AlertDialog dialog = new AlertDialog.Builder(context)
                .setTitle("谷歌地图 API Key")
                .setView(form)
                .setNegativeButton("取消", null)
                .setNeutralButton(defaultKey.isEmpty() ? "清除" : "恢复内置", (d, which) -> saveKey(""))
                .setPositiveButton("保存", null)
                .create();
        keyDialog = dialog;
        keyInput = field;
        dialog.setOnDismissListener(d -> {
            if (keyDialog != dialog) return;
            keyDialog = null;
            keyInput = null;
        });
        dialog.setOnShowListener(d -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            String value = field.getText().toString().trim();
            if (!GoogleMapProjection.isValidApiKey(value)) {
                field.setError("请输入有效的 Google Maps API Key");
                return;
            }
            saveKey(value);
            dialog.dismiss();
        }));
        dialog.show();
    }

    private void saveKey(String value) {
        close();
        preferences.edit().putString("google-android-key", value).apply();
        callbacks.recordMapFailure(value.isEmpty()
                ? (hasKey() ? "已恢复内置谷歌地图 API Key" : "已清除谷歌地图 API Key")
                : "已保存谷歌地图 API Key · 本机");
        callbacks.onGoogleMapKeyChanged(hasKey());
    }

    void setDarkMode(boolean darkMode) {
        if (this.darkMode == darkMode) return;
        this.darkMode = darkMode;
        posterCapture.setDarkMode(darkMode);
        widgetCapture.setDarkMode(darkMode);
        if (keyDialog != null && keyDialog.isShowing()) {
            String draft = keyInput.getText().toString();
            keyDialog.dismiss();
            configure(draft);
        }
        if (consentDialog != null && consentDialog.isShowing()) {
            Runnable accepted = consentAction;
            consentDialog.dismiss();
            showConsent(accepted);
        }
        if (view != null && loaded) {
            applyMapTheme();
        }
    }

    void updateMapStyle(JSONObject command) {
        String style = command.optString("style", "");
        if ((!style.equals("standard") && !style.equals("satellite")) || !arrive(command.optLong("instance"))) return;
        setMapStyle(style, command.optLong("sequence"));
    }

    void updateMapElements(JSONObject command) {
        if (!arrive(command.optLong("instance"))) return;
        long sequence = command.optLong("sequence");
        if (sequence <= mapElementsSequence) return;
        mapElementsSequence = sequence;
        boolean nextCities = command.optBoolean("cities", true);
        boolean nextRoads = command.optBoolean("roads", false);
        boolean nextPoi = command.optBoolean("poi", false);
        boolean nextTransit = command.optBoolean("transit", false);
        boolean nextParks = command.optBoolean("parks", false);
        boolean nextSoften = command.optBoolean("soften", true);
        if (nextCities == showCities && nextRoads == showRoads && nextPoi == showPoi
                && nextTransit == showTransit && nextParks == showParks && nextSoften == softenLight) {
            return;
        }
        showCities = nextCities;
        showRoads = nextRoads;
        showPoi = nextPoi;
        showTransit = nextTransit;
        showParks = nextParks;
        softenLight = nextSoften;
        saveMapElements();
        applyMapTheme();
        refreshWidgetBasemaps();
    }

    private void loadMapElements() {
        String raw = preferences.getString("google-map-elements", "");
        if (raw == null || raw.isEmpty()) return;
        try {
            JSONObject obj = new JSONObject(raw);
            showCities = obj.optBoolean("cities", true);
            showRoads = obj.optBoolean("roads", false);
            showPoi = obj.optBoolean("poi", false);
            showTransit = obj.optBoolean("transit", false);
            showParks = obj.optBoolean("parks", false);
            softenLight = obj.optBoolean("soften", true);
        } catch (JSONException ignored) { }
    }

    private void saveMapElements() {
        preferences.edit().putString("google-map-elements", mapElementsJson()).apply();
    }

    JSONObject mapElementsObject() {
        JSONObject obj = new JSONObject();
        try {
            obj.put("cities", showCities)
                    .put("roads", showRoads)
                    .put("poi", showPoi)
                    .put("transit", showTransit)
                    .put("parks", showParks)
                    .put("soften", softenLight);
        } catch (JSONException ignored) { }
        return obj;
    }

    String mapElementsJson() {
        return mapElementsObject().toString();
    }

    private double[] toGoogle(double wgsLat, double wgsLng) {
        return GoogleMapProjection.toGoogleCoord(wgsLat, wgsLng, satelliteMode);
    }

    private double[] fromGoogle(double gLat, double gLng) {
        return GoogleMapProjection.fromGoogleCoord(gLat, gLng, satelliteMode);
    }

    private void setMapStyle(String style, long sequence) {
        if ((!"standard".equals(style) && !"satellite".equals(style)) || sequence <= mapStyleSequence) return;
        mapStyleSequence = sequence;
        boolean satellite = "satellite".equals(style);
        if (satelliteMode == satellite) return;
        double[] centerWgs = fromGoogle(cameraLat, cameraLng);
        satelliteMode = satellite;
        preferences.edit().putString("map-style", style).apply();
        if (view != null && loaded) {
            applyMapTheme();
            if (GoogleMapProjection.validCoordinate(centerWgs[0], centerWgs[1])) {
                moveCamera(centerWgs[0], centerWgs[1], cameraZoom, false);
            }
            syncDeviceLocationToJs();
            callbacks.recordMapFailure(satellite ? "切换谷歌卫星地图" : "切换谷歌标准地图");
        }
        scheduleRender();
    }

    String themeSkin() {
        return themeSkin;
    }

    void setThemeSkin(String skin) {
        String next = (skin == null || skin.isEmpty()) ? "warm" : skin;
        if (next.equals(themeSkin)) return;
        themeSkin = next;
        if (layer != null) layer.setThemeSkin(themeSkin);
        applyMapTheme();
        scheduleRender();
    }

    private void applyMapTheme() {
        if (layer != null) layer.setDarkMode(darkMode || satelliteMode);
        if (view != null && loaded) {
            eval("window.__sgApi&&window.__sgApi.setStyle("
                    + darkMode + "," + satelliteMode + "," + simplifyTrailLabels + ",true,"
                    + mapElementsJson() + "," + JSONObject.quote(themeSkin) + ")");
            syncHeatToJs();
            syncRouteToJs();
        }
    }

    private void syncDeviceLocationToJs() {
        if (view == null || !loaded || !GoogleMapProjection.validCoordinate(deviceLat, deviceLng)
                || !Double.isFinite(deviceAccuracy)) return;
        double[] g = toGoogle(deviceLat, deviceLng);
        eval("window.__sgApi&&window.__sgApi.setDeviceLocation(" + g[0] + "," + g[1] + "," + deviceAccuracy + ",true)");
    }

    void setResumed(boolean resumed) {
        this.resumed = resumed;
        posterCapture.setResumed(resumed);
        widgetCapture.setResumed(resumed);
        if (!resumed) finishTrailAnimation();
        if (layer != null) layer.setTrailAnimationsEnabled(resumed);
        if (view == null) return;
        if (resumed) {
            view.onResume();
            refreshWidgetBasemaps();
        } else {
            handler.removeCallbacks(refreshWidgets);
            view.onPause();
        }
    }

    private boolean arrive(long instance) {
        if (instance < instanceSequence) return false;
        if (instance > instanceSequence) {
            close();
            instanceSequence = instance;
            visibilitySequence = 0;
            photoSequence = 0;
            heatSequence = 0;
            searchSequence = 0;
            targetSequence = 0;
            deviceSequence = 0;
            bubbleStyleSequence = 0;
            mapElementsSequence = 0;
            trailContextSequence = 0;
            trailStyleSequence = 0;
            mapStyleSequence = 0;
            trailSequence = 0;
        }
        return true;
    }

    void show(int left, int top, int width, int height, long instance, long sequence,
            JSONObject privacyCover, String mapStyle) {
        if (!arrive(instance) || sequence < visibilitySequence) return;
        visibilitySequence = sequence;
        if (mapStyle != null) setMapStyle(mapStyle, sequence);
        updatePrivacyCover(privacyCover);
        requested = true;
        if (!hasKey()) {
            callbacks.nativeEvent("album-map-failed", JSONObject.quote("请先在设置中填写谷歌地图 API Key"));
            return;
        }
        if (!hasConsent()) {
            if (consentDialog == null) showConsent(() -> {
                if (requested && !activity.isFinishing() && !activity.isDestroyed()) open(left, top, width, height);
            });
            return;
        }
        open(left, top, width, height);
    }

    private void showConsent(Runnable accepted) {
        AlertDialog dialog = new AlertDialog.Builder(dialogContext())
                .setTitle("启用谷歌在线地图")
                .setMessage("谷歌地图由 Google LLC 提供。开启后会通过独立地图视图连接 Google 服务器加载底图。使用地点搜索时，Google 会收到你输入的关键词。照片及原始拍摄坐标在设备上处理。\n\nGoogle 隐私权政策\n" + PRIVACY_URL)
                .setNegativeButton("继续使用离线地图", (d, which) -> fallbackOffline())
                .setPositiveButton("同意并启用", (d, which) -> {
                    preferences.edit().putBoolean("google-consent", true).apply();
                    accepted.run();
                })
                .setOnCancelListener(d -> fallbackOffline())
                .create();
        consentDialog = dialog;
        consentAction = accepted;
        dialog.setOnDismissListener(d -> {
            if (consentDialog != dialog) return;
            consentDialog = null;
            consentAction = null;
        });
        dialog.show();
    }

    private void fallbackOffline() {
        callbacks.setMapProviderPreference("offline");
        callbacks.nativeEvent("album-map-failed", JSONObject.quote("已使用离线地图"));
        hide();
    }

    private void open(int left, int top, int width, int height) {
        try {
            if (view == null) initialize();
            FrameLayout.LayoutParams layout = new FrameLayout.LayoutParams(width, height, Gravity.TOP | Gravity.LEFT);
            layout.leftMargin = left;
            layout.topMargin = top;
            view.setLayoutParams(layout);
            layer.setLayoutParams(new FrameLayout.LayoutParams(layout));
            view.setVisibility(View.VISIBLE);
            layer.setVisibility(View.VISIBLE);
            float density = activity.getResources().getDisplayMetrics().density;
            layer.logoSize(new Point(Math.round(72 * density), Math.round(26 * density)));
            if (!loaded && !slowLoadReported && !handler.hasCallbacks(slowLoadNotice)) {
                handler.postDelayed(slowLoadNotice, Math.max(0, BASEMAP_SLOW_MS - (SystemClock.elapsedRealtime() - startedAt)));
            }
            scheduleRender();
        } catch (RuntimeException failure) {
            callbacks.recordMapFailure("谷歌地图视图初始化失败 · " + failure.getClass().getSimpleName());
            callbacks.nativeEvent("album-map-failed", JSONObject.quote("谷歌地图初始化失败，已显示离线地图"));
            hide();
        }
    }

    @SuppressLint({"SetJavaScriptEnabled", "ClickableViewAccessibility"})
    private void initialize() {
        startedAt = SystemClock.elapsedRealtime();
        slowLoadReported = false;
        pageLoaded = false;
        loaded = false;
        final long generation = ++mapGeneration;
        callbacks.recordMapFailure("启动谷歌地图 · 独立 WebView · HTTPS");

        WebView web = new WebView(activity);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        web.setVisibility(View.INVISIBLE);
        web.addJavascriptInterface(new MapBridge(generation), "ShiguangGoogleMap");
        web.setOnTouchListener((v, event) -> {
            if (generation != mapGeneration) return false;
            int action = event.getActionMasked();
            if (action == MotionEvent.ACTION_DOWN) {
                roadFollowInterrupted = true;
                fingerDown = true;
                touched = true;
                moved = false;
                cameraSettled = false;
                pendingTarget = 0;
                pendingTargetLat = Double.NaN;
                pendingTargetLng = Double.NaN;
            } else if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
                fingerDown = false;
                if (!moved || cameraSettled) finishGesture();
            }
            return false;
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                return true;
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String url = uri == null ? "" : uri.toString();
                if (HOST_URL.equals(url)) {
                    try {
                        InputStream stream = activity.getAssets().open("google-map.html");
                        return new WebResourceResponse("text/html", "UTF-8", stream);
                    } catch (IOException ignored) {
                        return forbidden();
                    }
                }
                if ("https".equalsIgnoreCase(uri.getScheme())
                        && GoogleMapProjection.isAllowedGoogleHost(uri.getHost())) {
                    return null;
                }
                return forbidden();
            }

            @Override public void onPageFinished(WebView v, String url) {
                if (generation != mapGeneration || v != view || !HOST_URL.equals(url)) return;
                pageLoaded = true;
                dispatchInit();
            }
        });

        view = web;
        host.addView(view);

        layer = new MapPhotoLayer(activity);
        layer.setDarkMode(darkMode || satelliteMode);
        layer.setBubbleStyle(bubbleShape, bubbleSize);
        layer.setPrivacyMode(!privacyEmoji.isEmpty() && !privacyFaceOnly);
        layer.setTrailAnimationsEnabled(resumed);
        layer.setVisibility(View.INVISIBLE);
        host.addView(layer);
        layer.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> {
            float density = activity.getResources().getDisplayMetrics().density;
            layer.logoSize(new Point(Math.round(72 * density), Math.round(26 * density)));
            if (loaded) reportDetailBounds();
            scheduleRender();
        });

        if (resumed) view.onResume();
        view.loadUrl(HOST_URL);
    }

    private void dispatchInit() {
        if (view == null || !pageLoaded) return;
        String key = apiKey();
        if (!GoogleMapProjection.isValidApiKey(key)) {
            callbacks.nativeEvent("album-map-failed", JSONObject.quote("请先在设置中填写谷歌地图 API Key"));
            return;
        }
        try {
            JSONObject cfg = new JSONObject()
                    .put("apiKey", key)
                    .put("lat", cameraLat)
                    .put("lng", cameraLng)
                    .put("zoom", cameraZoom)
                    .put("dark", darkMode)
                    .put("satellite", satelliteMode)
                    .put("simplifyLabels", simplifyTrailLabels)
                    .put("cityNames", true)
                    .put("elements", mapElementsObject())
                    .put("themeSkin", themeSkin)
                    .put("posterMode", false);
            eval("window.__sgApi&&window.__sgApi.init(" + cfg.toString() + ")");
        } catch (JSONException failure) {
            callbacks.recordMapException(failure);
        }
    }

    private void eval(String js) {
        if (view != null) view.evaluateJavascript(js, null);
    }

    private void reportSlowLoad() {
        if (view != null && !loaded && !slowLoadReported) {
            slowLoadReported = true;
            callbacks.recordMapFailure("谷歌底图加载较慢，请检查网络或代理");
            callbacks.nativeEvent("album-map-loading-slow", "true");
        }
    }

    private final class MapBridge {
        private final long generation;

        MapBridge(long generation) {
            this.generation = generation;
        }

        @JavascriptInterface public void onReady(double lat, double lng, double zoom,
                double west, double south, double east, double north) {
            handler.post(() -> {
                if (generation != mapGeneration || view == null) return;
                updateCameraState(lat, lng, zoom, west, south, east, north);
                if (!loaded) {
                    loaded = true;
                    handler.removeCallbacks(slowLoadNotice);
                    syncHeatToJs();
                    reportDetailBounds();
                    scheduleRender();
                    callbacks.recordMapFailure("谷歌地图底图完成 · " + (SystemClock.elapsedRealtime() - startedAt) + " ms");
                    callbacks.nativeEvent("album-map-ready", "true");
                    refreshWidgetBasemaps();
                }
            });
        }

        @JavascriptInterface public void onCameraMove(double lat, double lng, double zoom,
                double west, double south, double east, double north, boolean dragging) {
            handler.post(() -> {
                if (generation != mapGeneration || view == null) return;
                updateCameraState(lat, lng, zoom, west, south, east, north);
                if (touched || dragging) {
                    moved = true;
                    cameraSettled = false;
                }
                if (layer != null && layer.isShown()) {
                    renderPhotoLayer();
                }
            });
        }

        @JavascriptInterface public void onCameraIdle(double lat, double lng, double zoom,
                double west, double south, double east, double north) {
            handler.post(() -> {
                if (generation != mapGeneration || view == null) return;
                updateCameraState(lat, lng, zoom, west, south, east, north);
                reportDetailBounds();
                scheduleRender();
                cameraSettled = true;
                reportPlaceArea();
                if (!fingerDown) finishGesture();
            });
        }

        @JavascriptInterface public void onTilesLoaded() {
            handler.post(() -> {
                if (generation != mapGeneration || view == null) return;
                scheduleRender();
            });
        }

        @JavascriptInterface public void onTap(double lat, double lng, double xCss, double yCss) {
            handler.post(() -> {
                if (generation != mapGeneration || view == null) return;
                selectOnMap(lat, lng, xCss, yCss);
            });
        }

        @JavascriptInterface public void onAuthFailure() {
            handler.post(() -> {
                if (generation != mapGeneration) return;
                handler.removeCallbacks(slowLoadNotice);
                callbacks.recordMapFailure("谷歌地图 API Key 鉴权失败（请检查 Key 与 Maps JavaScript API 授权）");
                callbacks.nativeEvent("album-map-failed",
                        JSONObject.quote("谷歌地图 API Key 无效或未启用 Maps JavaScript API，已显示离线地图"));
                hide();
            });
        }

        @JavascriptInterface public void onError(String message) {
            handler.post(() -> {
                if (generation != mapGeneration) return;
                handler.removeCallbacks(slowLoadNotice);
                String text = (message == null || message.isEmpty()) ? "谷歌地图加载失败" : message;
                callbacks.recordMapFailure(text);
                callbacks.nativeEvent("album-map-failed", JSONObject.quote(text + "，已显示离线地图"));
                hide();
            });
        }

        @JavascriptInterface public void onSearchResult(int requestId, String placesJson, String error) {
            handler.post(() -> {
                if (generation != mapGeneration || requestId != activeSearchRequest) return;
                try {
                    JSONArray places = new JSONArray(placesJson == null || placesJson.isEmpty() ? "[]" : placesJson);
                    if (places.length() > 0) {
                        for (int i = 0; i < places.length(); i++) {
                            JSONObject item = places.optJSONObject(i);
                            if (item == null) continue;
                            double lat = item.optDouble("lat", Double.NaN);
                            double lng = item.optDouble("lng", Double.NaN);
                            if (GoogleMapProjection.validCoordinate(lat, lng)) {
                                double[] wgs = GoogleMapProjection.gcj02ToWgs84(lat, lng);
                                item.put("lat", wgs[0]).put("lng", wgs[1]).put("coordinateSystem", "wgs84");
                            }
                            JSONObject extent = item.optJSONObject("bounds");
                            if (extent != null) {
                                double s = extent.optDouble("south", Double.NaN);
                                double w = extent.optDouble("west", Double.NaN);
                                double n = extent.optDouble("north", Double.NaN);
                                double e = extent.optDouble("east", Double.NaN);
                                if (GoogleMapProjection.validCoordinate(s, w) && GoogleMapProjection.validCoordinate(n, e)) {
                                    double[] sw = GoogleMapProjection.gcj02ToWgs84(s, w);
                                    double[] ne = GoogleMapProjection.gcj02ToWgs84(n, e);
                                    extent.put("south", sw[0]).put("west", sw[1]).put("north", ne[0]).put("east", ne[1]);
                                }
                            }
                        }
                        JSONObject detail = new JSONObject().put("request", requestId).put("places", places);
                        callbacks.nativeEvent("album-place-results", detail.toString());
                        return;
                    }
                    // Fallback to Android system Geocoder if Google Geocoding/Places API is not enabled on the key.
                    fallbackSystemGeocode(generation, requestId, activeSearchKeyword, error);
                } catch (JSONException failure) {
                    fallbackSystemGeocode(generation, requestId, activeSearchKeyword, error);
                }
            });
        }
    }

    private void updateCameraState(double lat, double lng, double zoom,
            double west, double south, double east, double north) {
        if (GoogleMapProjection.validCoordinate(lat, lng)) {
            cameraLat = lat;
            cameraLng = lng;
        }
        if (Double.isFinite(zoom) && zoom >= 1.0 && zoom <= 22.0) {
            cameraZoom = zoom;
        }
        if (Double.isFinite(west) && Double.isFinite(south) && Double.isFinite(east) && Double.isFinite(north)
                && south <= north) {
            cameraBounds = new double[] { west, south, east, north };
        }
    }

    private double[] currentVisibleBounds() {
        double[] raw = null;
        if (view != null && view.getWidth() > 0 && view.getHeight() > 0) {
            float density = activity.getResources().getDisplayMetrics().density;
            raw = GoogleMapProjection.visibleBounds(
                    cameraLat, cameraLng, cameraZoom, view.getWidth(), view.getHeight(), density);
        }
        if (raw == null) raw = cameraBounds;
        if (raw == null) return null;
        if (raw[0] <= -179.9 && raw[2] >= 179.9) return raw;
        double[] sw = fromGoogle(raw[1], raw[0]);
        double[] ne = fromGoogle(raw[3], raw[2]);
        return new double[] { sw[1], Math.min(sw[0], ne[0]), ne[1], Math.max(sw[0], ne[0]) };
    }

    private Point projectToScreen(double lat, double lng) {
        if (view == null || view.getWidth() <= 0 || view.getHeight() <= 0) return null;
        float density = activity.getResources().getDisplayMetrics().density;
        double[] g = toGoogle(lat, lng);
        return GoogleMapProjection.toScreen(
                g[0], g[1], cameraLat, cameraLng, cameraZoom, view.getWidth(), view.getHeight(), density);
    }

    private void reportDetailBounds() {
        double[] area = currentVisibleBounds();
        if (area == null) return;
        String payload = new JSONArray(Arrays.asList(area[0], area[1], area[2], area[3])).toString();
        callbacks.nativeEvent("album-map-detail", payload);
        callbacks.nativeEvent("album-browse-viewport", payload);
    }

    private void reportViewport() {
        double[] area = currentVisibleBounds();
        if (area == null) return;
        callbacks.nativeEvent("album-map-viewport",
                new JSONArray(Arrays.asList(area[0], area[1], area[2], area[3])).toString());
    }

    private void finishGesture() {
        if (!touched) return;
        touched = false;
        boolean dragged = moved;
        moved = false;
        cameraSettled = false;
        if (dragged && route.isEmpty()) reportViewport();
    }

    private boolean forMap(JSONObject command) {
        return view != null && loaded && command.optLong("instance") == instanceSequence;
    }

    private boolean acceptScope(JSONObject command, long sequence) {
        if (!forMap(command)) return false;
        String incoming = command.optString("scope");
        if (incoming.isEmpty()) return false;
        if (!incoming.equals(scope)) {
            scope = incoming;
            firstPosition = true;
            touched = false;
            pendingTarget = 0;
            pendingTargetLat = Double.NaN;
            pendingTargetLng = Double.NaN;
            displayedTarget = 0;
            clearDeviceCameraHold();
        }
        return true;
    }

    private Position readPosition(JSONObject point) {
        if (point == null) return null;
        String id = point.optString("id");
        double lat = point.optDouble("lat", Double.NaN);
        double lng = point.optDouble("lng", Double.NaN);
        if (id.isEmpty() || !GoogleMapProjection.validCoordinate(lat, lng)) return null;
        String sample = point.optString("sample");
        return new Position(id, lat, lng, sample.isEmpty() ? null : sample);
    }

    void update(JSONObject command) {
        long sequence = command.optLong("sequence");
        if (sequence <= photoSequence || !acceptScope(command, sequence)) return;
        photoSequence = sequence;
        current = readPosition(command.optJSONObject("anchor"));
        boolean hold = command.optBoolean("hold");
        boolean canFollow = !hold || command.optBoolean("followOutside");
        boolean deviceHolds = deviceHoldPhotoId != null && current != null && deviceHoldPhotoId.equals(current.id);
        if (current != null && route.isEmpty() && pendingTarget == 0 && !touched && canFollow && !deviceHolds) {
            Point screen = projectToScreen(current.lat, current.lng);
            if (firstPosition && !hold) {
                firstPosition = false;
                moveCamera(current.lat, current.lng, 14.0, false);
            } else if (screen != null && view != null
                    && (screen.x < view.getWidth() * .275 || screen.x > view.getWidth() * .725
                    || screen.y < view.getHeight() * .275 || screen.y > view.getHeight() * .725)) {
                moveCamera(current.lat, current.lng, Double.NaN, true);
            }
        }
        scheduleRender();
    }

    void updateHeat(JSONObject command) {
        long sequence = command.optLong("sequence");
        JSONArray buckets = command.optJSONArray("buckets");
        if (buckets == null || buckets.length() > MAX_HEAT_BUCKETS
                || sequence <= heatSequence || !acceptScope(command, sequence)) return;
        heatSequence = sequence;
        Map<Long, HeatLocation> updated = new LinkedHashMap<>();
        for (int i = 0; i < buckets.length(); i++) {
            JSONArray bucket = buckets.optJSONArray(i);
            if (bucket == null || bucket.length() != 3) continue;
            int lat = bucket.optInt(0, Integer.MAX_VALUE);
            int lng = bucket.optInt(1, Integer.MAX_VALUE);
            int count = bucket.optInt(2);
            if (lat < -90 * HEAT_COORDINATE_SCALE || lat > 90 * HEAT_COORDINATE_SCALE
                    || lng < -180 * HEAT_COORDINATE_SCALE || lng > 180 * HEAT_COORDINATE_SCALE || count < 1) continue;
            long key = ((long) lat << 32) | (lng & 0xffffffffL);
            updated.put(key, new HeatLocation(lat / HEAT_COORDINATE_SCALE, lng / HEAT_COORDINATE_SCALE, count));
        }
        hotspots = updated;
        syncHeatToJs();
        scheduleRender();
        callbacks.nativeEvent("album-map-heat-ready",
                new JSONArray(Arrays.asList(sequence, buckets.length())).toString());
    }

    private void syncHeatToJs() {
        if (view == null || !loaded) return;
        JSONArray pts = new JSONArray();
        try {
            for (HeatLocation item : hotspots.values()) {
                double[] g = toGoogle(item.lat, item.lng);
                pts.put(new JSONArray().put(g[0]).put(g[1]).put(item.count));
            }
        } catch (JSONException ignored) { }
        eval("window.__sgApi&&window.__sgApi.setHeat("
                + pts.toString() + "," + (darkMode || satelliteMode) + "," + (!route.isEmpty()) + ")");
    }

    void updateTrailStyle(JSONObject command) {
        long sequence = command.optLong("sequence");
        if (!forMap(command) || sequence <= trailStyleSequence) return;
        trailStyleSequence = sequence;
        int light = configuredColor(command.optString("light"), trailLight);
        int dark = configuredColor(command.optString("dark"), trailDark);
        int width = Math.max(2, Math.min(7, command.optInt("width", 4)));
        boolean glow = command.optBoolean("glow", true);
        boolean styleChanged = light != trailLight || dark != trailDark || width != trailWidth || glow != trailGlow;
        if (styleChanged) {
            trailLight = light;
            trailDark = dark;
            trailWidth = width;
            trailGlow = glow;
            syncRouteToJs();
        }
        boolean simplify = command.optBoolean("simplifyLabels");
        if (simplify != simplifyTrailLabels) {
            simplifyTrailLabels = simplify;
            applyMapTheme();
        }
        String nextSkin = command.optString("themeSkin", command.optBoolean("retroSnake") ? "gameboy" : "warm");
        if (nextSkin == null || nextSkin.isEmpty()) nextSkin = "warm";
        if (!nextSkin.equals(themeSkin)) {
            themeSkin = nextSkin;
            if (layer != null) layer.setThemeSkin(themeSkin);
            applyMapTheme();
            scheduleRender();
        }
    }

    private static int configuredColor(String value, int fallback) {
        return value.matches("#[0-9A-Fa-f]{6}") ? Color.parseColor(value) : fallback;
    }

    private String trailColorHex() {
        int rgb = (darkMode || satelliteMode ? trailDark : trailLight) & 0xffffff;
        return String.format(Locale.US, "#%06x", rgb);
    }

    void updateBubbleStyle(JSONObject command) {
        long sequence = command.optLong("sequence");
        if (!forMap(command) || sequence <= bubbleStyleSequence) return;
        String shape = command.optString("shape");
        String size = command.optString("size");
        if (!(shape.equals("circle") || shape.equals("rounded") || shape.equals("square"))
                || !(size.equals("small") || size.equals("medium") || size.equals("large") || wideBubble(size))) return;
        bubbleStyleSequence = sequence;
        bubbleShape = shape;
        boolean refreshImage = wideBubble(bubbleSize) != wideBubble(size);
        bubbleSize = size;
        if (layer != null) {
            layer.setBubbleStyle(shape, size);
            if (refreshImage && (privacyEmoji.isEmpty() || privacyFaceOnly)) {
                recentThumbnails.clear();
                pendingThumbnail = null;
                loadThumbnail(photoAnchor());
            }
        }
    }

    private static boolean wideBubble(String size) {
        return size.equals("xlarge") || size.equals("scenic");
    }

    void updateTrailContext(JSONObject command) {
        long sequence = command.optLong("sequence");
        if (!forMap(command) || sequence <= trailContextSequence) return;
        trailContextSequence = sequence;
        JSONObject context = command.optJSONObject("context");
        String signature = context == null ? "" : context.toString();
        if (signature.equals(trailContextSignature)) return;
        trailContextReadouts = Collections.emptyList();
        trailContextWeather = null;
        trailContextEffects = false;
        trailContextAnimate = false;
        trailContextSignature = signature;
        if (context != null) {
            trailContextReadouts = MapText.read(context.optJSONArray("readouts"), context.optString("language"));
            JSONObject weather = context.optJSONObject("weather");
            if (weather != null) {
                String kind = weather.optString("kind");
                String thermal = weather.optString("thermal");
                double opacity = context.optDouble("weatherOpacity", .45);
                trailContextWeather = new MapWeather.Reading(
                        Arrays.asList("sun", "cloud", "rain", "snow", "fog", "storm").contains(kind) ? kind : "none",
                        Arrays.asList("hot", "cold").contains(thermal) ? thermal : "normal",
                        (float) (Double.isFinite(opacity) ? Math.max(.2, Math.min(.8, opacity)) : .45));
            }
            trailContextEffects = context.optBoolean("effects");
            trailContextAnimate = context.optBoolean("animate");
        }
        scheduleRender();
    }

    void searchPlace(JSONObject command) {
        if (!forMap(command) || command.optLong("sequence") <= searchSequence) return;
        searchSequence = command.optLong("sequence");
        int request = command.optInt("request");
        String keyword = command.optString("keyword").trim();
        if (request <= 0 || keyword.isEmpty() || keyword.length() > 80 || !hasKey() || !hasConsent()) return;
        activeSearchRequest = request;
        activeSearchKeyword = keyword;
        eval("window.__sgApi&&window.__sgApi.searchPlaces(" + request + "," + JSONObject.quote(keyword) + ")");
    }

    void cancelPlaceSearch(long instance, long sequence) {
        if (instance != instanceSequence || sequence <= searchSequence) return;
        searchSequence = sequence;
        activeSearchRequest = 0;
        activeSearchKeyword = "";
    }

    private void fallbackSystemGeocode(long generation, int requestId, String keyword, String googleError) {
        if (!Geocoder.isPresent() || keyword == null || keyword.isEmpty()) {
            emitSearchResult(requestId, new JSONArray(),
                    googleError == null || googleError.isEmpty() ? null : googleError);
            return;
        }
        geocodePool.submit(() -> {
            JSONArray places = new JSONArray();
            String error = null;
            try {
                Geocoder geocoder = new Geocoder(activity, Locale.getDefault());
                @SuppressWarnings("deprecation")
                List<Address> addresses = geocoder.getFromLocationName(keyword, 8);
                if (addresses != null) {
                    for (int i = 0; i < addresses.size(); i++) {
                        Address addr = addresses.get(i);
                        if (addr == null || !addr.hasLatitude() || !addr.hasLongitude()) continue;
                        String name = addr.getFeatureName();
                        if (name == null || name.isEmpty()) name = addr.getLocality();
                        if (name == null || name.isEmpty()) name = addr.getAdminArea();
                        if (name == null || name.isEmpty()) name = keyword;
                        String line = addr.getMaxAddressLineIndex() >= 0 ? addr.getAddressLine(0) : "";
                        JSONObject item = new JSONObject()
                                .put("id", "sys-" + i)
                                .put("name", name)
                                .put("detail", line != null && !line.equals(name) ? line : "")
                                .put("lat", addr.getLatitude())
                                .put("lng", addr.getLongitude())
                                .put("zoom", 12)
                                .put("coordinateSystem", "wgs84");
                        places.put(item);
                    }
                }
            } catch (Exception ignored) {
                error = googleError == null || googleError.isEmpty() ? "地点搜索暂时不可用" : googleError;
            }
            final String finalError = places.length() == 0 ? error : null;
            handler.post(() -> {
                if (generation != mapGeneration || requestId != activeSearchRequest) return;
                emitSearchResult(requestId, places, finalError);
            });
        });
    }

    private void emitSearchResult(int requestId, JSONArray places, String error) {
        try {
            JSONObject detail = new JSONObject().put("request", requestId).put("places", places);
            if (error != null && !error.isEmpty()) detail.put("error", error);
            callbacks.nativeEvent("album-place-results", detail.toString());
        } catch (JSONException failure) {
            callbacks.recordMapException(failure);
        }
    }

    void showPlace(JSONObject command) {
        if (!forMap(command) || command.optLong("sequence") <= targetSequence) return;
        targetSequence = command.optLong("sequence");
        JSONObject place = command.optJSONObject("place");
        if (place == null) {
            pendingTarget = 0;
            pendingTargetLat = Double.NaN;
            pendingTargetLng = Double.NaN;
            displayedTarget = 0;
            return;
        }
        double lat = place.optDouble("lat", Double.NaN);
        double lng = place.optDouble("lng", Double.NaN);
        double zoom = place.optDouble("zoom", 12.0);
        int request = command.optInt("request");
        if (!GoogleMapProjection.validCoordinate(lat, lng) || !Double.isFinite(zoom)
                || zoom < 2 || zoom > 20 || request <= 0 || request == displayedTarget) return;
        pendingTarget = request;
        displayedTarget = request;
        pendingTargetLat = lat;
        pendingTargetLng = lng;
        firstPosition = false;
        touched = false;
        JSONObject extent = place.optJSONObject("bounds");
        if (extent != null) {
            double south = extent.optDouble("south", Double.NaN);
            double west = extent.optDouble("west", Double.NaN);
            double north = extent.optDouble("north", Double.NaN);
            double east = extent.optDouble("east", Double.NaN);
            if (GoogleMapProjection.validCoordinate(south, west) && GoogleMapProjection.validCoordinate(north, east)
                    && south < north && west < east) {
                double[] sw = toGoogle(south, west);
                double[] ne = toGoogle(north, east);
                eval("window.__sgApi&&window.__sgApi.fitBounds("
                        + sw[0] + "," + sw[1] + "," + ne[0] + "," + ne[1] + ",32,16)");
            } else {
                moveCamera(lat, lng, zoom, false);
            }
        } else {
            moveCamera(lat, lng, zoom, false);
        }
        handler.postDelayed(() -> {
            if (view != null && pendingTarget == request) reportPlaceArea();
        }, 420);
    }

    private void reportPlaceArea() {
        if (pendingTarget == 0 || !GoogleMapProjection.validCoordinate(pendingTargetLat, pendingTargetLng)) return;
        double[] area = currentVisibleBounds();
        if (area == null) return;
        callbacks.nativeEvent("album-place-area", new JSONArray(Arrays.asList(
                pendingTarget, area[0], area[1], area[2], area[3], pendingTargetLat, pendingTargetLng)).toString());
        pendingTarget = 0;
        pendingTargetLat = Double.NaN;
        pendingTargetLng = Double.NaN;
    }

    private void moveCamera(double lat, double lng, double zoom, boolean animate) {
        if (!GoogleMapProjection.validCoordinate(lat, lng)) return;
        double[] g = toGoogle(lat, lng);
        cameraLat = g[0];
        cameraLng = g[1];
        if (Double.isFinite(zoom)) cameraZoom = Math.max(2.0, Math.min(20.0, zoom));
        String zoomArg = Double.isFinite(zoom) ? String.valueOf(cameraZoom) : "null";
        eval("window.__sgApi&&window.__sgApi.setView(" + g[0] + "," + g[1] + "," + zoomArg + "," + animate + ")");
    }

    void locate(long instance) {
        if (view == null || !loaded || instance != instanceSequence) return;
        touched = false;
        if (current != null) moveCamera(current.lat, current.lng, Double.NaN, true);
    }

    void showDevicePosition(JSONObject command) {
        if (!forMap(command) || command.optLong("sequence") <= deviceSequence) return;
        deviceSequence = command.optLong("sequence");
        double lat = command.optDouble("lat", Double.NaN);
        double lng = command.optDouble("lng", Double.NaN);
        double accuracy = command.optDouble("accuracy", Double.NaN);
        if (!GoogleMapProjection.validCoordinate(lat, lng) || !Double.isFinite(accuracy)
                || accuracy < 0 || accuracy > 100_000) return;
        deviceLat = lat;
        deviceLng = lng;
        deviceAccuracy = accuracy;
        syncDeviceLocationToJs();
        touched = false;
        deviceHoldRoute = trailId;
        deviceHoldStep = route.isEmpty() ? -1 : trailStep;
        deviceHoldPhotoId = route.isEmpty() && current != null ? current.id : null;
        moveCamera(lat, lng, Double.NaN, true);
    }

    private void clearDeviceCameraHold() {
        deviceHoldRoute = 0;
        deviceHoldStep = -1;
        deviceHoldPhotoId = null;
    }

    // ---- Trail Playback ----

    void updateTrail(JSONObject command) {
        if (!forMap(command) || command.optLong("sequence") <= trailSequence) return;
        trailSequence = command.optLong("sequence");
        JSONArray points = command.optJSONArray("points");
        long id = command.optLong("route");
        if (id == 0) {
            clearTrail();
            return;
        }
        long incomingTripId = command.optLong("tripId", id);
        if (incomingTripId <= 0) incomingTripId = id;
        boolean initializing = id != trailId || command.optBoolean("reset")
                || (trailTripId != 0 && trailTripId != incomingTripId);
        boolean sameLogicalTrip = trailTripId != 0 && trailTripId == incomingTripId;
        if (command.optBoolean("reset") && points == null) {
            requestTrailSync(id);
            return;
        }
        if (points != null) {
            int start = command.optInt("start", -1);
            int total = command.optInt("total", initializing ? -1 : routeTotal);
            if (points.length() < 1 || points.length() > MAX_ROUTE_CHUNK || start < 0
                    || total < 1 || total > MAX_ROUTE_POINTS || start + points.length() > total) {
                requestTrailSync(id);
                return;
            }
            if ((initializing && start != 0) || (!initializing && (total != routeTotal || start > route.size()))) {
                requestTrailSync(id);
                return;
            }
            List<Coord> incoming = new ArrayList<>(points.length());
            for (int i = 0; i < points.length(); i++) {
                JSONArray pair = points.optJSONArray(i);
                if (pair == null || pair.length() < 2) { requestTrailSync(id); return; }
                double lat = pair.optDouble(0, Double.NaN);
                double lng = pair.optDouble(1, Double.NaN);
                if (!GoogleMapProjection.validCoordinate(lat, lng)) { requestTrailSync(id); return; }
                incoming.add(new Coord(lat, lng));
            }
            List<Integer> incomingBreaks = readRouteBreaks(command.optJSONArray("breaks"), start, start + incoming.size());
            boolean incomingEdgeModel = command.has("edges");
            List<RouteEdge> incomingEdges = readRouteEdges(command.optJSONArray("edges"), start, start + incoming.size());
            if (incomingBreaks == null || incomingEdges == null) { requestTrailSync(id); return; }

            int overlap = initializing ? 0 : Math.min(route.size() - start, incoming.size());
            if (initializing) {
                int prevScene = trailCameraScene;
                double prevSuggestion = trailCameraSuggestion;
                clearTrail();
                if (sameLogicalTrip) {
                    trailCameraScene = prevScene;
                    trailCameraSuggestion = prevSuggestion;
                }
                route = new ArrayList<>(total);
                routeEdges.clear();
                routeEdges.addAll(Collections.nCopies(total, null));
                routeTotal = total;
                trailId = id;
                trailTripId = incomingTripId;
                touched = false;
                pendingTarget = 0;
                firstPosition = false;
            }
            routeEdgeModel |= incomingEdgeModel;
            for (int i = overlap; i < incoming.size(); i++) route.add(incoming.get(i));
            for (RouteEdge edge : incomingEdges) routeEdges.set(edge.index, edge);
            for (int value : incomingBreaks) {
                if (Collections.binarySearch(routeBreaks, value) < 0) routeBreaks.add(value);
            }
            Collections.sort(routeBreaks);
            if (initializing && !sameLogicalTrip && !command.has("cameraSpanMeters")) {
                fitInitialTrail(incoming);
                fittedTrailId = trailId;
            }
            if (initializing) syncHeatToJs();
        } else if (id != trailId) {
            requestTrailSync(id);
            return;
        }
        if (command.optBoolean("prepare")) return;
        if (route.isEmpty()) { requestTrailSync(id); return; }
        int step = command.optInt("step", -1);
        if (step < 0 || step >= route.size()) { requestTrailSync(id); return; }

        showTrailStep(command, step);
    }

    private void showTrailStep(JSONObject command, int step) {
        updateTrailAppearance(command);
        if (command.has("showLine")) {
            boolean showLine = command.optBoolean("showLine");
            if (showLine != routeLineVisible) {
                routeLineVisible = showLine;
                eval("window.__sgApi&&window.__sgApi.setRouteVisible(" + routeLineVisible + ")");
            }
        }
        if (command.has("showPhoto")) {
            routePhotoVisible = command.optBoolean("showPhoto");
        }
        int previousStep = trailStep;
        long previousSeek = trailSeek;
        trailStep = step;
        trailSeek = command.optLong("seek");
        trailPhoto = readPosition(command.optJSONObject("anchor"));
        boolean sequential = previousSeek == trailSeek && step == previousStep + 1 && step > 0;
        int duration = Math.max(0, Math.min(12_000, command.optInt("duration", 0)));
        boolean roadFollow = command.optBoolean("roadFollow");

        RouteEdge activeEdge = step >= 0 && step < routeEdges.size() ? routeEdges.get(step) : null;
        Coord target = (activeEdge != null && activeEdge.geometry != null && !activeEdge.geometry.isEmpty())
                ? activeEdge.geometry.get(activeEdge.geometry.size() - 1)
                : route.get(step);
        List<Coord> activeGeometry = sequential ? edgePoints(step) : null;
        String activeKind = segmentKind(step);
        boolean jumpBreak = activeGeometry == null || activeGeometry.size() < 2
                || (!routeEdgeModel && isRouteBreak(step));
        if (!sequential || duration <= 0 || jumpBreak) {
            finishTrailAnimation();
            trailVisualPosition = target;
            trailLineStep = step;
            syncRouteToJs();
            if (sequential && previousStep >= 0 && previousStep < route.size() && resumed && view != null && view.isShown()) {
                Coord prev = route.get(previousStep);
                double directDist = GoogleMapProjection.distanceMeters(prev.lat, prev.lng, target.lat, target.lng);
                if (directDist >= 15.0) {
                    callbacks.hapticTrailMove(directDist, duration, activeKind);
                }
            }
        } else {
            trailLineStep = previousStep;
            syncRouteToJs();
            animateTrail(activeGeometry, activeKind, duration, roadFollow);
        }

        // Camera framing for trail playback
        double spanMeters = command.optDouble("cameraSpanMeters", Double.NaN);
        int scene = command.optInt("cameraScene", -1);
        boolean autoFrame = Double.isFinite(spanMeters) && spanMeters > 0 && scene >= 0;
        if (!fingerDown && !touched) {
            if (autoFrame && (scene != trailCameraScene || Math.abs(spanMeters - trailCameraSuggestion) > 10)) {
                trailCameraScene = scene;
                trailCameraSuggestion = spanMeters;
                float density = activity.getResources().getDisplayMetrics().density;
                int w = view != null && view.getWidth() > 0 ? view.getWidth() : 1080;
                double zoom = GoogleMapProjection.zoomForSpanMeters(spanMeters, target.lat, w, density);
                moveCamera(target.lat, target.lng, zoom, command.optBoolean("cameraMotion"));
            } else {
                Point p = projectToScreen(target.lat, target.lng);
                if (p == null || view == null || p.x < view.getWidth() * .2 || p.x > view.getWidth() * .8
                        || p.y < view.getHeight() * .2 || p.y > view.getHeight() * .8) {
                    moveCamera(target.lat, target.lng, Double.NaN, true);
                }
            }
        }

        prepareTrailFrame(command.optInt("photoWaitMs", 0));
        scheduleRender();
    }

    private void animateTrail(List<Coord> geometry, String kind, int duration, boolean roadFollow) {
        cancelTrailAnimation();
        if (geometry.size() < 2) {
            trailVisualPosition = route.get(trailStep);
            trailLineStep = trailStep;
            syncRouteToJs();
            return;
        }
        final long token = ++trailAnimationToken;
        roadFollowInterrupted = false;
        double[] cumulative = new double[geometry.size()];
        for (int i = 1; i < geometry.size(); i++) {
            Coord a = geometry.get(i - 1);
            Coord b = geometry.get(i);
            cumulative[i] = cumulative[i - 1] + GoogleMapProjection.distanceMeters(a.lat, a.lng, b.lat, b.lng);
        }
        final double totalLength = cumulative[cumulative.length - 1];
        final long[] lastProgressPush = { 0L };
        ValueAnimator animator = ValueAnimator.ofFloat(0f, 1f);
        animator.setDuration(duration);
        animator.addUpdateListener(anim -> {
            if (token != trailAnimationToken) return;
            float frac = (Float) anim.getAnimatedValue();
            Coord pos = interpolateGeometry(geometry, cumulative, totalLength, frac);
            trailVisualPosition = pos;
            if (layer != null) {
                Point pt = projectToScreen(pos.lat, pos.lng);
                layer.trailPoint(pt, frac);
            }
            long now = SystemClock.uptimeMillis();
            if (routeLineVisible && view != null && loaded && (now - lastProgressPush[0] >= 33L || frac >= 0.99f)) {
                lastProgressPush[0] = now;
                pushProgressLine(geometry, cumulative, totalLength, frac, kind);
            }
            if (roadFollow && !roadFollowInterrupted && !fingerDown && !touched) {
                Point p = projectToScreen(pos.lat, pos.lng);
                if (p != null && view != null
                        && (p.x < view.getWidth() * .25 || p.x > view.getWidth() * .75
                        || p.y < view.getHeight() * .25 || p.y > view.getHeight() * .75)) {
                    moveCamera(pos.lat, pos.lng, Double.NaN, false);
                }
            }
        });
        animator.addListener(new AnimatorListenerAdapter() {
            @Override public void onAnimationEnd(Animator animation) {
                if (token != trailAnimationToken) return;
                trailAnimator = null;
                clearProgressLine();
                trailVisualPosition = geometry.get(geometry.size() - 1);
                trailLineStep = trailStep;
                syncRouteToJs();
                scheduleRender();
            }
        });
        trailAnimator = animator;
        animator.start();
        callbacks.hapticTrailMove(totalLength, duration, kind);
    }

    private void pushProgressLine(List<Coord> geometry, double[] cumulative, double totalLength, float fraction, String kind) {
        if (view == null || !loaded || geometry.size() < 2) return;
        JSONArray pts = new JSONArray();
        try {
            double[] first = toGoogle(geometry.get(0).lat, geometry.get(0).lng);
            pts.put(new JSONArray().put(first[0]).put(first[1]));
            double target = totalLength * Math.max(0f, Math.min(1f, fraction));
            for (int i = 1; i < geometry.size(); i++) {
                if (cumulative[i] < target) {
                    double[] g = toGoogle(geometry.get(i).lat, geometry.get(i).lng);
                    pts.put(new JSONArray().put(g[0]).put(g[1]));
                } else {
                    double segLen = cumulative[i] - cumulative[i - 1];
                    double local = segLen > 0 ? Math.max(0.0, Math.min(1.0, (target - cumulative[i - 1]) / segLen)) : 1.0;
                    Coord a = geometry.get(i - 1);
                    Coord b = geometry.get(i);
                    double[] g = toGoogle(a.lat + (b.lat - a.lat) * local, a.lng + (b.lng - a.lng) * local);
                    pts.put(new JSONArray().put(g[0]).put(g[1]));
                    break;
                }
            }
            if (pts.length() < 2) return;
            String color = trailColorHex();
            eval("window.__sgApi&&window.__sgApi.setProgressLine("
                    + pts.toString() + "," + JSONObject.quote(kind != null ? kind : "road")
                    + "," + JSONObject.quote(color) + "," + JSONObject.quote(color)
                    + "," + trailWidth + "," + trailGlow + "," + routeLineVisible + ")");
        } catch (JSONException ignored) { }
    }

    private void clearProgressLine() {
        if (view != null && loaded) {
            eval("window.__sgApi&&window.__sgApi.setProgressLine([],\"road\",\"#000000\",\"#000000\",4,false,false)");
        }
    }

    private static Coord interpolateGeometry(List<Coord> geometry, double[] cumulative, double totalLength, float fraction) {
        if (fraction <= 0f || totalLength <= 0.0) return geometry.get(0);
        if (fraction >= 1f) return geometry.get(geometry.size() - 1);
        double target = totalLength * fraction;
        int idx = 1;
        while (idx < cumulative.length - 1 && cumulative[idx] < target) idx++;
        double segLen = cumulative[idx] - cumulative[idx - 1];
        double local = segLen > 0 ? (target - cumulative[idx - 1]) / segLen : 1.0;
        Coord a = geometry.get(idx - 1);
        Coord b = geometry.get(idx);
        return new Coord(a.lat + (b.lat - a.lat) * local, a.lng + (b.lng - a.lng) * local);
    }

    private void cancelTrailAnimation() {
        trailAnimationToken++;
        callbacks.hapticTrailCancel();
        if (trailAnimator != null) {
            ValueAnimator old = trailAnimator;
            trailAnimator = null;
            old.cancel();
        }
        clearProgressLine();
    }

    private void finishTrailAnimation() {
        cancelTrailAnimation();
        if (!route.isEmpty() && trailStep >= 0 && trailStep < route.size()) {
            RouteEdge edge = trailStep < routeEdges.size() ? routeEdges.get(trailStep) : null;
            trailVisualPosition = (edge != null && edge.geometry != null && !edge.geometry.isEmpty())
                    ? edge.geometry.get(edge.geometry.size() - 1)
                    : route.get(trailStep);
            trailLineStep = trailStep;
        }
    }

    private List<Coord> edgePoints(int end) {
        RouteEdge edge = end >= 0 && end < routeEdges.size() ? routeEdges.get(end) : null;
        if (edge != null && edge.geometry != null && edge.geometry.size() >= 2) return edge.geometry;
        if (routeEdgeModel) return null;
        if (end <= 0 || end >= route.size() || isRouteBreak(end)) return null;
        List<Coord> pair = new ArrayList<>(2);
        pair.add(route.get(end - 1));
        pair.add(route.get(end));
        return pair;
    }

    private String segmentKind(int step) {
        RouteEdge edge = step >= 0 && step < routeEdges.size() ? routeEdges.get(step) : null;
        return edge != null && edge.kind != null ? edge.kind : "road";
    }

    private boolean isRouteBreak(int step) {
        return Collections.binarySearch(routeBreaks, step) >= 0;
    }

    private void syncRouteToJs() {
        if (view == null || !loaded) return;
        if (route.isEmpty() || trailLineStep < 1) {
            eval("window.__sgApi&&window.__sgApi.clearTrail()");
            return;
        }
        int endStep = Math.min(trailLineStep, route.size() - 1);
        JSONArray parts = new JSONArray();
        JSONArray emojis = new JSONArray();
        try {
            List<Coord> run = new ArrayList<>();
            String runKind = null;
            for (int i = 1; i <= endStep; i++) {
                List<Coord> geom = edgePoints(i);
                if (geom == null || geom.size() < 2) {
                    flushPart(parts, run, runKind);
                    run.clear();
                    runKind = null;
                    continue;
                }
                RouteEdge edge = i < routeEdges.size() ? routeEdges.get(i) : null;
                String kind = edge != null && edge.kind != null ? edge.kind : "road";
                if (edge != null && edge.emoji != null && !edge.emoji.isEmpty()) {
                    Coord mid = geom.get(geom.size() / 2);
                    double[] gm = toGoogle(mid.lat, mid.lng);
                    emojis.put(new JSONObject().put("lat", gm[0]).put("lng", gm[1]).put("emoji", edge.emoji));
                }
                if ("transfer".equals(kind)) {
                    flushPart(parts, run, runKind);
                    run.clear();
                    runKind = null;
                    flushPart(parts, geom, kind);
                } else {
                    if (runKind != null && !runKind.equals(kind)) {
                        flushPart(parts, run, runKind);
                        run.clear();
                    }
                    runKind = kind;
                    if (run.isEmpty()) run.addAll(geom);
                    else {
                        for (int k = 1; k < geom.size(); k++) run.add(geom.get(k));
                    }
                }
            }
            flushPart(parts, run, runKind);
            String color = trailColorHex();
            eval("window.__sgApi&&window.__sgApi.setRouteParts("
                    + parts.toString() + "," + JSONObject.quote(color) + "," + JSONObject.quote(color)
                    + "," + trailWidth + "," + trailGlow + "," + routeLineVisible + ")");
            eval("window.__sgApi&&window.__sgApi.setEmojiMarkers("
                    + emojis.toString() + "," + routeLineVisible + ")");
        } catch (JSONException failure) {
            callbacks.recordMapException(failure);
        }
    }

    private void flushPart(JSONArray parts, List<Coord> coords, String kind) throws JSONException {
        if (coords.size() < 2 || kind == null) return;
        JSONArray pts = new JSONArray();
        for (Coord c : coords) {
            double[] g = toGoogle(c.lat, c.lng);
            pts.put(new JSONArray().put(g[0]).put(g[1]));
        }
        parts.put(new JSONObject().put("kind", kind).put("points", pts));
    }

    private void fitInitialTrail(List<Coord> points) {
        if (points.isEmpty()) return;
        if (points.size() == 1) {
            moveCamera(points.get(0).lat, points.get(0).lng, 13.0, false);
            return;
        }
        double south = 90, north = -90, west = 180, east = -180;
        for (Coord c : points) {
            if (c.lat < south) south = c.lat;
            if (c.lat > north) north = c.lat;
            if (c.lng < west) west = c.lng;
            if (c.lng > east) east = c.lng;
        }
        if (south < north && west < east) {
            double[] sw = toGoogle(south, west);
            double[] ne = toGoogle(north, east);
            eval("window.__sgApi&&window.__sgApi.fitBounds(" + sw[0] + "," + sw[1] + "," + ne[0] + "," + ne[1] + ",40,14)");
        } else {
            moveCamera(points.get(0).lat, points.get(0).lng, 13.0, false);
        }
    }

    private void requestTrailSync(long id) {
        callbacks.nativeEvent("album-map-trail-sync",
                new JSONArray(Arrays.asList(id, id == trailId ? route.size() : 0)).toString());
    }

    private void prepareTrailFrame(int photoWaitMs) {
        cancelTrailFrameTimeout();
        trailFrameVersion++;
        trailFrameRoute = trailId;
        trailFrameStep = trailStep;
        trailFrameSeek = trailSeek;
        trailFrameEmitted = false;
        boolean needsPhoto = routePhotoVisible && photoAnchor() != null
                && (privacyEmoji.isEmpty() || privacyFaceOnly || privacyMosaic);
        trailFramePhotoReady = !needsPhoto;
        if (!needsPhoto) {
            emitTrailFrameIfReady();
            return;
        }
        loadThumbnail(photoAnchor());
        if (!thumbnailLoading) {
            trailFramePhotoReady = true;
            emitTrailFrameIfReady();
            return;
        }
        long version = trailFrameVersion;
        int wait = Math.max(80, Math.min(2500, photoWaitMs > 0 ? photoWaitMs : 450));
        trailFrameTimeout = () -> {
            if (version != trailFrameVersion) return;
            trailFramePhotoReady = true;
            emitTrailFrameIfReady();
        };
        handler.postDelayed(trailFrameTimeout, wait);
    }

    private void emitTrailFrameIfReady() {
        if (trailFrameEmitted || !trailFramePhotoReady || trailFrameRoute == 0) return;
        trailFrameEmitted = true;
        cancelTrailFrameTimeout();
        callbacks.nativeEvent("album-map-trail-frame",
                new JSONArray(Arrays.asList(trailFrameRoute, trailFrameStep, trailFrameSeek)).toString());
    }

    private void cancelTrailFrameTimeout() {
        if (trailFrameTimeout != null) {
            handler.removeCallbacks(trailFrameTimeout);
            trailFrameTimeout = null;
        }
    }

    private void clearTrail() {
        cancelTrailAnimation();
        cancelTrailFrameTimeout();
        trailFrameVersion++;
        trailFrameRoute = 0;
        trailFrameEmitted = false;
        trailId = 0;
        trailTripId = 0;
        trailStep = 0;
        trailSeek = 0;
        trailLineStep = -1;
        routeTotal = 0;
        route.clear();
        routeBreaks.clear();
        routeEdges.clear();
        routeEdgeModel = false;
        trailPhoto = null;
        trailVisualPosition = null;
        trailCameraScene = -1;
        trailCameraSuggestion = Double.NaN;
        fittedTrailId = 0;
        if (layer != null) layer.trailPoint(null, 0f);
        if (view != null && loaded) eval("window.__sgApi&&window.__sgApi.clearTrail()");
        syncHeatToJs();
        scheduleRender();
    }

    private void updateTrailAppearance(JSONObject command) {
        trailEmoji = command.optString("emoji");
        trailHidden = command.optBoolean("hidden");
        boolean avatar = command.optBoolean("avatar");
        boolean baby = command.optBoolean("animatedBaby");
        TrailImage wanted = baby ? TrailImage.BABY_GIF : avatar ? TrailImage.AVATAR : null;
        if (wanted != trailImageSource) {
            trailImageSource = wanted;
            trailImage = null;
            loadTrailImage();
        }
        if (layer != null) {
            layer.trailAppearance(trailEmoji, trailImage, baby, trailHidden);
        }
    }

    void refreshTrailAvatar() {
        if (trailImageSource == TrailImage.AVATAR) {
            trailImage = null;
            loadTrailImage();
        }
    }

    private void loadTrailImage() {
        if (trailImageWork != null) trailImageWork.cancel(true);
        final TrailImage source = trailImageSource;
        final long version = ++trailImageVersion;
        if (source == null) return;
        trailImageWork = thumbnails.submit(() -> {
            Drawable loadedDrawable = null;
            try {
                if (source == TrailImage.AVATAR) {
                    loadedDrawable = callbacks.trailAvatarDrawable();
                } else {
                    try (InputStream stream = activity.getAssets().open(TrailAvatar.BABY_GIF)) {
                        loadedDrawable = Drawable.createFromStream(stream, TrailAvatar.BABY_GIF);
                    }
                }
            } catch (Exception ignored) {
            }
            final Drawable result = loadedDrawable;
            handler.post(() -> {
                if (version != trailImageVersion) return;
                trailImage = result;
                if (layer != null) {
                    layer.trailAppearance(trailEmoji, trailImage, source == TrailImage.BABY_GIF, trailHidden);
                }
            });
        });
    }

    private static List<Integer> readRouteBreaks(JSONArray array, int start, int end) {
        List<Integer> out = new ArrayList<>();
        if (array == null) return out;
        for (int i = 0; i < array.length(); i++) {
            int value = array.optInt(i, -1);
            if (value < start || value >= end) return null;
            out.add(value);
        }
        return out;
    }

    private static List<RouteEdge> readRouteEdges(JSONArray array, int start, int end) {
        List<RouteEdge> out = new ArrayList<>();
        if (array == null) return out;
        for (int i = 0; i < array.length(); i++) {
            JSONObject obj = array.optJSONObject(i);
            if (obj == null) return null;
            int index = obj.optInt("index", -1);
            if (index < start || index >= end) return null;
            String kind = obj.optString("kind", "local");
            if (!(kind.equals("road") || kind.equals("local") || kind.equals("transfer"))) return null;
            String emoji = obj.optString("emoji");
            if (emoji.length() > 24) return null;
            JSONArray pts = obj.optJSONArray("points");
            if (pts == null) pts = obj.optJSONArray("geometry");
            if (pts == null || pts.length() < 2 || pts.length() > 256) return null;
            List<Coord> geometry = new ArrayList<>(pts.length());
            for (int j = 0; j < pts.length(); j++) {
                JSONArray pair = pts.optJSONArray(j);
                if (pair == null || pair.length() < 2) return null;
                double lat = pair.optDouble(0, Double.NaN);
                double lng = pair.optDouble(1, Double.NaN);
                if (!GoogleMapProjection.validCoordinate(lat, lng)) return null;
                geometry.add(new Coord(lat, lng));
            }
            out.add(new RouteEdge(index, kind, emoji.isEmpty() ? null : emoji, geometry));
        }
        return out;
    }

    // ---- Privacy Cover & Thumbnails ----

    void invalidateBubblePrivacy(String photoId) {
        handler.post(() -> {
            if (photoId == null || photoId.isEmpty()) {
                recentThumbnails.clear();
                pendingThumbnail = null;
                if (layer != null) loadThumbnail(photoAnchor());
                return;
            }
            recentThumbnails.remove(photoId);
            if (layer != null && pendingThumbnail != null && photoId.equals(pendingThumbnail.id)) {
                pendingThumbnail = null;
                loadThumbnail(photoAnchor());
            }
        });
    }

    private void updatePrivacyCover(JSONObject cover) {
        String emoji = cover == null ? "" : cover.optString("emoji").trim();
        if (cover != null && (emoji.isEmpty() || emoji.length() > 24)) emoji = "🌿";
        long imageRevision = cover == null ? 0L : Math.max(0L, cover.optLong("imageRevision"));
        boolean mosaic = cover != null && cover.optBoolean("mosaic");
        boolean faceOnly = cover != null && cover.optBoolean("faceOnly");
        if (emoji.equals(privacyEmoji) && imageRevision == privacyImageRevision
                && mosaic == privacyMosaic && faceOnly == privacyFaceOnly) return;
        privacyEmoji = emoji;
        privacyImageRevision = imageRevision;
        privacyMosaic = mosaic;
        privacyFaceOnly = faceOnly;
        boolean globalPrivacy = !emoji.isEmpty() && !faceOnly;
        long version = ++privacyImageVersion;
        privacyThumbnail = emoji.isEmpty() ? null : createPrivacyEmojiBitmap(emoji);

        pendingThumbnail = null;
        thumbnailVersion++;
        if (thumbnailWork != null) thumbnailWork.cancel(false);
        thumbnailLoading = false;
        recentThumbnails.clear();
        if (layer != null) {
            layer.setPrivacyMode(globalPrivacy);
            layer.thumbnail(null);
            loadThumbnail(photoAnchor());
            if (!thumbnailLoading && !route.isEmpty()) {
                cancelTrailFrameTimeout();
                trailFramePhotoReady = true;
                emitTrailFrameIfReady();
            }
        }
        if (imageRevision > 0L) {
            thumbnails.submit(() -> {
                Bitmap loadedCover = null;
                try {
                    loadedCover = callbacks.privacyCoverBitmap(imageRevision);
                } catch (IOException | RuntimeException ignored) {
                }
                if (loadedCover == null) return;
                final Bitmap bitmap = loadedCover;
                handler.post(() -> {
                    if (version != privacyImageVersion || privacyEmoji.isEmpty()) return;
                    privacyThumbnail = bitmap;
                    if (layer != null && pendingThumbnail != null) {
                        if (privacyMosaic || privacyFaceOnly) {
                            recentThumbnails.clear();
                            pendingThumbnail = null;
                            loadThumbnail(photoAnchor());
                        } else {
                            layer.thumbnail(bitmap);
                        }
                    }
                });
            });
        }
    }

    private Bitmap createPrivacyEmojiBitmap(String emoji) {
        int size = 160;
        Bitmap bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bmp);
        canvas.drawColor(0xff254148);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setColor(Color.WHITE);
        paint.setTextAlign(Paint.Align.CENTER);
        paint.setTextSize(88f);
        paint.setTextSize(88f * Math.min(1f, 128f / Math.max(1f, paint.measureText(emoji))));
        canvas.drawText(emoji, size * 0.5f, size * 0.5f - (paint.ascent() + paint.descent()) / 2f, paint);
        return bmp;
    }

    private static Bitmap mosaicThumbnail(Bitmap original, Bitmap mask) {
        Bitmap grid = Bitmap.createBitmap(9, 9, Bitmap.Config.ARGB_8888);
        int edge = Math.min(original.getWidth(), original.getHeight());
        int left = (original.getWidth() - edge) / 2, top = (original.getHeight() - edge) / 2;
        Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG);
        new Canvas(grid).drawBitmap(original, new Rect(left, top, left + edge, top + edge), new Rect(0, 0, 9, 9), paint);
        Bitmap result = Bitmap.createBitmap(160, 160, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(result);
        paint.setFilterBitmap(false);
        canvas.drawBitmap(grid, null, new Rect(0, 0, 160, 160), paint);
        grid.recycle();
        canvas.drawColor(0x4517353e);
        if (mask != null) {
            paint.setAlpha(194);
            paint.setFilterBitmap(true);
            android.graphics.Path circle = new android.graphics.Path();
            circle.addCircle(80, 72, 29, android.graphics.Path.Direction.CW);
            canvas.clipPath(circle);
            canvas.drawBitmap(mask, null, new Rect(51, 43, 109, 101), paint);
        }
        return result;
    }

    private Position photoAnchor() {
        if (!route.isEmpty()) return routePhotoVisible ? trailPhoto : null;
        return current;
    }

    private void loadThumbnail(Position photo) {
        if (layer == null) return;
        boolean privacyActive = !privacyEmoji.isEmpty();
        boolean faceOnly = privacyActive && privacyFaceOnly;
        boolean globalPrivacy = privacyActive && !faceOnly;
        Bitmap mask = privacyActive ? (privacyThumbnail != null ? privacyThumbnail : createPrivacyEmojiBitmap(privacyEmoji)) : null;
        if (privacyActive && privacyThumbnail == null) privacyThumbnail = mask;
        if (photo == null) {
            pendingThumbnail = null;
            thumbnailLoading = false;
            layer.setPrivacyMode(globalPrivacy);
            layer.thumbnail(null);
            return;
        }
        if (pendingThumbnail != null && pendingThumbnail.id.equals(photo.id)) return;
        pendingThumbnail = photo;
        CachedThumbnail cached = recentThumbnails.get(photo.id);
        if (cached != null && (cached.bitmap == null || !cached.bitmap.isRecycled())) {
            thumbnailLoading = false;
            layer.setPrivacyMode(cached.masked);
            layer.thumbnail(cached.bitmap);
            trailFramePhotoReady = true;
            emitTrailFrameIfReady();
            return;
        }
        if (globalPrivacy && !privacyMosaic) {
            thumbnailLoading = false;
            layer.setPrivacyMode(true);
            layer.thumbnail(mask);
            trailFramePhotoReady = true;
            emitTrailFrameIfReady();
            return;
        }
        if (thumbnailWork != null) thumbnailWork.cancel(false);
        if (faceOnly) {
            PhotoFaceDetector.Record known = callbacks.peekFaceRecord(photo.id);
            if (known != null && known.hasEffectiveDecision()) {
                if (known.shouldMask() && !privacyMosaic) {
                    thumbnailLoading = false;
                    recentThumbnails.put(photo.id, new CachedThumbnail(mask, true));
                    layer.setPrivacyMode(true);
                    layer.thumbnail(mask);
                    trailFramePhotoReady = true;
                    emitTrailFrameIfReady();
                    return;
                }
                layer.setPrivacyMode(known.shouldMask());
                layer.thumbnail(known.shouldMask() ? mask : null);
            } else {
                layer.setPrivacyMode(true);
                layer.thumbnail(mask);
            }
        } else {
            layer.setPrivacyMode(globalPrivacy);
            layer.thumbnail(mask);
        }
        thumbnailLoading = true;
        final long version = ++thumbnailVersion;
        final boolean wide = (!privacyActive || faceOnly) && wideBubble(bubbleSize);
        final boolean useMosaic = privacyMosaic;
        thumbnailWork = thumbnails.submit(() -> {
            Bitmap loadedBmp = null;
            boolean masked = globalPrivacy;
            try {
                loadedBmp = callbacks.mapThumbnail(photo.id, photo.sample, wide);
                if (faceOnly) {
                    masked = callbacks.shouldMaskBubbleFace(photo.id, loadedBmp);
                }
                if (masked) {
                    if (useMosaic && loadedBmp != null) {
                        Bitmap original = loadedBmp;
                        try { loadedBmp = mosaicThumbnail(original, mask); }
                        finally { original.recycle(); }
                    } else {
                        if (loadedBmp != null) loadedBmp.recycle();
                        loadedBmp = mask;
                    }
                }
            } catch (Exception ignored) {
                loadedBmp = null;
            }
            final Bitmap finalBmp = loadedBmp;
            final boolean finalMasked = masked;
            handler.post(() -> {
                if (version != thumbnailVersion || layer == null) return;
                thumbnailLoading = false;
                Bitmap display = finalBmp == null ? (finalMasked ? mask : null) : finalBmp;
                if (display != null) {
                    recentThumbnails.put(photo.id, new CachedThumbnail(display, finalMasked));
                    if (recentThumbnails.size() > (wide ? 8 : 24)) {
                        String oldest = recentThumbnails.keySet().iterator().next();
                        recentThumbnails.remove(oldest);
                    }
                }
                layer.setPrivacyMode(finalMasked);
                layer.thumbnail(display);
                trailFramePhotoReady = true;
                emitTrailFrameIfReady();
            });
        });
    }

    // ---- Native Overlay Rendering & Tap Selection ----

    private void scheduleRender() {
        if (renderPending || layer == null || !layer.isShown()) return;
        renderPending = true;
        layer.post(renderLayer);
    }

    private void renderPhotoLayer() {
        renderPending = false;
        if (layer == null || view == null || !loaded || !layer.isShown()) return;
        // Heatmap is rendered GPU-locked inside Google Maps overlayLayer (google-map.html) so it never floats during pan/zoom.
        layer.beginHeat();
        float zoom = (float) cameraZoom;
        Position anchor = photoAnchor();
        loadThumbnail(anchor);
        Point anchorPoint = anchor != null ? projectToScreen(anchor.lat, anchor.lng) : null;
        layer.finishHeat(anchorPoint, zoom);
        layer.setThemeSkin(themeSkin);
        if (!"warm".equals(themeSkin) && !route.isEmpty()) {
            List<Point> stops = new ArrayList<>(Math.min(48, route.size()));
            int stepStride = Math.max(1, route.size() / 40);
            for (int i = 0; i < route.size(); i += stepStride) {
                Coord c = route.get(i);
                stops.add(projectToScreen(c.lat, c.lng));
            }
            if (route.size() > 1 && (route.size() - 1) % stepStride != 0) {
                Coord last = route.get(route.size() - 1);
                stops.add(projectToScreen(last.lat, last.lng));
            }
            layer.setTrailStops(stops, Math.min(stops.size() - 1, trailStep / stepStride));
        } else {
            layer.setTrailStops(Collections.emptyList(), 0);
        }
        if (!route.isEmpty() && trailVisualPosition != null) {
            layer.trailPoint(projectToScreen(trailVisualPosition.lat, trailVisualPosition.lng), 0f);
        } else {
            layer.trailPoint(null, 0f);
        }
        layer.trailContext(trailContextReadouts, trailContextWeather, trailContextEffects, trailContextAnimate);
    }

    private void selectOnMap(double gLat, double gLng, double xCss, double yCss) {
        if (layer == null || view == null || !loaded) return;
        double[] tapWgs = fromGoogle(gLat, gLng);
        double lat = tapWgs[0];
        double lng = tapWgs[1];
        float density = activity.getResources().getDisplayMetrics().density;
        Point screen = xCss >= 0 && yCss >= 0
                ? new Point((int) Math.round(xCss * density), (int) Math.round(yCss * density))
                : projectToScreen(lat, lng);
        if (screen == null || layer.isAttribution(screen)) return;
        Position displayed = photoAnchor();
        if (displayed != null && layer.containsPhoto(screen)) {
            callbacks.nativeEvent("album-map-open-photo", JSONObject.quote(displayed.id));
            return;
        }
        HeatLocation closest = null;
        double distance = 34 * density;
        for (HeatLocation item : hotspots.values()) {
            Point pixel = projectToScreen(item.lat, item.lng);
            if (pixel == null) continue;
            double gap = Math.hypot(screen.x - pixel.x, screen.y - pixel.y);
            if (gap <= distance) {
                distance = gap;
                closest = item;
            }
        }
        if (closest == null) return;
        double[] edgeRaw = GoogleMapProjection.fromScreen(
                screen.x + Math.round(34 * density), screen.y,
                cameraLat, cameraLng, cameraZoom, view.getWidth(), view.getHeight(), density);
        double[] edge = edgeRaw != null ? fromGoogle(edgeRaw[0], edgeRaw[1]) : null;
        double radius = Math.max(.35, GoogleMapProjection.distanceKm(lat, lng, closest.lat, closest.lng) * 1.12);
        if (edge != null) radius = Math.max(radius, GoogleMapProjection.distanceKm(lat, lng, edge[0], edge[1]));
        double zoom = Math.min(18, Math.max(13, cameraZoom));
        callbacks.nativeEvent("album-map-select",
                new JSONArray(Arrays.asList(lat, lng, radius, zoom)).toString());
    }

    // ---- Poster & Widget Basemap Capture ----

    boolean posterCaptureAvailable() {
        return resumed && hasKey() && hasConsent()
                && !activity.isFinishing() && !activity.isDestroyed();
    }

    CompletableFuture<PosterMapCapture.Result> capturePosterMap(
            PosterMapCapture.Request request, BooleanSupplier sessionGuard) {
        return posterCapture.capture(request, sessionGuard);
    }

    PosterMapCapture.Result posterMapStatus(long generation, long id) throws PosterMapCapture.Failure {
        return posterCapture.status(generation, id);
    }

    void cancelPosterMap(long generation, Long id) {
        posterCapture.cancel(generation, id);
    }

    byte[] takePosterMapImage(long generation, long id) {
        return posterCapture.takeImage(generation, id);
    }

    void recordPosterMapFailure(String message) {
        callbacks.recordMapFailure("海报谷歌底图 · " + message);
    }

    void refreshWidgetBasemaps() {
        handler.removeCallbacks(refreshWidgets);
        handler.postDelayed(refreshWidgets, 900L);
    }

    private void captureWidgetBasemaps() {
        if (!loaded || !posterCaptureAvailable() || view == null || !view.isShown() || trailId != 0L) return;
        boolean accepted = PhotoWidgetProvider.warmBasemaps(activity, (id, plan, active) -> {
            PosterMapCapture.Request request = PosterMapCapture.Request.parse(plan.request);
            try {
                PosterMapCapture.Result result = widgetCapture.capture(request, active).get(46L, TimeUnit.SECONDS);
                byte[] image = widgetCapture.takeImage(request.generation, request.id);
                if (active.getAsBoolean()) WidgetMapImage.save(activity, id, plan.key, result, image);
            } finally {
                handler.post(widgetCapture::close);
            }
        }, () -> loaded && posterCaptureAvailable());
        if (!accepted) handler.postDelayed(refreshWidgets, 2_000L);
    }

    // ---- Hide / Close / Destroy ----

    void hide() {
        requested = false;
        handler.removeCallbacks(slowLoadNotice);
        handler.removeCallbacks(refreshWidgets);
        if (view != null) view.setVisibility(View.GONE);
        if (layer != null) layer.setVisibility(View.GONE);
    }

    void hide(long instance, long sequence) {
        if (!arrive(instance) || sequence < visibilitySequence) return;
        visibilitySequence = sequence;
        hide();
    }

    void close(long instance, long sequence) {
        if (!arrive(instance) || sequence < visibilitySequence) return;
        visibilitySequence = sequence;
        close();
    }

    void destroy() {
        close();
        posterCapture.close();
        widgetCapture.close();
        thumbnails.shutdownNow();
        geocodePool.shutdownNow();
    }

    void close() {
        requested = false;
        loaded = false;
        pageLoaded = false;
        mapGeneration++;
        handler.removeCallbacks(slowLoadNotice);
        handler.removeCallbacks(refreshWidgets);
        cancelTrailAnimation();
        cancelTrailFrameTimeout();
        if (consentDialog != null) {
            consentDialog.dismiss();
            consentDialog = null;
            consentAction = null;
        }
        if (keyDialog != null) {
            keyDialog.dismiss();
            keyDialog = null;
            keyInput = null;
        }
        if (layer != null) {
            host.removeView(layer);
            layer = null;
        }
        if (view != null) {
            WebView old = view;
            view = null;
            old.stopLoading();
            old.removeJavascriptInterface("ShiguangGoogleMap");
            old.onPause();
            host.removeView(old);
            old.destroy();
        }
        hotspots = new LinkedHashMap<>();
        current = null;
        trailPhoto = null;
        pendingThumbnail = null;
        route.clear();
        routeBreaks.clear();
        routeEdges.clear();
        trailId = 0;
        trailTripId = 0;
        scope = null;
        firstPosition = true;
    }

    private static WebResourceResponse forbidden() {
        return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden",
                null, new ByteArrayInputStream("Forbidden".getBytes(StandardCharsets.UTF_8)));
    }
}
