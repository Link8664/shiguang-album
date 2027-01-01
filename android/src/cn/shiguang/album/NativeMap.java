package cn.shiguang.album;

import android.app.Activity;
import android.app.AlertDialog;
import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorMatrix;
import android.graphics.ColorMatrixColorFilter;
import android.graphics.Paint;
import android.graphics.Point;
import android.graphics.Rect;
import android.graphics.drawable.Drawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.text.InputType;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.TextureView;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.amap.api.maps.AMap;
import com.amap.api.maps.AMapOptions;
import com.amap.api.maps.CameraUpdateFactory;
import com.amap.api.maps.CoordinateConverter;
import com.amap.api.maps.ExceptionLogger;
import com.amap.api.maps.MapsInitializer;
import com.amap.api.maps.Projection;
import com.amap.api.maps.TextureMapView;
import com.amap.api.maps.model.CameraPosition;
import com.amap.api.maps.model.BitmapDescriptorFactory;
import com.amap.api.maps.model.Circle;
import com.amap.api.maps.model.CircleOptions;
import com.amap.api.maps.CameraUpdate;
import com.amap.api.maps.model.LatLng;
import com.amap.api.maps.model.LatLngBounds;
import com.amap.api.maps.model.Marker;
import com.amap.api.maps.model.MarkerOptions;
import com.amap.api.maps.model.PoiFilter;
import com.amap.api.maps.model.Polyline;
import com.amap.api.maps.model.PolylineOptions;
import com.amap.api.maps.model.VisibleRegion;
import com.amap.apis.utils.core.api.AMapUtilCoreApi;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Arrays;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;

final class NativeMap {
    private static final int MAX_HEAT_BUCKETS = 640;
    private static final int MAX_ROUTE_POINTS = 250_000;
    private static final int MAX_ROUTE_CHUNK = 512;
    private static final int MAX_LINE_POINTS = 256;
    private static final double HEAT_COORDINATE_SCALE = 100_000;
    private static final double MERCATOR_MAX_LATITUDE = 85.05112878;
    private static final int CAMERA_MOTION_MIN_MS = 300;
    private static final int CAMERA_MOTION_MAX_MS = 3800;
    private static final long BASEMAP_SLOW_MS = 45_000;
    private static final long TRAIL_BASEMAP_SLOW_MS = 900;
    private static final long TRAIL_COVER_TIMEOUT_MS = 400;
    private static final long TRAIL_MIDPOINT_WAIT_MS = 900;
    private static final long TRAIL_TARGET_WAIT_MS = 1_800;
    private static final long TRAIL_MAP_WAIT_LIMIT_MS = 3_300;
    private static final long TRAIL_SNAPSHOT_TIMEOUT_MS = 650;
    private static final String PRIVACY_URL = "https://lbs.amap.com/pages/privacy/";
    private final Activity activity;
    private final FrameLayout host;
    private final MainActivity callbacks;
    private final SharedPreferences preferences;
    private final String defaultKey;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final CoordinateConverter converter;
    private final PlaceLookup places;
    private final PosterMapCapture posterCapture;
    private final PosterMapCapture widgetCapture;
    private Map<Long, HeatLocation> hotspots = new LinkedHashMap<>();
    private TextureMapView view;
    private AMap map;
    private MapPhotoLayer layer;
    private static final class CachedThumbnail {
        final Bitmap bitmap;
        final boolean masked;

        CachedThumbnail(Bitmap bitmap, boolean masked) {
            this.bitmap = bitmap;
            this.masked = masked;
        }
    }

    private final ExecutorService thumbnails = Executors.newSingleThreadExecutor();
    private final Map<String, CachedThumbnail> recentThumbnails = new LinkedHashMap<>(24, .75f, true);
    private Future<?> thumbnailWork;
    private Position pendingThumbnail;
    private long thumbnailVersion;
    private boolean thumbnailLoading;
    private String privacyEmoji = "";
    private long privacyImageRevision;
    private long privacyImageVersion;
    private Bitmap privacyThumbnail;
    private boolean privacyMosaic;
    private boolean privacyFaceOnly;
    private Runnable trailFrameTimeout;
    private long trailFrameVersion;
    private long trailFrameRoute;
    private int trailFrameStep;
    private long trailFrameSeek;
    private boolean trailFramePhotoReady;
    private boolean trailFrameCameraReady;
    private boolean trailFrameEmitted;
    private TrailMapWait trailMapWait;
    private CameraPosition readyTrailCamera;
    private int readyTrailWidth;
    private int readyTrailHeight;
    private boolean loggedHeat;
    private final Runnable renderLayer = this::renderPhotoLayer;
    private final Runnable refreshWidgets = this::captureWidgetBasemaps;
    private final AtomicInteger download304 = new AtomicInteger();
    private Position current;
    private String scope;
    private boolean touched;
    private boolean moved;
    private boolean fingerDown;
    private boolean cameraSettled;
    private boolean firstPosition = true;
    private volatile boolean resumed;
    private volatile boolean loaded;
    private boolean darkMode;
    private boolean satelliteMode;
    private AlertDialog consentDialog;
    private Runnable consentAction;
    private AlertDialog keyDialog;
    private EditText keyInput;
    private boolean requested;
    private boolean renderPending;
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
    private int displayedTarget;
    private long trailSequence;
    private long trailId;
    private long trailTripId;
    private int trailStep;
    private long trailSeek;
    private int trailLineStep;
    private List<MapText.Readout> trailContextReadouts = Collections.emptyList();
    private MapWeather.Reading trailContextWeather;
    private boolean trailContextEffects;
    private boolean trailContextAnimate;
    private String trailContextSignature = "";
    private Position trailPhoto;
    private List<LatLng> route = new ArrayList<>();
    private int routeTotal;
    private final List<Integer> routeBreaks = new ArrayList<>();
    private final List<RouteEdge> routeEdges = new ArrayList<>();
    private boolean routeEdgeModel;
    private final List<RouteLinePart> routeLines = new ArrayList<>();
    private final Map<Integer, Marker> routeEmojiMarkers = new LinkedHashMap<>();
    private RouteStroke trailProgressLine;
    private int trailLight = 0xffbb461b, trailDark = 0xffffac62;
    private int trailWidth = 4;
    private boolean trailGlow = true;
    private boolean simplifyTrailLabels;
    private String themeSkin = "warm";
    private boolean routeLineVisible = true;
    private boolean routePhotoVisible = true;
    private LatLng pendingTrailFollow;
    private long fittedTrailId;
    private enum TrailImage { AVATAR, BABY_GIF }
    private TrailImage trailImageSource;
    private Drawable trailImage;
    private Future<?> trailImageWork;
    private long trailImageVersion;
    private LatLng trailVisualPosition;
    private ValueAnimator trailAnimator;
    private long trailAnimationToken;
    private boolean roadFollowInterrupted;
    private int trailCameraScene = -1;
    private int trailManualScene = -1;
    private double trailCameraSuggestion = Double.NaN;
    private double trailAppliedSuggestion = Double.NaN;
    private double trailCameraSpanFactor = 1;
    private CameraPosition gestureCamera;
    private double gestureCameraSuggestion = Double.NaN;
    private long cameraMotionToken;
    private boolean cameraMotionActive;
    private int cameraMotionPhase;
    private LatLng cameraMotionTarget;
    private float cameraMotionRestoreZoom;
    private Runnable cameraMotionTimeout;
    private int pendingTarget;
    private LatLng pendingCenter;
    private long mapGeneration;
    private long startedAt;
    private boolean slowLoadReported;
    private String bubbleShape = "circle";
    private String bubbleSize = "medium";
    private final Runnable slowLoadNotice = this::reportSlowLoad;

    private void reportSlowLoad() {
        if (view != null && !loaded && !slowLoadReported) {
            slowLoadReported = true;
            callbacks.recordMapFailure("高德底图加载较慢，继续等待原生 SDK");
            callbacks.nativeEvent("album-map-loading-slow", "true");
        }
    }

    private static final class Position {
        final String id;
        final double latitude;
        final double longitude;
        final LatLng projected;
        final String sample;

        Position(String id, double latitude, double longitude, LatLng projected, String sample) {
            this.id = id;
            this.latitude = latitude;
            this.longitude = longitude;
            this.projected = projected;
            this.sample = sample;
        }
    }

    private static final class HeatLocation {
        final LatLng original;
        final LatLng projected;
        final int count;

        HeatLocation(LatLng original, LatLng projected, int count) {
            this.original = original;
            this.projected = projected;
            this.count = count;
        }
    }

    private static final class RouteLinePart {
        final int start;
        int end;
        final String kind;
        final RouteStroke line;

        RouteLinePart(int start, int end, String kind, RouteStroke line) {
            this.start = start;
            this.end = end;
            this.kind = kind;
            this.line = line;
        }
    }

    private final class RouteStroke {
        final String kind;
        final Polyline line;
        Polyline halo;

        RouteStroke(List<LatLng> points, String kind) {
            this.kind = kind;
            line = map.addPolyline(trailLineOptions(points, kind, false));
            if (trailGlow) halo = map.addPolyline(trailLineOptions(points, kind, true));
        }

        List<LatLng> getPoints() { return line.getPoints(); }

        void setPoints(List<LatLng> points) {
            line.setPoints(points);
            if (halo != null) halo.setPoints(points);
        }

        void setVisible(boolean visible) {
            line.setVisible(visible);
            if (halo != null) halo.setVisible(visible);
        }

        void applyStyle() {
            line.setWidth(trailStrokeWidth(kind, false));
            line.setColor(trailStrokeColor(kind, false));
            if (trailGlow && halo == null) {
                halo = map.addPolyline(trailLineOptions(line.getPoints(), kind, true));
            } else if (!trailGlow && halo != null) {
                halo.remove();
                halo = null;
            } else if (halo != null) {
                halo.setWidth(trailStrokeWidth(kind, true));
                halo.setColor(trailStrokeColor(kind, true));
            }
        }

        void remove() {
            line.remove();
            if (halo != null) halo.remove();
        }
    }

    private static final class RouteEdge {
        final int index;
        final String kind;
        final List<LatLng> points;
        final String emoji;

        RouteEdge(int index, String kind, List<LatLng> points, String emoji) {
            this.index = index;
            this.kind = kind;
            this.points = points;
            this.emoji = emoji;
        }
    }

    private static final class TrailCameraPlan {
        final int scene;
        final double span;
        final boolean entering;
        final float zoom;

        TrailCameraPlan(int scene, double span, boolean entering, float zoom) {
            this.scene = scene;
            this.span = span;
            this.entering = entering;
            this.zoom = zoom;
        }

        boolean adjusts() { return Float.isFinite(zoom); }
    }

    private Marker deviceMarker;
    private Circle deviceAccuracy;
    private long deviceHoldRoute;
    private int deviceHoldStep = -1;
    private String deviceHoldPhotoId;

    NativeMap(Activity activity, FrameLayout host, MainActivity callbacks, String defaultKey) {
        this.activity = activity;
        this.host = host;
        this.callbacks = callbacks;
        this.preferences = activity.getSharedPreferences("map-settings", Context.MODE_PRIVATE);
        this.satelliteMode = "satellite".equals(preferences.getString("map-style", "standard"));
        this.defaultKey = defaultKey;
        this.converter = new CoordinateConverter(activity).from(CoordinateConverter.CoordType.GPS);
        this.places = new PlaceLookup(activity.getApplicationContext());
        this.posterCapture = new PosterMapCapture(activity, host, this);
        this.widgetCapture = new PosterMapCapture(activity, host, this);
    }

    private String key() {
        String configured = preferences.getString("android-key", "");
        return configured.isEmpty() ? defaultKey : configured;
    }
    boolean hasKey() { return !key().isEmpty(); }
    boolean onlinePreferred() { return hasKey() && preferences.getBoolean("prefer-online", true); }

    void setDarkMode(boolean darkMode) {
        if (this.darkMode == darkMode) return;
        this.darkMode = darkMode;
        readyTrailCamera = null;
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
        if (map == null) return;
        try {
            applyMapTheme();
            if (loaded) updateMapDetail(map.getCameraPosition());
        } catch (RuntimeException failure) {
            callbacks.recordMapException(failure);
        }
    }

    private int trailStrokeColor(String kind, boolean halo) {
        int rgb = (darkMode ? trailDark : trailLight) & 0xffffff;
        int alpha = halo ? 54 : kind.equals("local") ? 209 : 245;
        return rgb | (alpha << 24);
    }

    private float trailStrokeWidth(String kind, boolean halo) {
        float width = trailWidth * (kind.equals("road") ? 1f : .84f);
        return (width + (halo ? 4f : 0f)) * activity.getResources().getDisplayMetrics().density;
    }

    private void refreshTrailStyle() {
        for (RouteLinePart part : routeLines) part.line.applyStyle();
        if (trailProgressLine != null) trailProgressLine.applyStyle();
    }

    private void applyMapTheme() {
        applySharedBaseMapStyle(map, view, darkMode, satelliteMode);
        layer.setDarkMode(darkMode || satelliteMode);
        refreshTrailStyle();
    }

    void updateMapStyle(JSONObject command) {
        String style = command.optString("style", "");
        if ((!style.equals("standard") && !style.equals("satellite")) || !arrive(command.optLong("instance"))) return;
        setMapStyle(style, command.optLong("sequence"));
    }

    private void setMapStyle(String style, long sequence) {
        if ((!"standard".equals(style) && !"satellite".equals(style)) || sequence <= mapStyleSequence) return;
        mapStyleSequence = sequence;
        boolean satellite = "satellite".equals(style);
        if (satelliteMode == satellite) return;
        satelliteMode = satellite;
        preferences.edit().putString("map-style", style).apply();
        readyTrailCamera = null;
        if (map == null || view == null || layer == null) return;
        TrailMapWait waiting = trailMapWait;
        cancelTrailMapWait();
        cancelCameraMotion(true, false);
        CameraPosition previous = map.getCameraPosition();
        try {
            applyMapTheme();
            if (previous != null && !previous.equals(map.getCameraPosition())) {
                map.moveCamera(CameraUpdateFactory.newCameraPosition(previous));
            }
            if (loaded) updateMapDetail(map.getCameraPosition());
            String message = satellite ? "切换高德卫星地图" : "切换高德标准地图";
            android.util.Log.i("ShiguangMap", message + " · SDK mapType=" + map.getMapType());
            callbacks.recordMapFailure(message);
        } catch (RuntimeException failure) {
            callbacks.recordMapException(failure);
        }
        if (waiting != null && waiting.routeId == trailId && waiting.step < route.size()) {
            TrailCameraPlan plan = trailCameraPlan(waiting.command, waiting.step);
            boolean wait = waiting.command.optBoolean("waitForMap") || plan != null && plan.adjusts();
            if (!wait || !waitForTrailMap(waiting.command, waiting.step, plan)) {
                showTrailStep(waiting.command, waiting.step, false, null, 0, plan);
            }
        }
        scheduleRender();
    }

    private Context dialogContext() {
        return new android.view.ContextThemeWrapper(activity, darkMode
                ? android.R.style.Theme_Material_Dialog_Alert : android.R.style.Theme_Material_Light_Dialog_Alert);
    }

    void preferOnline(boolean value) {
        preferences.edit().putBoolean("prefer-online", value && hasKey()).apply();
        if (!value) posterCapture.close();
    }

    void configure() {
        configure(null);
    }

    private void configure(String draft) {
        Context context = dialogContext();
        final EditText field = new EditText(context);
        field.setSingleLine(true);
        field.setHint("填写高德 Android 平台 Key");
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD
                | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        field.setText(draft == null ? key() : draft);
        field.setSelectAllOnFocus(draft == null);
        if (draft != null) field.setSelection(draft.length());
        int pad = (int) (20 * activity.getResources().getDisplayMetrics().density);
        LinearLayout form = new LinearLayout(context);
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(pad, pad / 2, pad, 0);
        TextView description = new TextView(context);
        description.setText(defaultKey.isEmpty() ? "Key 保存在本机。清除后使用离线地图。"
                : "Key 保存在本机。可覆盖内置 Key，也可恢复内置 Key。");
        form.addView(description);
        form.addView(field);
        AlertDialog dialog = new AlertDialog.Builder(context)
                .setTitle("高德 Android Key")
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
            if (!value.matches("(?i)[a-f0-9]{32}")) {
                field.setError("请输入 32 位 Android Key");
                return;
            }
            saveKey(value);
            dialog.dismiss();
        }));
        dialog.show();
    }

    private void saveKey(String value) {
        close();
        preferences.edit().putString("android-key", value).apply();
        preferOnline(hasKey());
        callbacks.recordMapFailure(value.isEmpty() ? (hasKey() ? "已恢复内置 Android Key" : "已清除 Android Key")
                : "已保存 Android Key · 本机");
        callbacks.onAmapKeyChanged(hasKey());
    }

    void setResumed(boolean resumed) {
        this.resumed = resumed;
        posterCapture.setResumed(resumed);
        widgetCapture.setResumed(resumed);
        if (!resumed) {
            cancelTrailMapWait();
            finishTrailAnimation();
            cancelCameraMotion(true);
        }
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
            trailContextSequence = 0;
            trailStyleSequence = 0;
            mapStyleSequence = 0;
            trailSequence = 0;
        }
        return true;
    }

    void show(int left, int top, int width, int height, long instance, long sequence, JSONObject privacyCover, String mapStyle) {
        if (!arrive(instance) || sequence < visibilitySequence) return;
        visibilitySequence = sequence;
        setMapStyle(mapStyle, sequence);
        updatePrivacyCover(privacyCover);
        requested = true;
        if (key().isEmpty()) {
            callbacks.nativeEvent("album-map-failed", JSONObject.quote("请先在菜单填写高德 Android Key"));
            return;
        }
        if (!preferences.getBoolean("amap-consent", false)) {
            if (consentDialog == null) showConsent(() -> {
                if (requested && !activity.isFinishing() && !activity.isDestroyed()) open(left, top, width, height);
            });
            return;
        }
        open(left, top, width, height);
    }

    private void showConsent(Runnable accepted) {
        AlertDialog dialog = new AlertDialog.Builder(dialogContext())
                .setTitle("启用高德在线地图")
                .setMessage("高德地图 SDK 由高德软件有限公司提供。开启后会连接高德获取底图。使用地点搜索时，高德会收到你输入的关键词。照片及原始拍摄坐标在设备上处理。\n\n高德开放平台隐私权政策\n" + PRIVACY_URL)
                .setNegativeButton("继续使用离线地图", (d, which) -> offline())
                .setPositiveButton("同意并启用", (d, which) -> {
                    preferences.edit().putBoolean("amap-consent", true).apply();
                    accepted.run();
                })
                .setOnCancelListener(d -> offline())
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

    private void offline() {
        preferOnline(false);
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
            if (!loaded && !slowLoadReported && !handler.hasCallbacks(slowLoadNotice)) {
                handler.postDelayed(slowLoadNotice, Math.max(0, BASEMAP_SLOW_MS - (SystemClock.elapsedRealtime() - startedAt)));
            }
            scheduleRender();
        } catch (RuntimeException | LinkageError failure) {
            callbacks.recordMapFailure("原生高德初始化失败 · " + failure.getClass().getSimpleName());
            callbacks.nativeEvent("album-map-failed", JSONObject.quote("高德原生 SDK 初始化失败，已显示离线地图"));
            hide();
        }
    }

    private void initialize() {
        preparePosterCaptureSdk();
        MapsInitializer.setExceptionLogger(new ExceptionLogger() {
            @Override public void onException(Throwable error) {
                callbacks.recordMapException(error);
            }
            @Override public void onDownloaderException(int status, int code) {
                if (code == 304) {
                    if (download304.incrementAndGet() == 1) {
                        callbacks.recordMapFailure("高德底图回调 304 · HTTP 缓存验证");
                    }
                    return;
                }
                callbacks.recordMapFailure("高德地图下载回调 · " + status + " / " + code);
            }
        });
        startedAt = SystemClock.elapsedRealtime();
        slowLoadReported = false;
        callbacks.recordMapFailure("启动高德 Android SDK " + MapsInitializer.getVersion() + " · 手机直连 · HTTPS");
        view = new TextureMapView(activity, new AMapOptions().mapType(baseMapType(darkMode, satelliteMode)));
        view.setVisibility(View.INVISIBLE);
        host.addView(view);
        layer = new MapPhotoLayer(activity);
        layer.setDarkMode(darkMode || satelliteMode);
        layer.setBubbleStyle(bubbleShape, bubbleSize);
        layer.setPrivacyMode(!privacyEmoji.isEmpty() && !privacyFaceOnly);
        layer.setTrailAnimationsEnabled(resumed);
        layer.setVisibility(View.INVISIBLE);
        host.addView(layer);
        layer.addOnLayoutChangeListener((v, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> {
            if (cameraMotionActive && (right - left != oldRight - oldLeft || bottom - top != oldBottom - oldTop)) {
                cancelCameraMotion(true);
            }
            if (loaded) {
                updateMapDetail(map.getCameraPosition());
                if (trailMapWait == null && !route.isEmpty() && trailVisualPosition != null) followTrailIfOutside(trailVisualPosition);
            }
            scheduleRender();
        });
        view.onCreate(new Bundle());
        if (resumed) view.onResume();
        map = view.getMap();
        final long generation = ++mapGeneration;
        final AMap activeMap = map;
        applySharedBaseMapStyle(map, view, darkMode, satelliteMode);
        map.getUiSettings().setLogoPosition(AMapOptions.LOGO_POSITION_BOTTOM_LEFT);
        map.getUiSettings().setLogoLeftMargin(0);
        map.getUiSettings().setLogoBottomMargin(0);
        map.getUiSettings().setScaleControlsEnabled(false);
        map.getUiSettings().setZoomControlsEnabled(false);
        map.getUiSettings().setCompassEnabled(false);
        map.getUiSettings().setRotateGesturesEnabled(false);
        map.getUiSettings().setTiltGesturesEnabled(false);
        map.setOnMapLoadedListener(() -> handler.post(() -> {
            if (generation != mapGeneration || map != activeMap) return;
            loaded = true;
            handler.removeCallbacks(slowLoadNotice);
            try {
                softenMapSurface(view, darkMode || satelliteMode);
            } catch (RuntimeException failure) {
                callbacks.recordMapException(failure);
            }
            updateMapDetail(activeMap.getCameraPosition());
            scheduleRender();
            callbacks.recordMapFailure("高德原生底图完成 · " + (SystemClock.elapsedRealtime() - startedAt) + " ms");
            callbacks.nativeEvent("album-map-ready", "true");
            refreshWidgetBasemaps();
        }));
        map.setOnMapTouchListener(event -> {
            if (generation != mapGeneration || map != activeMap) return;
            if (event.getActionMasked() == MotionEvent.ACTION_DOWN) {
                roadFollowInterrupted = true;
                fingerDown = true;
                touched = true;
                moved = false;
                cameraSettled = false;
                gestureCameraSuggestion = trailCameraSuggestion;
                if (trailMapWait != null) trailMapWait.interruptForGesture();
                cancelCameraMotion(true, false);
                gestureCamera = map.getCameraPosition();
                moved = false;
                pendingTarget = 0;
                pendingCenter = null;
            } else if (event.getActionMasked() == MotionEvent.ACTION_UP
                    || event.getActionMasked() == MotionEvent.ACTION_CANCEL) {
                fingerDown = false;
                if (!moved) finishGesture();
                else if (cameraSettled) finishGesture();
            }
        });
        map.setOnCameraChangeListener(new AMap.OnCameraChangeListener() {
            @Override public void onCameraChange(CameraPosition position) {
                if (generation != mapGeneration || map != activeMap) return;
                if (touched) {
                    moved = true;
                    cameraSettled = false;
                }
                if (!renderPending && layer.isShown()) {
                    renderPending = true;
                    layer.postDelayed(renderLayer, 30);
                }
            }
            @Override public void onCameraChangeFinish(CameraPosition position) {
                if (generation != mapGeneration || map != activeMap) return;
                updateMapDetail(position);
                scheduleRender();
                cameraSettled = true;
                reportPlaceArea();
                if (!fingerDown) finishGesture();
            }
        });
        map.setOnMapClickListener(tap -> {
            if (generation == mapGeneration && map == activeMap) selectOnMap(tap);
        });
        map.moveCamera(CameraUpdateFactory.newLatLngZoom(new LatLng(35, 105), 4));
    }

    boolean posterCaptureAvailable() {
        return resumed && onlinePreferred() && preferences.getBoolean("amap-consent", false)
                && !activity.isFinishing() && !activity.isDestroyed();
    }

    CompletableFuture<PosterMapCapture.Result> capturePosterMap(PosterMapCapture.Request request,
            BooleanSupplier sessionGuard) {
        return posterCapture.capture(request, sessionGuard);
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
            } finally { handler.post(widgetCapture::close); }
        }, () -> loaded && posterCaptureAvailable());
        if (!accepted) handler.postDelayed(refreshWidgets, 2_000L);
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
        callbacks.recordMapFailure("海报地图 · " + message);
    }

    void preparePosterCaptureSdk() {
        MapsInitializer.updatePrivacyShow(activity, true, true);
        MapsInitializer.updatePrivacyAgree(activity, true);
        MapsInitializer.setApiKey(key());
        MapsInitializer.setProtocol(MapsInitializer.HTTPS);
        AMapUtilCoreApi.setCollectInfoEnable(false);
        AMapUtilCoreApi.setCollectIPEnable(false);
    }

    static int baseMapType(boolean dark, boolean satellite) {
        return satellite ? AMap.MAP_TYPE_SATELLITE : dark ? AMap.MAP_TYPE_NIGHT : AMap.MAP_TYPE_NORMAL;
    }

    void applySharedBaseMapStyle(AMap target, TextureMapView targetView, boolean dark, boolean satellite) {
        int type = baseMapType(dark, satellite);
        if (target.getMapType() != type) target.setMapType(type);
        target.setTrafficEnabled(false);
        target.showBuildings(false);
        target.showIndoorMap(false);
        target.setTouchPoiEnable(false);
        target.getUiSettings().setLogoPosition(AMapOptions.LOGO_POSITION_BOTTOM_LEFT);
        target.getUiSettings().setLogoLeftMargin(0);
        target.getUiSettings().setLogoBottomMargin(0);
        target.getUiSettings().setScaleControlsEnabled(false);
        target.getUiSettings().setZoomControlsEnabled(false);
        target.getUiSettings().setCompassEnabled(false);
        target.getUiSettings().setRotateGesturesEnabled(false);
        target.getUiSettings().setTiltGesturesEnabled(false);
        if (targetView != null) softenMapSurface(targetView, dark || satellite);
    }

    private static void softenMapSurface(View child, boolean darkMode) {
        if (child instanceof TextureView) {
            if (darkMode) {
                child.setLayerType(View.LAYER_TYPE_HARDWARE, null);
                return;
            }
            ColorMatrix colors = new ColorMatrix();
            colors.setSaturation(.48f);
            colors.postConcat(new ColorMatrix(new float[]{
                .82f, 0, 0, 0, 44,
                0, .82f, 0, 0, 45,
                0, 0, .82f, 0, 46,
                0, 0, 0, 1, 0
            }));
            Paint tint = new Paint();
            tint.setColorFilter(new ColorMatrixColorFilter(colors));
            child.setLayerType(View.LAYER_TYPE_HARDWARE, tint);
        } else if (child instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) child;
            for (int i = 0; i < group.getChildCount(); i++) softenMapSurface(group.getChildAt(i), darkMode);
        }
    }

    private void updateMapDetail(CameraPosition position) {
        if (!loaded || position == null || view.getWidth() == 0 || view.getHeight() == 0) return;
        layer.logoSize(map.getUiSettings().getLogoSize());
        try {
            applySharedQuickFilters(map, position.target, view.getWidth(), view.getHeight(),
                    "album", true, position.zoom, simplifyTrailLabels);
        } catch (RuntimeException failure) {
            callbacks.recordMapException(failure);
        }
        VisibleRegion region = map.getProjection().getVisibleRegion();
        if (region == null || region.latLngBounds == null) return;
        LatLngBounds area = region.latLngBounds;
        double south = area.southwest.latitude, north = area.northeast.latitude;
        double west = area.southwest.longitude, east = area.northeast.longitude;
        if (east < west) east += 360;
        double latitudePadding = Math.max(.012, (north - south) * .5);
        double longitudePadding = Math.max(.012, (east - west) * .5);
        callbacks.nativeEvent("album-map-detail", new JSONArray(Arrays.asList(
                west - longitudePadding, south - latitudePadding, east + longitudePadding, north + latitudePadding)).toString());
        LatLng southwest = originalCoordinate(area.southwest);
        LatLng northeast = originalCoordinate(area.northeast);
        callbacks.nativeEvent("album-browse-viewport", new JSONArray(Arrays.asList(
                southwest.longitude, southwest.latitude, northeast.longitude, northeast.latitude)).toString());
    }

    private static void applySharedFilter(AMap target, LatLng center, int width, int height,
            String name, int type, boolean enabled) {
        target.removePoiFilter(name);
        if (enabled) {
            PoiFilter filter = PoiFilter.createPoiFilterByCenter(
                    target, center, type, name, width * 2, height * 2);
            if (filter != null) target.addPoiFilter(filter);
        }
    }

    void applySharedQuickFilters(AMap target, LatLng center, int width, int height,
            String prefix, boolean keepCityNames, float zoom, boolean simplifyLabels) {
        keepCityNames = keepCityNames && target.getMapType() != AMap.MAP_TYPE_SATELLITE;
        applySharedFilter(target, center, width, height, prefix + "-road-shields",
                PoiFilter.FilterTypeRoadShield, keepCityNames && (simplifyLabels || zoom >= 5));
        applySharedFilter(target, center, width, height, prefix + "-poi",
                PoiFilter.FilterTypePoi, keepCityNames && (simplifyLabels || zoom >= 10));
        applySharedFilter(target, center, width, height, prefix + "-road-names",
                PoiFilter.FilterTypeRoadName, keepCityNames && simplifyLabels);
    }

    private void finishGesture() {
        if (touched && moved) {
            firstPosition = false;
            if (route.isEmpty()) reportViewport();
            else if (trailCameraScene >= 0 && gestureCamera != null && map != null) {
                CameraPosition actual = map.getCameraPosition();
                boolean zoomed = actual != null && Math.abs(actual.zoom - gestureCamera.zoom) >= .02f;
                boolean panned = actual != null && distanceKm(actual.target, gestureCamera.target) > .001;
                if (zoomed || panned) {
                    trailManualScene = trailCameraScene;
                    pendingTrailFollow = null;
                    double suggestion = Double.isFinite(gestureCameraSuggestion) ? gestureCameraSuggestion : trailCameraSuggestion;
                    double actualSpan = horizontalCameraSpan(actual);
                    if (zoomed && Double.isFinite(actualSpan) && actualSpan > 0 && Double.isFinite(suggestion) && suggestion > 0) {
                        trailCameraSpanFactor = clamp(actualSpan / suggestion, 1.0 / 1024, 1024);
                    }
                }
            }
        }
        gestureCamera = null;
        gestureCameraSuggestion = Double.NaN;
        touched = false;
        moved = false;
        roadFollowInterrupted = false;
        if (pendingTrailFollow != null) {
            LatLng target = pendingTrailFollow;
            pendingTrailFollow = null;
            followTrailIfOutside(target);
        }
    }

    void update(JSONObject command) {
        long sequence = command.optLong("sequence");
        if (sequence <= photoSequence || !acceptScope(command, sequence)) return;
        photoSequence = sequence;
        try {
            JSONObject anchor = command.optJSONObject("anchor");
            current = readPosition(anchor);
            boolean hold = command.optBoolean("hold");
            boolean canFollow = !hold || command.optBoolean("followOutside");
            boolean deviceHoldsCamera = deviceHoldsPhoto(current);
            if (current != null && route.isEmpty() && pendingTarget == 0 && !touched && canFollow
                    && !deviceHoldsCamera) {
                Point screen = map.getProjection().toScreenLocation(current.projected);
                if (firstPosition && !hold) {
                    firstPosition = false;
                    map.moveCamera(CameraUpdateFactory.newLatLngZoom(current.projected, 14));
                } else if (screen != null && (screen.x < view.getWidth() * .275 || screen.x > view.getWidth() * .725
                        || screen.y < view.getHeight() * .275 || screen.y > view.getHeight() * .725)) {
                    map.animateCamera(CameraUpdateFactory.changeLatLng(current.projected), 90, null);
                }
            }
            scheduleRender();
        } catch (RuntimeException failure) {
            callbacks.recordMapException(failure);
        }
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
            HeatLocation saved = hotspots.get(key);
            LatLng original = saved != null ? saved.original
                    : new LatLng(lat / HEAT_COORDINATE_SCALE, lng / HEAT_COORDINATE_SCALE);
            updated.put(key, new HeatLocation(original, saved != null ? saved.projected : project(original), count));
        }
        hotspots = updated;
        scheduleRender();
        callbacks.nativeEvent("album-map-heat-ready",
                new JSONArray(Arrays.asList(sequence, buckets.length())).toString());
    }

    private boolean forMap(JSONObject command) {
        return map != null && loaded && command.optLong("instance") == instanceSequence;
    }

    void updateTrailStyle(JSONObject command) {
        long sequence = command.optLong("sequence");
        if (!forMap(command) || sequence <= trailStyleSequence) return;
        trailStyleSequence = sequence;
        int light = configuredColor(command.optString("light"), trailLight);
        int dark = configuredColor(command.optString("dark"), trailDark);
        int width = Math.max(2, Math.min(7, command.optInt("width", 4)));
        boolean glow = command.optBoolean("glow", true);
        if (light != trailLight || dark != trailDark || width != trailWidth || glow != trailGlow) {
            trailLight = light;
            trailDark = dark;
            trailWidth = width;
            trailGlow = glow;
            refreshTrailStyle();
        }
        boolean simplify = command.optBoolean("simplifyLabels");
        if (simplify != simplifyTrailLabels) {
            simplifyTrailLabels = simplify;
            updateMapDetail(map.getCameraPosition());
        }
        String nextSkin = command.optString("themeSkin", command.optBoolean("retroSnake") ? "gameboy" : "warm");
        if (nextSkin == null || nextSkin.isEmpty()) nextSkin = "warm";
        if (!nextSkin.equals(themeSkin)) {
            themeSkin = nextSkin;
            if (layer != null) layer.setThemeSkin(themeSkin);
            scheduleRender();
        }
    }

    private static int configuredColor(String value, int fallback) {
        return value.matches("#[0-9A-Fa-f]{6}") ? Color.parseColor(value) : fallback;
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

    private static boolean wideBubble(String size) { return size.equals("xlarge") || size.equals("scenic"); }

    void updateTrailContext(JSONObject command) {
        long sequence = command.optLong("sequence");
        if (!forMap(command) || sequence <= trailContextSequence) return;
        trailContextSequence = sequence;
        JSONObject context = command.optJSONObject("context");
        String signature = context == null ? "" : context.toString();
        if (signature.equals(trailContextSignature)) return;
        clearTrailContext();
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
        if (request <= 0 || keyword.isEmpty() || keyword.length() > 80 || !hasKey()
                || !preferences.getBoolean("amap-consent", false)) return;
        long generation = mapGeneration;
        places.search(keyword, request, key(), (id, results, error) -> {
            if (generation != mapGeneration) return;
            try {
                JSONObject detail = new JSONObject().put("request", id).put("places", results);
                if (error != null) detail.put("error", error);
                callbacks.nativeEvent("album-place-results", detail.toString());
            } catch (org.json.JSONException failure) {
                callbacks.recordMapException(failure);
            }
        });
    }

    void cancelPlaceSearch(long instance, long sequence) {
        if (instance != instanceSequence || sequence <= searchSequence) return;
        searchSequence = sequence;
        places.cancel();
    }

    void showPlace(JSONObject command) {
        if (!forMap(command) || command.optLong("sequence") <= targetSequence) return;
        targetSequence = command.optLong("sequence");
        JSONObject place = command.optJSONObject("place");
        if (place == null) {
            pendingTarget = 0;
            pendingCenter = null;
            displayedTarget = 0;
            return;
        }
        double lat = place.optDouble("lat"), lng = place.optDouble("lng");
        float zoom = (float) place.optDouble("zoom");
        int request = command.optInt("request");
        if (!coordinateValid(lat, lng) || !Float.isFinite(zoom) || zoom < 3 || zoom > 20 || request <= 0
                || request == displayedTarget) return;
        pendingTarget = 0;
        cancelCameraMotion(true);
        map.stopAnimation();
        firstPosition = false;
        touched = false;
        LatLng original = new LatLng(lat, lng);
        boolean useWgs84 = "wgs84".equals(place.optString("coordinateSystem"));
        pendingCenter = useWgs84 ? original : originalCoordinate(original);
        LatLng center = useWgs84 ? project(original) : original;
        CameraUpdate camera = CameraUpdateFactory.newLatLngZoom(center, zoom);
        JSONObject extent = place.optJSONObject("bounds");
        if (extent != null) {
            double south = extent.optDouble("south"), west = extent.optDouble("west");
            double north = extent.optDouble("north"), east = extent.optDouble("east");
            if (coordinateValid(south, west) && coordinateValid(north, east) && south < north && west < east) {
                LatLng southwest = new LatLng(south, west), northeast = new LatLng(north, east);
                LatLngBounds area = new LatLngBounds(useWgs84 ? project(southwest) : southwest,
                        useWgs84 ? project(northeast) : northeast);
                int padding = Math.min(view.getWidth(), view.getHeight()) / 12;
                camera = CameraUpdateFactory.newLatLngBounds(area, padding);
            }
        }
        pendingTarget = request;
        displayedTarget = request;
        map.moveCamera(camera);
        handler.postDelayed(() -> { if (map != null && pendingTarget == request) reportPlaceArea(); }, 360);
    }

    private void reportPlaceArea() {
        if (pendingTarget == 0 || pendingCenter == null) return;
        LatLngBounds area = visibleOriginalBounds();
        if (area == null) return;
        callbacks.nativeEvent("album-place-area", new JSONArray(Arrays.asList(pendingTarget,
                area.southwest.longitude, area.southwest.latitude, area.northeast.longitude, area.northeast.latitude,
                pendingCenter.latitude, pendingCenter.longitude)).toString());
        pendingTarget = 0;
        pendingCenter = null;
    }

    private static boolean coordinateValid(double lat, double lng) {
        return Double.isFinite(lat) && Double.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
    }

    private static double cameraSuggestion(JSONObject command) {
        double span = command.optDouble("cameraSpanMeters", Double.NaN);
        int scene = command.optInt("cameraScene", -1);
        return scene >= 0 && scene < MAX_ROUTE_POINTS && Double.isFinite(span) && span > 0
                ? clamp(span, 20, 40_000_000) : Double.NaN;
    }

    private double horizontalCameraSpan(CameraPosition position) {
        if (map == null || view == null || view.getWidth() <= 0 || position == null || position.target == null) return Double.NaN;
        double metersPerPixel = Double.NaN;
        try { metersPerPixel = map.getScalePerPixel(); }
        catch (RuntimeException ignored) { /* Compute the north-up Mercator scale below. */ }
        if (!Double.isFinite(metersPerPixel) || metersPerPixel <= 0) {
            metersPerPixel = 40_075_016.686 * latitudeScale(position.target.latitude) / (256 * Math.pow(2, position.zoom));
        }
        return view.getWidth() * metersPerPixel;
    }

    private static double latitudeScale(double latitude) {
        return Math.max(.08, Math.cos(Math.toRadians(latitude)));
    }

    private float zoomForCameraSpan(LatLng target, double span) {
        CameraPosition current = map == null ? null : map.getCameraPosition();
        double width = horizontalCameraSpan(current);
        if (!Double.isFinite(width) || width <= 0 || !Double.isFinite(span) || span <= 0 || target == null) return Float.NaN;
        double targetWidth = width * latitudeScale(target.latitude) / latitudeScale(current.target.latitude);
        return (float) clamp(current.zoom + Math.log(targetWidth / span) / Math.log(2), map.getMinZoomLevel(), map.getMaxZoomLevel());
    }

    private TrailCameraPlan trailCameraPlan(JSONObject command, int step) {
        double span = cameraSuggestion(command);
        if (!Double.isFinite(span)) return null;
        int scene = command.optInt("cameraScene", -1);
        boolean entering = scene != trailCameraScene;
        boolean changed = entering || !Double.isFinite(trailAppliedSuggestion)
                || trailManualScene != scene && (span >= trailAppliedSuggestion * 1.25 || span <= trailAppliedSuggestion / 1.25);
        boolean held = fingerDown || touched || deviceHoldRoute == trailId && deviceHoldStep == step;
        float zoom = changed && !held ? zoomForCameraSpan(edgeTarget(step), span * trailCameraSpanFactor) : Float.NaN;
        return new TrailCameraPlan(scene, span, entering, zoom);
    }

    private void applyCameraPlan(TrailCameraPlan plan) {
        if (plan == null) {
            trailCameraScene = -1;
            trailManualScene = -1;
            trailCameraSuggestion = Double.NaN;
            trailAppliedSuggestion = Double.NaN;
            return;
        }
        if (plan.scene != trailCameraScene) {
            trailManualScene = -1;
            trailAppliedSuggestion = Double.NaN;
        }
        trailCameraScene = plan.scene;
        trailCameraSuggestion = plan.span;
        if (plan.adjusts()) trailAppliedSuggestion = plan.span;
        else if (fingerDown || touched || deviceHoldRoute == trailId && deviceHoldStep == trailStep) {
            trailManualScene = plan.scene;
            trailAppliedSuggestion = plan.span;
        }
    }

    private boolean manualTrailScene() {
        return trailCameraScene >= 0 && trailManualScene == trailCameraScene;
    }

    private void logAdaptiveCamera(String message) {
        android.util.Log.i("ShiguangMap", message);
        callbacks.recordMapFailure(message);
    }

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
            List<LatLng> incoming = new ArrayList<>(points.length());
            for (int i = 0; i < points.length(); i++) {
                JSONArray pair = points.optJSONArray(i);
                if (pair == null || pair.length() < 2) {
                    requestTrailSync(id);
                    return;
                }
                double lat = pair.optDouble(0, Double.NaN), lng = pair.optDouble(1, Double.NaN);
                if (!coordinateValid(lat, lng)) {
                    requestTrailSync(id);
                    return;
                }
                incoming.add(project(new LatLng(lat, lng)));
            }
            List<Integer> incomingBreaks = readRouteBreaks(command.optJSONArray("breaks"), start,
                    start + incoming.size());
            boolean incomingEdgeModel = command.has("edges");
            List<RouteEdge> incomingEdges = readRouteEdges(command.optJSONArray("edges"), start,
                    start + incoming.size());
            if (incomingBreaks == null || incomingEdges == null) {
                requestTrailSync(id);
                return;
            }
            int overlap = initializing ? 0 : Math.min(route.size() - start, incoming.size());
            for (int i = 0; i < overlap; i++) {
                if (!samePoint(route.get(start + i), incoming.get(i))) {
                    requestTrailSync(id);
                    return;
                }
            }
            if (initializing) {
                int previousScene = trailCameraScene, previousManualScene = trailManualScene;
                double previousSuggestion = trailCameraSuggestion, previousApplied = trailAppliedSuggestion;
                double previousFactor = trailCameraSpanFactor;
                clearTrail();
                if (sameLogicalTrip) {
                    trailCameraScene = previousScene;
                    trailManualScene = previousManualScene;
                    trailCameraSuggestion = previousSuggestion;
                    trailAppliedSuggestion = previousApplied;
                    trailCameraSpanFactor = previousFactor;
                }
                route = new ArrayList<>(total);
                routeEdges.clear();
                routeEdges.addAll(Collections.nCopies(total, null));
                routeTotal = total;
                trailId = id;
                trailTripId = incomingTripId;
                touched = false;
                pendingTarget = 0;
                pendingCenter = null;
                firstPosition = false;
            }
            routeEdgeModel |= incomingEdgeModel;
            for (int i = overlap; i < incoming.size(); i++) route.add(incoming.get(i));
            for (RouteEdge edge : incomingEdges) routeEdges.set(edge.index, edge);
            appendRouteBreaks(incomingBreaks);
            if (initializing) {
                if (sameLogicalTrip) fittedTrailId = trailId;
                else if (Double.isFinite(cameraSuggestion(command))) fittedTrailId = trailId;
                else fitInitialTrail(command, incoming);
            }
        } else if (id != trailId) {
            requestTrailSync(id);
            return;
        }
        if (command.optBoolean("prepare")) return;
        if (route.isEmpty()) {
            requestTrailSync(id);
            return;
        }
        int step = command.optInt("step", -1);
        if (step < 0 || step >= route.size()) {
            requestTrailSync(id);
            return;
        }
        TrailCameraPlan cameraPlan = trailCameraPlan(command, step);
        boolean waitForMap = command.optBoolean("waitForMap") || cameraPlan != null && cameraPlan.adjusts();
        if (trailMapWait != null && waitForMap && trailMapWait.matches(command, step)) {
            trailMapWait.command = command;
            return;
        }
        cancelTrailMapWait();
        cameraPlan = trailCameraPlan(command, step);
        waitForMap = command.optBoolean("waitForMap") || cameraPlan != null && cameraPlan.adjusts();
        if (waitForMap && waitForTrailMap(command, step, cameraPlan)) return;
        showTrailStep(command, step, false, null, 0, cameraPlan);
    }

    private void showTrailStep(JSONObject command, int step, boolean preparedView, CameraPosition motionOrigin,
            double motionSpan, TrailCameraPlan cameraPlan) {
        updateTrailAppearance(command);
        if (command.has("showLine")) {
            boolean showLine = command.optBoolean("showLine");
            if (showLine != routeLineVisible) {
                routeLineVisible = showLine;
                setRouteLineVisibility();
            }
        }
        routePhotoVisible = command.optBoolean("showPhoto", true);
        int photoWaitMs = Math.max(0, Math.min(700, command.optInt("photoWaitMs", 700)));
        int previousStep = trailStep;
        long seek = command.optLong("seek", 0);
        boolean jumped = seek != trailSeek;
        LatLng previousPosition = trailVisualPosition;
        if (step != previousStep || jumped) cancelTrailFrameTimeout();
        trailStep = step;
        trailSeek = seek;
        if (command.has("anchor")) trailPhoto = readPosition(command.optJSONObject("anchor"));
        scheduleRender();
        int duration = Math.max(0, Math.min(5000, command.optInt("duration", 1000)));
        boolean cameraMotion = command.optBoolean("cameraMotion", true) && duration > 0 && !jumped;
        double cameraSpeed = command.optDouble("cameraSpeed", 1);
        if (!Double.isFinite(cameraSpeed)) cameraSpeed = 1;
        cameraSpeed = Math.max(.5, Math.min(2, cameraSpeed));
        RouteEdge activeEdge = routeEdge(step);
        boolean adaptiveChange = cameraPlan != null && cameraPlan.adjusts();
        float adaptiveZoom = adaptiveChange ? cameraPlan.zoom : Float.NaN;
        applyCameraPlan(cameraPlan);
        boolean roadFollow = !preparedView && !adaptiveChange && command.optBoolean("roadFollow") && activeEdge != null
                && activeEdge.kind.equals("road") && duration > 0 && !jumped;
        LatLng target = edgeTarget(step);
        LatLng cameraTarget = new LatLng(clamp(target.latitude, -MERCATOR_MAX_LATITUDE, MERCATOR_MAX_LATITUDE), target.longitude);
        prepareTrailFrame(photoWaitMs);
        boolean movingPreparedCamera = false;
        if (motionOrigin != null && cameraMotion) {
            map.moveCamera(CameraUpdateFactory.newCameraPosition(motionOrigin));
            movingPreparedCamera = startCameraMotion(motionOrigin, cameraTarget, motionSpan, cameraSpeed, adaptiveZoom);
        }
        if (previousPosition != null && step == previousStep) {
            if (duration == 0) {
                cancelTrailAnimation();
                setTrailPosition(target, 0);
                updateRouteLines(step);
            } else if (trailAnimator == null) {
                setTrailPosition(target, 0);
                updateRouteLines(step);
            } else {
                updateRouteLines(trailLineStep);
            }
            finishTrailFrameCamera(!movingPreparedCamera && (preparedView
                    || !followTrailForFrame(cameraTarget, cameraMotion, cameraSpeed, duration > 0, cameraPlan)));
            return;
        }
        boolean direct = jumped || previousPosition == null || step != previousStep + 1 || isRouteBreak(step)
                || samePoint(previousPosition, target) || duration == 0
                || (routeEdgeModel && activeEdge == null)
                || !resumed || view == null || !view.isShown() || layer == null || !layer.isShown();
        if (activeEdge != null) direct = jumped || previousPosition == null || step != previousStep + 1
                || samePoint(previousPosition, target) || duration == 0
                || !resumed || view == null || !view.isShown() || layer == null || !layer.isShown();
        if (direct) {
            cancelTrailAnimation();
            setTrailPosition(target, 0);
            updateRouteLines(step);
            if (!jumped && previousPosition != null && step == previousStep + 1 && !samePoint(previousPosition, target)
                    && resumed && view != null && view.isShown()) {
                double directDist = GoogleMapProjection.distanceMeters(
                        previousPosition.latitude, previousPosition.longitude, target.latitude, target.longitude);
                callbacks.hapticTrailMove(directDist, duration, activeEdge == null ? "local" : activeEdge.kind);
            }
        } else {
            updateRouteLines(trailLineStep);
            roadFollowInterrupted = fingerDown || touched;
            if (roadFollow) prepareRoadFollow(previousPosition);
            animateTrail(activeEdge == null
                    ? new ArrayList<>(Arrays.asList(previousPosition, target)) : activeEdge.points,
                    activeEdge == null ? "road" : activeEdge.kind, duration, roadFollow);
        }
        finishTrailFrameCamera(!movingPreparedCamera && (preparedView || roadFollow
                || !followTrailForFrame(cameraTarget, cameraMotion, cameraSpeed, duration > 0, cameraPlan)));
    }

    private boolean waitForTrailMap(JSONObject command, int step, TrailCameraPlan cameraPlan) {
        if (!resumed || map == null || view == null || !view.isShown() || layer == null || !layer.isShown()
                || fingerDown || touched || (deviceHoldRoute == trailId && deviceHoldStep == step)) return false;
        if (cameraMotionActive && step == trailStep && command.optLong("seek") == trailSeek
                && command.optBoolean("cameraMotion", true) && command.optInt("duration", 1000) > 0
                && (cameraPlan == null || !cameraPlan.adjusts())) return false;
        if (deviceHoldRoute != 0) clearDeviceCameraHold();
        int width = view.getWidth(), height = view.getHeight();
        if (width <= 0 || height <= 0) return false;
        LatLng target = edgeTarget(step);
        LatLng cameraTarget = new LatLng(clamp(target.latitude, -MERCATOR_MAX_LATITUDE, MERCATOR_MAX_LATITUDE), target.longitude);
        boolean adaptiveChange = cameraPlan != null && cameraPlan.adjusts();
        boolean respectManualScene = cameraPlan != null && manualTrailScene() && !adaptiveChange;
        CameraPosition origin = map.getCameraPosition();
        if (origin == null || origin.target == null) return false;
        Point screen = map.getProjection().toScreenLocation(cameraTarget);
        boolean animate = trailVisualPosition != null && step == trailStep + 1 && command.optLong("seek") == trailSeek
                && command.optBoolean("cameraMotion", true) && command.optInt("duration", 1000) > 0 && !respectManualScene;
        double span = animate ? cinematicSpan(step, cameraTarget, screen, width, height, cameraPlan != null && cameraPlan.entering) : 0;
        RouteEdge edge = routeEdge(step);
        boolean continuousRoad = edge != null && edge.kind.equals("road")
                && step == trailStep + 1 && command.optLong("seek") == trailSeek && command.optInt("duration", 1000) > 0;
        boolean significantZoom = adaptiveChange && Math.abs(cameraPlan.zoom - origin.zoom) >= .25f;
        boolean sceneChange = adaptiveChange && cameraPlan.entering;
        boolean outside = screen == null || screen.x < 0 || screen.x > width || screen.y < 0 || screen.y > height;
        // Ordinary playback uses the live map's own tile loading instead of taking a screenshot on every frame.
        if (!sceneChange && !significantZoom && (continuousRoad || !outside && span <= 0)) return false;
        finishTrailAnimation();
        cancelCameraMotion(false);
        origin = map.getCameraPosition();
        if (origin == null || origin.target == null) return false;
        float destinationZoom = adaptiveChange ? cameraPlan.zoom : origin.zoom;
        CameraPosition destination = new CameraPosition.Builder(origin).target(cameraTarget).zoom(destinationZoom).build();
        if (width == readyTrailWidth && height == readyTrailHeight && destination.equals(readyTrailCamera)
                && destination.equals(origin)) {
            showTrailStep(command, step, true, null, 0, cameraPlan);
            return true;
        }
        CameraPosition motionOrigin = animate && (span > 0 || adaptiveChange) ? origin : null;
        CameraPosition midpoint = motionOrigin != null && span > 0 ? wideCameraPosition(origin, cameraTarget, span, destinationZoom) : null;
        trailMapWait = new TrailMapWait(command, step, origin, destination, midpoint, motionOrigin, span, cameraPlan);
        trailMapWait.start();
        return true;
    }

    private void cancelTrailMapWait() {
        cancelTrailMapWait(true);
    }

    private void cancelTrailMapWait(boolean restoreOrigin) {
        if (trailMapWait == null) return;
        TrailMapWait pending = trailMapWait;
        trailMapWait = null;
        pending.close(restoreOrigin);
        callbacks.trailBasemapWaiting(false);
    }

    /** Keeps the previous viewport visible while the live SDK prepares the next one. */
    private final class TrailMapWait {
        JSONObject command;
        final int step;
        final long routeId, seek;
        final CameraPosition origin;
        final CameraPosition destination;
        final CameraPosition midpoint;
        final CameraPosition motionOrigin;
        final double motionSpan;
        final TrailCameraPlan cameraPlan;
        boolean preparingMidpoint;
        final Runnable retry = () -> sample(false);
        final Runnable slowNotice = () -> {
            slow = true;
            signal(true);
        };
        final Runnable hardDeadline = () -> deliver(false);
        Runnable stageDeadline;
        Runnable snapshotTimeout;
        long attempt;
        boolean slow;
        ImageView cover;
        Bitmap coverBitmap;

        TrailMapWait(JSONObject command, int step, CameraPosition origin, CameraPosition destination, CameraPosition midpoint,
                CameraPosition motionOrigin, double motionSpan, TrailCameraPlan cameraPlan) {
            this.command = command;
            this.step = step;
            routeId = trailId;
            seek = command.optLong("seek");
            this.origin = origin;
            this.destination = destination;
            this.midpoint = midpoint;
            this.motionOrigin = motionOrigin;
            this.motionSpan = motionSpan;
            this.cameraPlan = cameraPlan;
            preparingMidpoint = midpoint != null;
        }

        boolean matches(JSONObject next, int nextStep) {
            return step == nextStep && seek == next.optLong("seek")
                    && command.optInt("cameraScene", -1) == next.optInt("cameraScene", -1)
                    && Double.compare(cameraSuggestion(command), cameraSuggestion(next)) == 0
                    && command.optBoolean("cameraMotion", true) == next.optBoolean("cameraMotion", true)
                    && (command.optInt("duration", 1000) > 0) == (next.optInt("duration", 1000) > 0);
        }

        void start() {
            callbacks.trailBasemapWaiting(true);
            signal(true);
            if (cameraPlan != null && cameraPlan.adjusts()) {
                logAdaptiveCamera("自适应取景 · 场景 " + (cameraPlan.scene + 1) + " · 建议 " + Math.round(cameraPlan.span)
                        + " m · 目标 " + Math.round(cameraPlan.span * trailCameraSpanFactor) + " m · 等待底图");
            }
            handler.postDelayed(slowNotice, TRAIL_BASEMAP_SLOW_MS);
            handler.postDelayed(hardDeadline, TRAIL_MAP_WAIT_LIMIT_MS);
            if (destination != null && trailVisualPosition != null) sample(true);
            else beginPreparedView();
        }

        CameraPosition requestedView() { return preparingMidpoint ? midpoint : destination; }

        void beginPreparedView() {
            if (trailMapWait != this) return;
            clearSnapshotTimeout();
            handler.removeCallbacks(retry);
            clearStageDeadline();
            stageDeadline = () -> {
                if (trailMapWait != this) return;
                if (preparingMidpoint) {
                    if (cameraPlan != null && cameraPlan.adjusts()) logAdaptiveCamera("自适应取景 · 中点底图较慢，继续准备目标");
                    preparingMidpoint = false;
                    beginPreparedView();
                } else deliver(false);
            };
            handler.postDelayed(stageDeadline, preparingMidpoint ? TRAIL_MIDPOINT_WAIT_MS : TRAIL_TARGET_WAIT_MS);
            moveToPreparedView();
        }

        void moveToPreparedView() {
            try {
                CameraPosition target = requestedView();
                if (target != null) map.moveCamera(CameraUpdateFactory.newCameraPosition(target));
                handler.postDelayed(retry, target == null ? 0 : 120);
            } catch (RuntimeException failure) { retryLater(); }
        }

        void sample(boolean savePrevious) {
            if (trailMapWait != this || snapshotTimeout != null) return;
            try {
                final CameraPosition camera = map.getCameraPosition();
                final int width = view.getWidth(), height = view.getHeight();
                CameraPosition target = requestedView();
                if (!savePrevious && target != null) {
                    Point point = map.getProjection().toScreenLocation(target.target);
                    if (camera == null || Math.abs(camera.zoom - target.zoom) > .04f || point == null
                            || Math.abs(point.x - width / 2) > 4 || Math.abs(point.y - height / 2) > 4) {
                        map.moveCamera(CameraUpdateFactory.newCameraPosition(target));
                        retryLater();
                        return;
                    }
                }
                long snapshot = ++attempt;
                snapshotTimeout = () -> missedSnapshot(savePrevious);
                handler.postDelayed(snapshotTimeout, savePrevious ? TRAIL_COVER_TIMEOUT_MS : TRAIL_SNAPSHOT_TIMEOUT_MS);
                map.getMapScreenShot(new AMap.OnMapScreenShotListener() {
                    @Override public void onMapScreenShot(Bitmap bitmap) { /* Use the SDK render status. */ }
                    @Override public void onMapScreenShot(Bitmap bitmap, int status) {
                        boolean retained = false;
                        if (trailMapWait == TrailMapWait.this && snapshot == attempt && snapshotTimeout != null) {
                            clearSnapshotTimeout();
                            boolean usable = bitmap != null && !bitmap.isRecycled() && camera != null
                                    && camera.equals(map.getCameraPosition()) && width == view.getWidth() && height == view.getHeight();
                            boolean ready = status == 1 && usable;
                            if (savePrevious) {
                                if (usable) {
                                    cover = new ImageView(activity);
                                    cover.setScaleType(ImageView.ScaleType.FIT_XY);
                                    cover.setImageBitmap(bitmap);
                                    coverBitmap = bitmap;
                                    host.addView(cover, host.indexOfChild(layer), new FrameLayout.LayoutParams((FrameLayout.LayoutParams) view.getLayoutParams()));
                                    retained = true;
                                }
                                if (cover == null && motionOrigin != null) startWithoutCover();
                                else beginPreparedView();
                            } else if (ready) {
                                if (preparingMidpoint) {
                                    if (cameraPlan != null && cameraPlan.adjusts()) logAdaptiveCamera("自适应取景 · 中点底图就绪");
                                    preparingMidpoint = false;
                                    beginPreparedView();
                                } else {
                                    readyTrailCamera = camera;
                                    readyTrailWidth = width;
                                    readyTrailHeight = height;
                                    if (cameraPlan != null && cameraPlan.adjusts()) {
                                        logAdaptiveCamera("自适应取景 · 场景 " + (cameraPlan.scene + 1) + " · 目标底图就绪 · 实际 "
                                                + Math.round(horizontalCameraSpan(camera)) + " m");
                                    }
                                    deliver(true);
                                }
                            } else retryLater();
                        }
                        if (!retained && bitmap != null && !bitmap.isRecycled()) bitmap.recycle();
                    }
                }, handler);
            } catch (RuntimeException failure) { missedSnapshot(savePrevious); }
        }

        void retryLater() {
            if (trailMapWait != this) return;
            handler.removeCallbacks(retry);
            handler.postDelayed(retry, 200);
        }

        void missedSnapshot(boolean savePrevious) {
            if (trailMapWait != this) return;
            clearSnapshotTimeout();
            if (savePrevious && motionOrigin != null && cover == null) startWithoutCover();
            else if (savePrevious) beginPreparedView();
            else retryLater();
        }

        void clearSnapshotTimeout() {
            if (snapshotTimeout != null) handler.removeCallbacks(snapshotTimeout);
            snapshotTimeout = null;
        }

        void clearStageDeadline() {
            if (stageDeadline != null) handler.removeCallbacks(stageDeadline);
            stageDeadline = null;
        }

        void startWithoutCover() {
            if (trailMapWait != this) return;
            logAdaptiveCamera("轨迹旧底图截图较慢，继续实时转场");
            cancelTrailMapWait(false);
            showTrailStep(command, step, false, motionOrigin, motionSpan, cameraPlan);
        }

        void deliver(boolean ready) {
            if (trailMapWait != this) return;
            // The map may still be fetching tiles on a slow connection. Keep the playback responsive.
            boolean destinationSelected = ready;
            if (!ready) {
                logAdaptiveCamera("轨迹底图等待较慢，按当前地图继续播放");
                try {
                    if (map != null && destination != null) {
                        map.moveCamera(CameraUpdateFactory.newCameraPosition(destination));
                        destinationSelected = true;
                    }
                } catch (RuntimeException ignored) { /* The normal follow camera will retry. */ }
            }
            CameraPosition from = cover != null && !fingerDown && !touched ? motionOrigin : null;
            cancelTrailMapWait(false);
            showTrailStep(command, step, destinationSelected, from, motionSpan, cameraPlan);
        }

        void interruptForGesture() {
            cancelTrailMapWait(true);
            showTrailStep(command, step, true, null, 0, trailCameraPlan(command, step));
        }

        void close(boolean restoreOrigin) {
            signal(false);
            handler.removeCallbacks(retry);
            handler.removeCallbacks(slowNotice);
            handler.removeCallbacks(hardDeadline);
            clearStageDeadline();
            clearSnapshotTimeout();
            if (cover != null) {
                if (restoreOrigin && map != null && origin != null) {
                    map.moveCamera(CameraUpdateFactory.newCameraPosition(origin));
                }
                cover.setImageDrawable(null);
                host.removeView(cover);
                cover = null;
            }
            if (coverBitmap != null && !coverBitmap.isRecycled()) coverBitmap.recycle();
            coverBitmap = null;
            scheduleRender();
        }

        private void signal(boolean waiting) {
            callbacks.nativeEvent("album-map-trail-wait", new JSONArray(Arrays.asList(routeId, step, waiting, seek, slow)).toString());
        }
    }

    private void prepareTrailFrame(int photoWaitMs) {
        cancelTrailFrameTimeout();
        trailFrameVersion++;
        trailFrameRoute = trailId;
        trailFrameStep = trailStep;
        trailFrameSeek = trailSeek;
        trailFramePhotoReady = false;
        trailFrameCameraReady = false;
        trailFrameEmitted = false;
        loadThumbnail(routePhotoVisible ? trailPhoto : null);
        if (thumbnailLoading && photoWaitMs > 0) {
            final long version = trailFrameVersion;
            trailFrameTimeout = () -> {
                if (version != trailFrameVersion) return;
                trailFrameTimeout = null;
                trailFramePhotoReady = true;
                emitTrailFrameIfReady();
            };
            handler.postDelayed(trailFrameTimeout, photoWaitMs);
            return;
        }
        trailFramePhotoReady = true;
    }

    private void finishTrailFrameCamera(boolean ready) {
        if (ready) trailFrameCameraReady = true;
        emitTrailFrameIfReady();
    }

    private void emitTrailFrameIfReady() {
        if (trailFrameEmitted || !trailFramePhotoReady || !trailFrameCameraReady
                || trailId == 0 || trailFrameRoute != trailId
                || trailFrameStep != trailStep || trailFrameSeek != trailSeek) return;
        trailFrameEmitted = true;
        callbacks.nativeEvent("album-map-trail-frame", new JSONArray(Arrays.asList(
                trailFrameRoute, trailFrameStep, trailFrameSeek)).toString());
    }

    private void cancelTrailFrameTimeout() {
        if (trailFrameTimeout != null) handler.removeCallbacks(trailFrameTimeout);
        trailFrameTimeout = null;
    }

    private List<Integer> readRouteBreaks(JSONArray breaks, int start, int end) {
        List<Integer> result = new ArrayList<>();
        if (breaks == null) return result;
        int previous = -1;
        for (int i = 0; i < breaks.length(); i++) {
            int boundary = breaks.optInt(i, -1);
            if (boundary < start || boundary >= end || boundary <= previous) return null;
            previous = boundary;
            if (boundary > 0) result.add(boundary);
        }
        return result;
    }

    private List<RouteEdge> readRouteEdges(JSONArray edges, int start, int end) {
        List<RouteEdge> result = new ArrayList<>();
        if (edges == null) return result;
        int previous = -1;
        for (int i = 0; i < edges.length(); i++) {
            JSONObject item = edges.optJSONObject(i);
            if (item == null) return null;
            int index = item.optInt("index", -1);
            String kind = item.optString("kind");
            JSONArray points = item.optJSONArray("points");
            String emoji = item.optString("emoji");
            if (index < start || index >= end || index <= previous || index <= 0
                    || !(kind.equals("road") || kind.equals("local") || kind.equals("transfer"))
                    || points == null || points.length() < 2 || points.length() > 256 || emoji.length() > 24) return null;
            List<LatLng> geometry = new ArrayList<>(points.length());
            for (int pointIndex = 0; pointIndex < points.length(); pointIndex++) {
                JSONArray pair = points.optJSONArray(pointIndex);
                if (pair == null || pair.length() < 2) return null;
                double lat = pair.optDouble(0, Double.NaN), lng = pair.optDouble(1, Double.NaN);
                if (!coordinateValid(lat, lng)) return null;
                geometry.add(project(new LatLng(lat, lng)));
            }
            result.add(new RouteEdge(index, kind, geometry, emoji));
            previous = index;
        }
        return result;
    }

    private void appendRouteBreaks(List<Integer> breaks) {
        boolean rebuild = false;
        for (int boundary : breaks) {
            int insertion = Collections.binarySearch(routeBreaks, boundary);
            if (insertion < 0) {
                routeBreaks.add(-insertion - 1, boundary);
                rebuild |= boundary <= trailLineStep;
            }
        }
        if (rebuild) rebuildRouteLines(trailLineStep);
    }

    private void fitInitialTrail(JSONObject command, List<LatLng> firstChunk) {
        if (fittedTrailId == trailId) return;
        JSONObject extent = command.optJSONObject("extent");
        LatLngBounds area = null;
        if (extent != null) {
            double south = extent.optDouble("south", Double.NaN);
            double west = extent.optDouble("west", Double.NaN);
            double north = extent.optDouble("north", Double.NaN);
            double east = extent.optDouble("east", Double.NaN);
            if (coordinateValid(south, west) && coordinateValid(north, east) && south <= north) {
                if (south == north && west == east) {
                    map.moveCamera(CameraUpdateFactory.newLatLngZoom(project(new LatLng(south, west)), 14));
                    fittedTrailId = trailId;
                    return;
                }
                if (south < north && west < east) {
                    area = new LatLngBounds(project(new LatLng(south, west)), project(new LatLng(north, east)));
                } else {
                    moveCameraToWrappedExtent(south, west, north, east);
                    fittedTrailId = trailId;
                    return;
                }
            }
        }
        if (area == null && routeTotal == 1 && !firstChunk.isEmpty()) {
            map.moveCamera(CameraUpdateFactory.newLatLngZoom(firstChunk.get(0), 14));
            fittedTrailId = trailId;
            return;
        }
        if (area == null && routeTotal == firstChunk.size()) {
            boolean allSame = !firstChunk.isEmpty();
            for (int i = 1; i < firstChunk.size(); i++) {
                if (!samePoint(firstChunk.get(0), firstChunk.get(i))) {
                    allSame = false;
                    break;
                }
            }
            if (allSame) {
                map.moveCamera(CameraUpdateFactory.newLatLngZoom(firstChunk.get(0), 14));
                fittedTrailId = trailId;
                return;
            }
            LatLngBounds.Builder builder = LatLngBounds.builder();
            for (LatLng point : firstChunk) builder.include(point);
            area = builder.build();
        }
        if (area != null) {
            int padding = Math.min(view.getWidth(), view.getHeight()) / 8;
            map.moveCamera(CameraUpdateFactory.newLatLngBounds(area, padding));
            fittedTrailId = trailId;
        }
    }

    private void moveCameraToWrappedExtent(double south, double west, double north, double east) {
        double longitudeSpan = east >= west ? east - west : east + 360 - west;
        longitudeSpan = Math.min(360, Math.max(0, longitudeSpan));
        double centerLongitude = west + longitudeSpan / 2;
        if (centerLongitude > 180) centerLongitude -= 360;
        double southY = mercatorY(south), northY = mercatorY(north);
        double centerY = (southY + northY) / 2;
        double centerLatitude = Math.toDegrees(Math.atan(Math.sinh(Math.PI * (1 - 2 * centerY))));
        int padding = Math.min(view.getWidth(), view.getHeight()) / 8;
        double availableWidth = Math.max(1, view.getWidth() - padding * 2);
        double availableHeight = Math.max(1, view.getHeight() - padding * 2);
        double longitudeFraction = longitudeSpan / 360;
        double latitudeFraction = Math.abs(southY - northY);
        double zoomX = longitudeFraction == 0 ? Double.POSITIVE_INFINITY
                : Math.log(availableWidth / (256 * longitudeFraction)) / Math.log(2);
        double zoomY = latitudeFraction == 0 ? Double.POSITIVE_INFINITY
                : Math.log(availableHeight / (256 * latitudeFraction)) / Math.log(2);
        float zoom = (float) Math.min(zoomX, zoomY);
        if (!Float.isFinite(zoom)) zoom = 14;
        zoom = Math.max(map.getMinZoomLevel(), Math.min(map.getMaxZoomLevel(), zoom));
        map.moveCamera(CameraUpdateFactory.newLatLngZoom(
                project(new LatLng(centerLatitude, centerLongitude)), zoom));
    }

    private static double mercatorY(double latitude) {
        double limited = Math.max(-MERCATOR_MAX_LATITUDE, Math.min(MERCATOR_MAX_LATITUDE, latitude));
        double sine = Math.sin(Math.toRadians(limited));
        return .5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI);
    }

    private void requestTrailSync(long id) {
        int loaded = id == trailId ? route.size() : 0;
        callbacks.nativeEvent("album-map-trail-sync", new JSONArray(Arrays.asList(id, loaded)).toString());
    }

    private boolean isRouteBreak(int step) {
        return Collections.binarySearch(routeBreaks, step) >= 0;
    }

    private static boolean samePoint(LatLng first, LatLng second) {
        return Math.abs(first.latitude - second.latitude) < 0.00000001
                && Math.abs(first.longitude - second.longitude) < 0.00000001;
    }

    private RouteEdge routeEdge(int step) {
        return step >= 0 && step < routeEdges.size() ? routeEdges.get(step) : null;
    }

    private LatLng edgeTarget(int step) {
        RouteEdge edge = routeEdge(step);
        return edge == null || edge.points.isEmpty() ? route.get(step) : edge.points.get(edge.points.size() - 1);
    }

    private List<LatLng> edgePoints(int end) {
        RouteEdge edge = routeEdge(end);
        if (edge != null) return edge.points;
        if (routeEdgeModel) return null;
        if (end <= 0 || end >= route.size() || isRouteBreak(end)) return null;
        return new ArrayList<>(Arrays.asList(route.get(end - 1), route.get(end)));
    }

    private void updateRouteLines(int step) {
        if (route.isEmpty()) return;
        step = Math.max(0, Math.min(step, route.size() - 1));
        if (step < trailLineStep || step > trailLineStep + 1) {
            rebuildRouteLines(step);
            return;
        }
        if (step == trailLineStep + 1) appendRouteEdge(step);
        trailLineStep = step;
    }

    private void rebuildRouteLines(int step) {
        for (RouteLinePart part : routeLines) part.line.remove();
        routeLines.clear();
        for (Marker marker : routeEmojiMarkers.values()) marker.remove();
        routeEmojiMarkers.clear();
        int end = Math.max(0, Math.min(step, route.size() - 1));
        for (int i = 1; i <= end; i++) {
            appendRouteEdge(i);
        }
        trailLineStep = end;
    }

    private void addRoutePart(int start, int end, String kind, List<LatLng> points) {
        routeLines.add(new RouteLinePart(start, end, kind, new RouteStroke(points, kind)));
    }

    private void appendRouteEdge(int end) {
        List<LatLng> edgePoints = edgePoints(end);
        if (edgePoints == null || edgePoints.size() < 2) return;
        RouteEdge edge = routeEdge(end);
        String kind = edge == null ? "road" : edge.kind;
        RouteLinePart tail = routeLines.isEmpty() ? null : routeLines.get(routeLines.size() - 1);
        LatLng first = edgePoints.get(0), last = edgePoints.get(edgePoints.size() - 1);
        if (samePoint(first, last) && edgePoints.size() == 2) {
            if (tail != null && tail.end == end - 1) tail.end = end;
            return;
        }
        if (tail != null && tail.end == end - 1 && tail.kind.equals(kind)
                && samePoint(tail.line.getPoints().get(tail.line.getPoints().size() - 1), first)
                && tail.line.getPoints().size() + edgePoints.size() - 1 <= MAX_LINE_POINTS) {
            List<LatLng> points = new ArrayList<>(tail.line.getPoints());
            points.addAll(edgePoints.subList(1, edgePoints.size()));
            tail.line.setPoints(points);
            tail.end = end;
        } else {
            addRoutePart(end - 1, end, kind, new ArrayList<>(edgePoints));
        }
        addRouteEmoji(edge);
    }

    private PolylineOptions trailLineOptions(List<LatLng> points, String kind, boolean halo) {
        PolylineOptions options = new PolylineOptions().addAll(points).color(trailStrokeColor(kind, halo))
                .width(trailStrokeWidth(kind, halo)).zIndex(halo ? 3.8f : 4f)
                .visible(routeLineVisible)
                .lineCapType(PolylineOptions.LineCapType.LineCapRound)
                .lineJoinType(PolylineOptions.LineJoinType.LineJoinRound);
        options.setDottedLine(kind.equals("transfer"));
        return options;
    }

    private void addRouteEmoji(RouteEdge edge) {
        if (edge == null || !edge.kind.equals("transfer") || edge.emoji.isEmpty()
                || routeEmojiMarkers.containsKey(edge.index)) return;
        float density = activity.getResources().getDisplayMetrics().density;
        int size = Math.max(24, Math.round(30 * density));
        Bitmap bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setTextAlign(Paint.Align.CENTER);
        paint.setTextSize(18 * density);
        Paint.FontMetrics metrics = paint.getFontMetrics();
        canvas.drawText(edge.emoji, size / 2f, size / 2f - (metrics.ascent + metrics.descent) / 2f, paint);
        Marker marker = map.addMarker(new MarkerOptions().position(routePosition(edge.points, .5f))
                .icon(BitmapDescriptorFactory.fromBitmap(bitmap)).anchor(.5f, .5f)
                .visible(routeLineVisible).zIndex(5));
        routeEmojiMarkers.put(edge.index, marker);
    }

    private void setRouteLineVisibility() {
        for (RouteLinePart part : routeLines) part.line.setVisible(routeLineVisible);
        if (trailProgressLine != null) trailProgressLine.setVisible(routeLineVisible);
        for (Marker marker : routeEmojiMarkers.values()) marker.setVisible(routeLineVisible);
    }

    private void updateTrailAppearance(JSONObject command) {
        boolean hidden = command.optBoolean("hidden");
        TrailImage source = null;
        if (!hidden && command.optBoolean("animatedBaby")) source = TrailImage.BABY_GIF;
        else if (!hidden && (privacyEmoji.isEmpty() || privacyFaceOnly) && command.optBoolean("avatar")) source = TrailImage.AVATAR;
        if (trailImageSource != source) {
            trailImageSource = source;
            loadTrailImage();
        }
        String emoji = command.optString("emoji");
        layer.trailAppearance(source == null && emoji.length() <= 24 ? emoji : "", trailImage,
                source == TrailImage.BABY_GIF, hidden);
    }

    void refreshTrailAvatar() {
        if (trailImageSource == TrailImage.AVATAR) {
            layer.trailAppearance("", null, false, false);
            loadTrailImage();
        }
    }

    private void loadTrailImage() {
        trailImage = null;
        long version = ++trailImageVersion;
        if (trailImageWork != null) trailImageWork.cancel(false);
        final TrailImage source = trailImageSource;
        if (source == null) return;
        trailImageWork = thumbnails.submit(() -> {
            Drawable result;
            try {
                result = source == TrailImage.BABY_GIF ? TrailAvatar.animatedBaby(activity.getAssets())
                        : callbacks.trailAvatarDrawable();
            } catch (java.io.IOException | RuntimeException failure) {
                result = null;
            }
            final Drawable image = result;
            handler.post(() -> {
                if (version != trailImageVersion || layer == null) return;
                trailImage = image;
                layer.trailAppearance("", image, source == TrailImage.BABY_GIF, false);
            });
        });
    }

    private static double segmentLength(LatLng from, LatLng to) {
        double longitude = to.longitude - from.longitude;
        if (longitude > 180) longitude -= 360;
        else if (longitude < -180) longitude += 360;
        double latitude = to.latitude - from.latitude;
        double scale = Math.cos(Math.toRadians((from.latitude + to.latitude) / 2));
        return Math.hypot(latitude, longitude * scale);
    }

    private static LatLng interpolateRoutePoint(LatLng from, LatLng to, double fraction) {
        double longitude = to.longitude - from.longitude;
        if (longitude > 180) longitude -= 360;
        else if (longitude < -180) longitude += 360;
        longitude = from.longitude + longitude * fraction;
        if (longitude > 180) longitude -= 360;
        else if (longitude < -180) longitude += 360;
        return new LatLng(from.latitude + (to.latitude - from.latitude) * fraction, longitude);
    }

    private static LatLng routePosition(List<LatLng> points, float fraction) {
        if (points.isEmpty()) return null;
        if (points.size() == 1 || fraction <= 0) return points.get(0);
        if (fraction >= 1) return points.get(points.size() - 1);
        double total = 0;
        double[] lengths = new double[points.size() - 1];
        for (int i = 0; i < lengths.length; i++) total += lengths[i] = segmentLength(points.get(i), points.get(i + 1));
        if (total <= 0) return points.get(points.size() - 1);
        double target = total * fraction, traversed = 0;
        for (int i = 0; i < lengths.length; i++) {
            if (target <= traversed + lengths[i] || i == lengths.length - 1) {
                double local = lengths[i] <= 0 ? 1 : (target - traversed) / lengths[i];
                return interpolateRoutePoint(points.get(i), points.get(i + 1), Math.max(0, Math.min(1, local)));
            }
            traversed += lengths[i];
        }
        return points.get(points.size() - 1);
    }

    private static List<LatLng> routePrefix(List<LatLng> points, float fraction) {
        List<LatLng> prefix = new ArrayList<>();
        if (points.isEmpty()) return prefix;
        double total = 0;
        double[] lengths = new double[Math.max(0, points.size() - 1)];
        for (int i = 0; i < lengths.length; i++) total += lengths[i] = segmentLength(points.get(i), points.get(i + 1));
        double target = total * Math.max(0, Math.min(1, fraction)), traversed = 0;
        prefix.add(points.get(0));
        for (int i = 0; i < lengths.length; i++) {
            if (traversed + lengths[i] < target) {
                prefix.add(points.get(i + 1));
                traversed += lengths[i];
                continue;
            }
            double local = lengths[i] <= 0 ? 1 : (target - traversed) / lengths[i];
            prefix.add(interpolateRoutePoint(points.get(i), points.get(i + 1), Math.max(0, Math.min(1, local))));
            break;
        }
        if (prefix.size() == 1) prefix.add(prefix.get(0));
        return prefix;
    }

    private void animateTrail(List<LatLng> geometry, String kind, int duration, boolean roadFollow) {
        cancelTrailAnimation();
        final long generation = mapGeneration;
        final long token = ++trailAnimationToken;
        final LatLng target = geometry.get(geometry.size() - 1);
        trailProgressLine = new RouteStroke(Arrays.asList(geometry.get(0), geometry.get(0)), kind);
        trailAnimator = ValueAnimator.ofFloat(0f, 1f);
        trailAnimator.setDuration(duration);
        trailAnimator.addUpdateListener(animation -> {
            if (token != trailAnimationToken || generation != mapGeneration || map == null || layer == null) return;
            float progress = (float) animation.getAnimatedValue();
            LatLng position = routePosition(geometry, progress);
            if (trailProgressLine != null) trailProgressLine.setPoints(routePrefix(geometry, progress));
            if (roadFollow) followRoadPosition(position);
            setTrailPosition(position, progress);
        });
        trailAnimator.addListener(new AnimatorListenerAdapter() {
            @Override public void onAnimationEnd(Animator animation) {
                if (token == trailAnimationToken && generation == mapGeneration && map != null && layer != null) {
                    removeTrailProgressLine();
                    setTrailPosition(target, 0);
                    updateRouteLines(trailStep);
                }
                if (trailAnimator == animation) trailAnimator = null;
            }
        });
        trailAnimator.start();
        double totalMeters = 0.0;
        for (int i = 1; i < geometry.size(); i++) {
            LatLng a = geometry.get(i - 1);
            LatLng b = geometry.get(i);
            totalMeters += GoogleMapProjection.distanceMeters(a.latitude, a.longitude, b.latitude, b.longitude);
        }
        callbacks.hapticTrailMove(totalMeters, duration, kind);
    }

    private void prepareRoadFollow(LatLng position) {
        if (!canRoadFollow() || position == null) return;
        map.moveCamera(CameraUpdateFactory.changeLatLng(position));
    }

    private void followRoadPosition(LatLng position) {
        if (!canRoadFollow() || position == null) return;
        map.moveCamera(CameraUpdateFactory.changeLatLng(position));
    }

    private boolean canRoadFollow() {
        if (map == null || view == null || !resumed || !view.isShown() || roadFollowInterrupted
                || fingerDown || touched) return false;
        if (deviceHoldRoute != 0) {
            if (deviceHoldRoute == trailId && deviceHoldStep == trailStep) return false;
            clearDeviceCameraHold();
        }
        return true;
    }

    private void setTrailPosition(LatLng position, float phase) {
        trailVisualPosition = position;
        if (map == null || layer == null || !layer.isShown()) return;
        Point point = map.getProjection().toScreenLocation(position);
        layer.trailPoint(point, phase);
    }

    private void cancelTrailAnimation() {
        trailAnimationToken++;
        callbacks.hapticTrailCancel();
        removeTrailProgressLine();
        if (trailAnimator != null) {
            trailAnimator.cancel();
            trailAnimator = null;
        }
    }

    private void removeTrailProgressLine() {
        if (trailProgressLine == null) return;
        trailProgressLine.remove();
        trailProgressLine = null;
    }

    private void finishTrailAnimation() {
        if (trailAnimator == null || route.isEmpty()) return;
        cancelTrailAnimation();
        setTrailPosition(edgeTarget(trailStep), 0);
        if (map != null) updateRouteLines(trailStep);
    }

    private void clearTrail() {
        cancelTrailMapWait();
        readyTrailCamera = null;
        cancelTrailFrameTimeout();
        trailFrameVersion++;
        cancelCameraMotion(false);
        cancelTrailAnimation();
        for (RouteLinePart part : routeLines) part.line.remove();
        routeLines.clear();
        for (Marker marker : routeEmojiMarkers.values()) marker.remove();
        routeEmojiMarkers.clear();
        routeBreaks.clear();
        routeEdges.clear();
        routeEdgeModel = false;
        route.clear();
        routeTotal = 0;
        trailId = 0;
        trailTripId = 0;
        fittedTrailId = 0;
        trailStep = 0;
        trailSeek = 0;
        trailCameraScene = -1;
        trailManualScene = -1;
        trailCameraSuggestion = Double.NaN;
        trailAppliedSuggestion = Double.NaN;
        trailCameraSpanFactor = 1;
        gestureCamera = null;
        gestureCameraSuggestion = Double.NaN;
        trailLineStep = 0;
        trailPhoto = null;
        trailVisualPosition = null;
        pendingTrailFollow = null;
        routeLineVisible = true;
        routePhotoVisible = true;
        if (trailImageSource != null) {
            trailImageSource = null;
            loadTrailImage();
        }
        if (layer != null) {
            layer.trailPoint(null, 0);
            layer.trailAppearance("", null, false, false);
            loadThumbnail(null);
            scheduleRender();
        }
    }

    // The heat snapshot and the frequently updated photo pin travel separately.
    // A delayed request from a previous album or month must not restore its scope.
    private boolean acceptScope(JSONObject command, long sequence) {
        if (map == null || !loaded || command.optLong("instance") != instanceSequence) return false;
        String newScope = command.optString("scope");
        if (newScope.equals(scope)) return true;
        if (sequence <= Math.max(photoSequence, heatSequence)) return false;
        scope = newScope;
        hotspots.clear();
        current = null;
        loadThumbnail(null);
        loggedHeat = false;
        return true;
    }

    private Position readPosition(JSONObject item) {
        if (item == null) return null;
        String id = item.optString("id");
        double lat = item.optDouble("lat"), lng = item.optDouble("lng");
        if ((!DeviceLibrary.isPhotoId(id) && !id.matches("demo-[0-9]{2}")) || !Double.isFinite(lat) || !Double.isFinite(lng)
                || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
        if (current != null && current.id.equals(id) && current.latitude == lat && current.longitude == lng) return current;
        if (trailPhoto != null && trailPhoto.id.equals(id) && trailPhoto.latitude == lat && trailPhoto.longitude == lng) return trailPhoto;
        LatLng original = new LatLng(lat, lng);
        return new Position(id, lat, lng, project(original), item.optString("sample"));
    }

    private LatLng project(LatLng original) {
        LatLng projected = converter.coord(original).convert();
        return projected == null ? original : projected;
    }

    private Position photoAnchor() {
        return route.isEmpty() ? current : routePhotoVisible ? trailPhoto : null;
    }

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
        long revision = cover == null ? 0L : Math.max(0L, cover.optLong("imageRevision"));
        boolean mosaic = cover != null && cover.optBoolean("mosaic");
        boolean faceOnly = cover != null && cover.optBoolean("faceOnly");
        if (emoji.equals(privacyEmoji) && revision == privacyImageRevision
                && mosaic == privacyMosaic && faceOnly == privacyFaceOnly) return;
        privacyEmoji = emoji;
        privacyImageRevision = revision;
        privacyMosaic = mosaic;
        privacyFaceOnly = faceOnly;
        boolean globalPrivacy = !emoji.isEmpty() && !faceOnly;
        long coverVersion = ++privacyImageVersion;
        privacyThumbnail = emoji.isEmpty() ? null : emojiThumbnail(emoji);

        pendingThumbnail = null;
        thumbnailVersion++;
        if (thumbnailWork != null) thumbnailWork.cancel(false);
        thumbnailLoading = false;
        recentThumbnails.clear();
        if (layer != null) {
            layer.setPrivacyMode(globalPrivacy);
            layer.thumbnail(null);
            if (globalPrivacy && trailImageSource == TrailImage.AVATAR) {
                trailImageSource = null;
                loadTrailImage();
                layer.trailAppearance("", null, false, false);
            }
            loadThumbnail(photoAnchor());
            if (!thumbnailLoading && !route.isEmpty()) {
                cancelTrailFrameTimeout();
                trailFramePhotoReady = true;
                emitTrailFrameIfReady();
            }
        }
        if (revision > 0L) thumbnails.submit(() -> {
            Bitmap bitmap;
            try { bitmap = callbacks.privacyCoverBitmap(revision); }
            catch (java.io.IOException | RuntimeException unavailable) { return; }
            if (bitmap == null) return;
            handler.post(() -> {
                if (coverVersion != privacyImageVersion || privacyEmoji.isEmpty()) return;
                privacyThumbnail = bitmap;
                if (layer != null && pendingThumbnail != null) {
                    if (privacyMosaic || privacyFaceOnly) {
                        recentThumbnails.clear();
                        pendingThumbnail = null;
                        loadThumbnail(photoAnchor());
                    } else layer.thumbnail(bitmap);
                }
            });
        });
    }

    private static Bitmap emojiThumbnail(String emoji) {
        Bitmap bitmap = Bitmap.createBitmap(160, 160, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        canvas.drawColor(0xff254148);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setColor(Color.WHITE);
        paint.setTextAlign(Paint.Align.CENTER);
        paint.setTextSize(88);
        paint.setTextSize(88 * Math.min(1, 128 / Math.max(1, paint.measureText(emoji))));
        canvas.drawText(emoji, 80, 80 - (paint.ascent() + paint.descent()) / 2, paint);
        return bitmap;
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

    private void loadThumbnail(Position photo) {
        if (photo == pendingThumbnail) return;
        pendingThumbnail = photo;
        long version = ++thumbnailVersion;
        if (thumbnailWork != null) thumbnailWork.cancel(false);
        boolean privacyActive = !privacyEmoji.isEmpty();
        boolean faceOnly = privacyActive && privacyFaceOnly;
        boolean globalPrivacy = privacyActive && !faceOnly;
        Bitmap mask = privacyActive ? privacyThumbnail : null;
        CachedThumbnail cached = photo == null ? null : recentThumbnails.get(photo.id);
        if (photo == null) {
            thumbnailLoading = false;
            layer.setPrivacyMode(globalPrivacy);
            layer.thumbnail(null);
            return;
        }
        if (cached != null) {
            thumbnailLoading = false;
            layer.setPrivacyMode(cached.masked);
            layer.thumbnail(cached.bitmap);
            return;
        }
        if (globalPrivacy && !privacyMosaic) {
            thumbnailLoading = false;
            layer.setPrivacyMode(true);
            layer.thumbnail(mask);
            return;
        }
        if (faceOnly) {
            PhotoFaceDetector.Record known = callbacks.peekFaceRecord(photo.id);
            if (known != null && known.hasEffectiveDecision()) {
                if (known.shouldMask() && !privacyMosaic) {
                    thumbnailLoading = false;
                    recentThumbnails.put(photo.id, new CachedThumbnail(mask, true));
                    layer.setPrivacyMode(true);
                    layer.thumbnail(mask);
                    return;
                }
                layer.setPrivacyMode(known.shouldMask());
                layer.thumbnail(known.shouldMask() ? mask : null);
            } else {
                // Keep placeholder masked while first-time face detection runs so faces never flash.
                layer.setPrivacyMode(true);
                layer.thumbnail(mask);
            }
        } else {
            layer.setPrivacyMode(globalPrivacy);
            layer.thumbnail(mask);
        }
        thumbnailLoading = true;
        boolean wide = (!privacyActive || faceOnly) && wideBubble(bubbleSize);
        boolean useMosaic = privacyMosaic;
        thumbnailWork = thumbnails.submit(() -> {
            Bitmap bitmap;
            boolean masked = globalPrivacy;
            try {
                bitmap = callbacks.mapThumbnail(photo.id, photo.sample, wide);
                if (faceOnly) {
                    masked = callbacks.shouldMaskBubbleFace(photo.id, bitmap);
                }
                if (masked) {
                    if (useMosaic && bitmap != null) {
                        Bitmap original = bitmap;
                        try { bitmap = mosaicThumbnail(original, mask); }
                        finally { original.recycle(); }
                    } else {
                        if (bitmap != null) bitmap.recycle();
                        bitmap = mask;
                    }
                }
            } catch (Exception failure) {
                bitmap = null;
            }
            final Bitmap result = bitmap;
            final boolean finalMasked = masked;
            handler.post(() -> {
                if (version != thumbnailVersion || layer == null) return;
                thumbnailLoading = false;
                Bitmap display = result == null ? (finalMasked ? mask : null) : result;
                if (display != null) {
                    recentThumbnails.put(photo.id, new CachedThumbnail(display, finalMasked));
                    if (recentThumbnails.size() > (wide ? 8 : 24)) {
                        recentThumbnails.remove(recentThumbnails.keySet().iterator().next());
                    }
                }
                layer.setPrivacyMode(finalMasked);
                layer.thumbnail(display);
                callbacks.recordMapFailure(display == null ? "地图照片缩略图未能读取" : "地图照片气泡已更新 · 本地缩略图");
                if (!route.isEmpty() && trailPhoto == photo && trailFrameRoute == trailId
                        && trailFrameStep == trailStep && trailFrameSeek == trailSeek) {
                    cancelTrailFrameTimeout();
                    trailFramePhotoReady = true;
                    emitTrailFrameIfReady();
                }
            });
        });
    }

    private void scheduleRender() {
        if (renderPending || layer == null || !layer.isShown()) return;
        renderPending = true;
        layer.postOnAnimation(renderLayer);
    }

    private void renderPhotoLayer() {
        renderPending = false;
        if (view == null || map == null || layer == null || !layer.isShown()
                || layer.getWidth() == 0 || layer.getHeight() == 0) return;
        if (trailMapWait != null && trailMapWait.cover != null) return;
        float zoom = map.getCameraPosition().zoom;
        float margin = HeatRaster.margin(activity.getResources().getDisplayMetrics().density, zoom);
        Projection projection = map.getProjection();
        layer.beginHeat();
        int visible = 0;
        long photoCount = 0;
        for (HeatLocation item : hotspots.values()) {
            Point pixel = projection.toScreenLocation(item.projected);
            if (pixel != null && pixel.x >= -margin && pixel.y >= -margin
                    && pixel.x <= layer.getWidth() + margin && pixel.y <= layer.getHeight() + margin) {
                layer.addHeat(pixel, item.count, zoom);
                visible++;
            }
            photoCount += item.count;
        }
        layer.setThemeSkin(themeSkin);
        if (!"warm".equals(themeSkin) && !route.isEmpty()) {
            List<Point> stops = new ArrayList<>(Math.min(48, route.size()));
            int stepStride = Math.max(1, route.size() / 40);
            for (int i = 0; i < route.size(); i += stepStride) {
                stops.add(projection.toScreenLocation(route.get(i)));
            }
            if (route.size() > 1 && (route.size() - 1) % stepStride != 0) {
                stops.add(projection.toScreenLocation(route.get(route.size() - 1)));
            }
            layer.setTrailStops(stops, Math.min(stops.size() - 1, trailStep / stepStride));
        } else {
            layer.setTrailStops(Collections.emptyList(), 0);
        }
        layer.trailPoint(route.isEmpty() || trailVisualPosition == null
                ? null : projection.toScreenLocation(trailVisualPosition), 0);
        layer.trailContext(trailContextReadouts, trailContextWeather, trailContextEffects, trailContextAnimate);
        Position anchor = photoAnchor();
        loadThumbnail(anchor);
        Point pin = anchor == null ? null : projection.toScreenLocation(
                route.isEmpty() || trailVisualPosition == null ? anchor.projected : trailVisualPosition);
        layer.finishHeat(pin, zoom);
        if (!loggedHeat && visible > 0) {
            loggedHeat = true;
            callbacks.recordMapFailure("本地热力图 · 当前汇总 " + photoCount + " 张有位置的照片");
        }
    }

    private void selectOnMap(LatLng tap) {
        if (layer == null || map == null) return;
        Projection projection = map.getProjection();
        Point screen = projection.toScreenLocation(tap);
        if (screen == null || layer.isAttribution(screen)) return;
        Position displayed = pendingThumbnail;
        if (displayed != null && layer.containsPhoto(screen)) {
            callbacks.nativeEvent("album-map-open-photo", JSONObject.quote(displayed.id));
            return;
        }
        HeatLocation closest = null;
        final float density = activity.getResources().getDisplayMetrics().density;
        double distance = 34 * density;
        for (HeatLocation item : hotspots.values()) {
            Point pixel = projection.toScreenLocation(item.projected);
            if (pixel == null) continue;
            double gap = Math.hypot(screen.x - pixel.x, screen.y - pixel.y);
            if (gap <= distance) { distance = gap; closest = item; }
        }
        if (closest == null) return;
        LatLng original = originalCoordinate(tap);
        LatLng edge = projection.fromScreenLocation(new Point(screen.x + Math.round(34 * density), screen.y));
        double radius = Math.max(.35, distanceKm(original, closest.original) * 1.12);
        if (edge != null) radius = Math.max(radius, distanceKm(original, originalCoordinate(edge)));
        double zoom = Math.min(18, Math.max(13, map.getCameraPosition().zoom));
        callbacks.nativeEvent("album-map-select",
                new JSONArray(Arrays.asList(original.latitude, original.longitude, radius, zoom)).toString());
    }

    private LatLng originalCoordinate(LatLng projected) {
        LatLng guess = projected;
        // Invert the SDK's local GPS transform to compare the visible bounds with EXIF.
        for (int step = 0; step < 3; step++) {
            LatLng actual = project(guess);
            double latError = projected.latitude - actual.latitude;
            double lngError = projected.longitude - actual.longitude;
            if (Math.abs(latError) < .000001 && Math.abs(lngError) < .000001) break;
            guess = new LatLng(guess.latitude + latError, guess.longitude + lngError);
        }
        return guess;
    }

    private LatLngBounds visibleOriginalBounds() {
        VisibleRegion visible = map.getProjection().getVisibleRegion();
        LatLngBounds area = visible == null ? null : visible.latLngBounds;
        if (area == null) return null;
        return new LatLngBounds(originalCoordinate(area.southwest), originalCoordinate(area.northeast));
    }

    private void reportViewport() {
        LatLngBounds area = visibleOriginalBounds();
        if (area == null) return;
        callbacks.nativeEvent("album-map-viewport", new JSONArray(Arrays.asList(
                area.southwest.longitude, area.southwest.latitude, area.northeast.longitude, area.northeast.latitude)).toString());
    }

    void locate(long instance) {
        if (map == null || instance != instanceSequence) return;
        cancelCameraMotion(true);
        touched = false;
        if (current != null) map.animateCamera(CameraUpdateFactory.changeLatLng(current.projected));
    }

    void showDevicePosition(JSONObject command) {
        if (!forMap(command) || command.optLong("sequence") <= deviceSequence) return;
        deviceSequence = command.optLong("sequence");
        double lat = command.optDouble("lat", Double.NaN);
        double lng = command.optDouble("lng", Double.NaN);
        double accuracy = command.optDouble("accuracy", Double.NaN);
        if (!coordinateValid(lat, lng) || !Double.isFinite(accuracy)
                || accuracy < 0 || accuracy > 100_000) return;
        LatLng position = project(new LatLng(lat, lng));
        if (deviceAccuracy == null) {
            deviceAccuracy = map.addCircle(new CircleOptions().center(position).radius(accuracy)
                    .strokeWidth(1.25f * activity.getResources().getDisplayMetrics().density)
                    .strokeColor(0x993f8cff).fillColor(0x183f8cff).zIndex(7));
        } else {
            deviceAccuracy.setCenter(position);
            deviceAccuracy.setRadius(accuracy);
            deviceAccuracy.setVisible(true);
        }
        if (deviceMarker == null) {
            deviceMarker = map.addMarker(new MarkerOptions().position(position).anchor(.5f, .5f)
                    .infoWindowEnable(false).zIndex(8));
        } else {
            deviceMarker.setPosition(position);
            deviceMarker.setVisible(true);
        }
        cancelCameraMotion(true);
        touched = false;
        pendingTrailFollow = null;
        deviceHoldRoute = trailId;
        deviceHoldStep = route.isEmpty() ? -1 : trailStep;
        deviceHoldPhotoId = route.isEmpty() && current != null ? current.id : null;
        map.animateCamera(CameraUpdateFactory.changeLatLng(position), 180, null);
    }

    private void followTrailIfOutside(LatLng position) {
        if (map == null || view == null || position == null) return;
        if (deviceHoldRoute != 0) {
            if (deviceHoldRoute == trailId && deviceHoldStep == trailStep) return;
            clearDeviceCameraHold();
        }
        if (fingerDown || touched) {
            pendingTrailFollow = position;
            return;
        }
        Point screen = map.getProjection().toScreenLocation(position);
        if (screen == null) return;
        int width = view.getWidth(), height = view.getHeight();
        if (screen.x < width * .18 || screen.x > width * .82
                || screen.y < height * .18 || screen.y > height * .82) {
            pendingTrailFollow = null;
            map.animateCamera(CameraUpdateFactory.changeLatLng(position), 140, null);
        }
    }

    private boolean followTrailForFrame(LatLng position, boolean cinematic, double speed, boolean animatePan, TrailCameraPlan cameraPlan) {
        if (map == null || view == null || position == null) {
            cancelCameraMotion(false);
            return false;
        }
        if (cameraMotionActive && samePoint(cameraMotionTarget, position) && cinematic
                && (cameraPlan == null || !cameraPlan.adjusts())) return true;
        cancelCameraMotion(false);
        if (deviceHoldRoute != 0) {
            if (deviceHoldRoute == trailId && deviceHoldStep == trailStep) return false;
            clearDeviceCameraHold();
        }
        if (fingerDown || touched) {
            pendingTrailFollow = position;
            return false;
        }
        boolean adaptiveChange = cameraPlan != null && cameraPlan.adjusts();
        boolean animateCinematic = cinematic && (!manualTrailScene() || adaptiveChange);
        Point screen = map.getProjection().toScreenLocation(position);
        int width = view.getWidth(), height = view.getHeight();
        if (screen == null || width <= 0 || height <= 0) return false;
        double span = animateCinematic ? cinematicSpan(trailStep, position, screen, width, height, cameraPlan != null && cameraPlan.entering) : 0;
        float destinationZoom = adaptiveChange ? cameraPlan.zoom : Float.NaN;
        if (animateCinematic && (span > 0 || adaptiveChange) && resumed && view.isShown() && layer != null && layer.isShown()
                && startCameraMotion(map.getCameraPosition(), position, span, speed, destinationZoom)) {
            pendingTrailFollow = null;
            return true;
        }
        if (adaptiveChange) {
            pendingTrailFollow = null;
            map.moveCamera(CameraUpdateFactory.newLatLngZoom(position, destinationZoom));
            return false;
        }
        if (screen.x < width * .18 || screen.x > width * .82
                || screen.y < height * .18 || screen.y > height * .82) {
            pendingTrailFollow = null;
            if (animatePan) map.animateCamera(CameraUpdateFactory.changeLatLng(position), 140, null);
            else map.moveCamera(CameraUpdateFactory.changeLatLng(position));
        }
        return false;
    }

    private double cinematicSpan(int step, LatLng target, Point screen, int width, int height, boolean enteringScene) {
        if (screen == null) return 0;
        double span = Math.max(Math.abs(screen.x - width * .5) / (width * .5),
                Math.abs(screen.y - height * .5) / (height * .5));
        RouteEdge edge = routeEdge(step);
        boolean transfer = edge != null && edge.kind.equals("transfer")
                && !edge.points.isEmpty() && distanceKm(edge.points.get(0), target) >= 25;
        if (enteringScene && trailVisualPosition != null && distanceKm(trailVisualPosition, target) >= 25) return Math.max(.45, span);
        return span > 1 || transfer && span >= .45 ? span : 0;
    }

    private double cameraMotionScore(CameraPosition start, LatLng destination, double screenSpan) {
        double distanceKm = distanceKm(start.target, destination);
        double distanceScore = clamp(Math.log1p(distanceKm) / Math.log1p(5000), 0, 1);
        double spanScore = clamp((screenSpan - 1) / 3, 0, 1);
        double score = Math.max(distanceScore, spanScore);
        return score * score * (3 - 2 * score);
    }

    private CameraPosition wideCameraPosition(CameraPosition start, LatLng destination, double screenSpan, float destinationZoom) {
        float minZoom = map.getMinZoomLevel(), maxZoom = map.getMaxZoomLevel();
        float finalZoom = Float.isFinite(destinationZoom) ? (float) clamp(destinationZoom, minZoom, maxZoom) : start.zoom;
        double score = cameraMotionScore(start, destination, screenSpan);
        double spanDrop = Double.isFinite(screenSpan) && screenSpan > 1
                ? Math.log(screenSpan) / Math.log(2) + .6 : 1;
        float wideZoom = (float) clamp(Math.min(start.zoom - spanDrop, Math.min(start.zoom, finalZoom) - (1.2 + 3.8 * score)), minZoom, maxZoom);
        LatLng midpoint = mercatorMidpoint(start.target, destination);
        return new CameraPosition.Builder(start).target(midpoint).zoom(wideZoom).build();
    }

    private boolean startCameraMotion(CameraPosition start, LatLng destination, double screenSpan, double speed, float destinationZoom) {
        if (start == null || start.target == null) return false;
        double score = cameraMotionScore(start, destination, screenSpan);
        boolean cinematic = screenSpan > 0;
        int totalDuration = (int) Math.round((cinematic ? 500 + 1400 * score : 320 + 300 * score) / speed);
        totalDuration = Math.max(CAMERA_MOTION_MIN_MS, Math.min(CAMERA_MOTION_MAX_MS, totalDuration));
        float restoreZoom = (float) clamp(Float.isFinite(destinationZoom) ? destinationZoom : start.zoom,
                map.getMinZoomLevel(), map.getMaxZoomLevel());
        final long token = ++cameraMotionToken;
        cameraMotionActive = true;
        cameraMotionPhase = cinematic ? 1 : 2;
        cameraMotionTarget = destination;
        cameraMotionRestoreZoom = restoreZoom;
        cameraMotionTimeout = () -> finishCameraMotion(token, true);
        handler.postDelayed(cameraMotionTimeout, Math.min(4700, totalDuration + 900));
        if (!cinematic) {
            CameraPosition finish = new CameraPosition.Builder(start).target(destination).zoom(restoreZoom).build();
            map.animateCamera(CameraUpdateFactory.newCameraPosition(finish), totalDuration, new AMap.CancelableCallback() {
                @Override public void onFinish() { finishCameraMotion(token, false); }
                @Override public void onCancel() { finishCameraMotion(token, true); }
            });
            return true;
        }
        CameraPosition wide = wideCameraPosition(start, destination, screenSpan, restoreZoom);
        int firstDuration = Math.max(1, Math.round(totalDuration * .45f));
        int secondDuration = Math.max(1, totalDuration - firstDuration);
        map.animateCamera(CameraUpdateFactory.newCameraPosition(wide), firstDuration,
                new AMap.CancelableCallback() {
                    @Override public void onFinish() {
                        if (token != cameraMotionToken || !cameraMotionActive
                                || cameraMotionPhase != 1 || map == null) return;
                        cameraMotionPhase = 2;
                        CameraPosition finish = new CameraPosition.Builder(map.getCameraPosition())
                                .target(destination).zoom(restoreZoom).build();
                        map.animateCamera(CameraUpdateFactory.newCameraPosition(finish), secondDuration,
                                new AMap.CancelableCallback() {
                                    @Override public void onFinish() {
                                        if (cameraMotionPhase == 2) finishCameraMotion(token, false);
                                    }
                                    @Override public void onCancel() {
                                        if (cameraMotionPhase == 2) finishCameraMotion(token, true);
                                    }
                                });
                    }
                    @Override public void onCancel() {
                        if (cameraMotionPhase == 1) finishCameraMotion(token, true);
                    }
                });
        return true;
    }

    private void finishCameraMotion(long token, boolean canceled) {
        if (token != cameraMotionToken || !cameraMotionActive) return;
        clearCameraMotionTimeout();
        float restoreZoom = cameraMotionRestoreZoom;
        LatLng destination = cameraMotionTarget;
        cameraMotionActive = false;
        cameraMotionPhase = 0;
        cameraMotionTarget = null;
        if (canceled) finishCameraMotionAtTarget(destination, restoreZoom);
        trailFrameCameraReady = true;
        emitTrailFrameIfReady();
    }

    private void cancelCameraMotion(boolean completeFrame) {
        cancelCameraMotion(completeFrame, true);
    }

    private void cancelCameraMotion(boolean completeFrame, boolean restoreZoomOnCancel) {
        if (cameraMotionActive) {
            cameraMotionToken++;
            float restoreZoom = cameraMotionRestoreZoom;
            cameraMotionActive = false;
            cameraMotionPhase = 0;
            cameraMotionTarget = null;
            clearCameraMotionTimeout();
            if (map != null) map.stopAnimation();
            if (restoreZoomOnCancel) restoreCameraMotionZoom(restoreZoom);
        }
        if (completeFrame) {
            trailFrameCameraReady = true;
            emitTrailFrameIfReady();
        }
    }

    private void restoreCameraMotionZoom(float zoom) {
        if (map == null) return;
        CameraPosition current = map.getCameraPosition();
        if (current == null || Math.abs(current.zoom - zoom) < .001f) return;
        map.moveCamera(CameraUpdateFactory.newCameraPosition(
                new CameraPosition.Builder(current).zoom(zoom).build()));
    }

    private void finishCameraMotionAtTarget(LatLng destination, float zoom) {
        if (map == null || destination == null) return;
        map.stopAnimation();
        CameraPosition current = map.getCameraPosition();
        if (current == null) return;
        map.moveCamera(CameraUpdateFactory.newCameraPosition(
                new CameraPosition.Builder(current).target(destination).zoom(zoom).build()));
    }

    private void clearCameraMotionTimeout() {
        if (cameraMotionTimeout != null) handler.removeCallbacks(cameraMotionTimeout);
        cameraMotionTimeout = null;
    }

    private static LatLng mercatorMidpoint(LatLng from, LatLng to) {
        double longitudeGap = to.longitude - from.longitude;
        if (longitudeGap > 180) longitudeGap -= 360;
        else if (longitudeGap < -180) longitudeGap += 360;
        double longitude = from.longitude + longitudeGap * .5;
        if (longitude > 180) longitude -= 360;
        else if (longitude < -180) longitude += 360;
        double fromY = mercatorY(from.latitude), toY = mercatorY(to.latitude);
        double centerY = (fromY + toY) * .5;
        double latitude = Math.toDegrees(Math.atan(Math.sinh(Math.PI * (1 - 2 * centerY))));
        return new LatLng(latitude, longitude);
    }

    private static double distanceKm(LatLng from, LatLng to) {
        double lat1 = Math.toRadians(from.latitude), lat2 = Math.toRadians(to.latitude);
        double latitudeGap = lat2 - lat1;
        double longitudeGap = Math.toRadians(to.longitude - from.longitude);
        if (longitudeGap > Math.PI) longitudeGap -= Math.PI * 2;
        else if (longitudeGap < -Math.PI) longitudeGap += Math.PI * 2;
        double a = Math.sin(latitudeGap * .5) * Math.sin(latitudeGap * .5)
                + Math.cos(lat1) * Math.cos(lat2) * Math.sin(longitudeGap * .5) * Math.sin(longitudeGap * .5);
        return 6371.0088 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
    }

    private static double clamp(double value, double minimum, double maximum) {
        return Math.max(minimum, Math.min(maximum, value));
    }

    private boolean deviceHoldsPhoto(Position photo) {
        if (deviceHoldRoute != 0 || deviceHoldPhotoId == null) return false;
        if (photo != null && deviceHoldPhotoId.equals(photo.id)) return true;
        clearDeviceCameraHold();
        return false;
    }

    private void clearDeviceCameraHold() {
        deviceHoldRoute = 0;
        deviceHoldStep = -1;
        deviceHoldPhotoId = null;
    }

    void hide() {
        handler.removeCallbacks(refreshWidgets);
        widgetCapture.close();
        requested = false;
        handler.removeCallbacks(slowLoadNotice);
        cancelTrailMapWait();
        finishTrailAnimation();
        cancelCameraMotion(true);
        if (view != null) view.setVisibility(View.INVISIBLE);
        if (layer != null) layer.setVisibility(View.INVISIBLE);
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
        if (consentDialog != null) consentDialog.dismiss();
        if (keyDialog != null) keyDialog.dismiss();
        close();
        thumbnails.shutdownNow();
    }

    void close() {
        requested = false;
        handler.removeCallbacks(refreshWidgets);
        widgetCapture.close();
        posterCapture.close();
        mapGeneration++;
        pendingTarget = 0;
        pendingCenter = null;
        displayedTarget = 0;
        places.cancel();
        clearTrail();
        if (deviceMarker != null) deviceMarker.remove();
        if (deviceAccuracy != null) deviceAccuracy.remove();
        deviceMarker = null;
        deviceAccuracy = null;
        clearDeviceCameraHold();
        fittedTrailId = 0;
        handler.removeCallbacks(slowLoadNotice);
        if (view != null) {
            if (resumed) view.onPause();
            view.onDestroy();
            host.removeView(view);
        }
        if (layer != null) {
            layer.removeCallbacks(renderLayer);
            host.removeView(layer);
        }
        MapsInitializer.setExceptionLogger(null);
        thumbnailVersion++;
        if (thumbnailWork != null) thumbnailWork.cancel(false);
        pendingThumbnail = null;
        thumbnailLoading = false;
        recentThumbnails.clear();
        current = null;
        layer = null;
        renderPending = false;
        loggedHeat = false;
        download304.set(0);
        view = null;
        map = null;
        loaded = false;
        firstPosition = true;
        touched = false;
        moved = false;
        fingerDown = false;
        cameraSettled = false;
        scope = null;
        hotspots.clear();
        clearTrailContext();
    }

    private void clearTrailContext() {
        trailContextReadouts = Collections.emptyList();
        trailContextWeather = null;
        trailContextEffects = false;
        trailContextAnimate = false;
        trailContextSignature = "";
    }
}
